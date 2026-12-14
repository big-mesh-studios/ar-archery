/**
 * A low-poly archer built from RMSL primitives, in the same spirit as the
 * golfer avatar in `../ar-golf`: box torso, sphere head, capsule-ish limbs and
 * a handful of props (bow, string, quiver, nocked arrow).
 *
 * The model is authored with its feet at the group origin, facing local −Z
 * (the game's aim direction), so the world can simply place the group on the
 * pad and yaw it. The right arm, the bowstring and the nocked arrow are
 * re-posed each frame by `setDraw(0…1)`, which makes the hold-to-draw charge
 * readable from the camera behind the shooter.
 */

import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Scene,
} from "@random-mesh/rmsl/scene";
import { clamp, quaternionFromUnitVectors, Y_AXIS } from "./math3";

export interface ArcherView {
  /** Feet at the pad, facing local −Z. */
  readonly root: Group;
  /** 0 = string at rest, 1 = full draw. */
  setDraw(progress: number): void;
  /** Tint the tunic for the active player. */
  setPlayerColour(colour: string): void;
  dispose(): void;
}

interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const lerpPoint = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

/** Shoulder joints and the two ends of the drawing arm's travel. */
const SHOULDER_LEFT = { x: -0.245, y: 1.37, z: 0 } as const;
const SHOULDER_RIGHT = { x: 0.245, y: 1.37, z: 0 } as const;
const ELBOW_LEFT = { x: -0.19, y: 1.33, z: -0.3 } as const;
const HAND_LEFT = { x: -0.03, y: 1.38, z: -0.55 } as const;

/** Right hand/elbow at rest (at the string) and at full draw (at the jaw). */
const REST_HAND = { x: -0.03, y: 1.38, z: -0.565 } as const;
const FULL_HAND = { x: 0.095, y: 1.46, z: 0.0 } as const;
const REST_ELBOW = { x: 0.21, y: 1.34, z: -0.25 } as const;
const FULL_ELBOW = { x: 0.32, y: 1.5, z: 0.22 } as const;

/** Bow geometry, held in the left hand. */
const BOW_X = HAND_LEFT.x;
const BOW_Y = HAND_LEFT.y;
const BOW_Z = HAND_LEFT.z;
const BOW_TOP = { x: BOW_X, y: BOW_Y + 0.6, z: BOW_Z - 0.06 } as const;
const BOW_BOTTOM = { x: BOW_X, y: BOW_Y - 0.56, z: BOW_Z - 0.06 } as const;
const ARROW_LENGTH = 0.78;

export const createArcherView = (scene: Scene): ArcherView => {
  const root = new Group();
  root.name = "archer";
  scene.add(root);

  const geometries: BufferGeometry[] = [];
  const track = <T extends BufferGeometry>(geometry: T): T => {
    geometries.push(geometry);
    return geometry;
  };

  const skin = new MeshLambertMaterial({ color: 0xe0b08a });
  const shirt = new MeshLambertMaterial({ color: 0x2f6b4b });
  const shirtDark = new MeshLambertMaterial({ color: 0x275a3f });
  const trousers = new MeshLambertMaterial({ color: 0x2c3444 });
  const boots = new MeshLambertMaterial({ color: 0x35251a });
  const leather = new MeshLambertMaterial({ color: 0x6d4423 });
  const hair = new MeshLambertMaterial({ color: 0x2a1d14 });
  const gold = new MeshLambertMaterial({ color: 0xd9b13b });
  const bowWood = new MeshLambertMaterial({ color: 0x8a5a2f });
  const stringMaterial = new MeshBasicMaterial({ color: 0xf2ecd8 });

  const place = (mesh: Mesh, a: Point, b: Point): void => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 1e-5) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    mesh.scale.set(1, length, 1);
    mesh.quaternion.copy(
      quaternionFromUnitVectors(
        Y_AXIS,
        new Vector3(dx / length, dy / length, dz / length),
      ),
    );
  };

  const limb = (
    geometry: BufferGeometry,
    material: MeshLambertMaterial | MeshBasicMaterial,
    a: Point,
    b: Point,
  ): Mesh => {
    const mesh = new Mesh(geometry, material);
    place(mesh, a, b);
    root.add(mesh);
    return mesh;
  };

  const solid = (
    geometry: BufferGeometry,
    material: MeshLambertMaterial,
    x: number,
    y: number,
    z: number,
  ): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    root.add(mesh);
    return mesh;
  };

  // ── Body ────────────────────────────────────────────────────────────────
  solid(track(new BoxGeometry(0.34, 0.18, 0.24)), trousers, 0, 0.9, 0);
  solid(track(new BoxGeometry(0.44, 0.5, 0.26)), shirt, 0, 1.19, 0);
  solid(track(new BoxGeometry(0.46, 0.06, 0.28)), leather, 0, 1.02, 0);
  // Chest strap from the quiver over the right shoulder.
  solid(track(new BoxGeometry(0.06, 0.42, 0.02)), leather, 0.16, 1.2, -0.14);
  solid(track(new BoxGeometry(0.06, 0.2, 0.02)), leather, 0.23, 1.4, 0.02);

  solid(track(new CylinderGeometry(0.05, 0.055, 0.1, 7)), skin, 0, 1.45, 0);

  const head = solid(track(new SphereGeometry(0.12, 10, 8)), skin, 0, 1.57, 0);
  head.scale.set(0.94, 1.08, 1);

  // Cap: a low crown with a forward brim.
  solid(track(new BoxGeometry(0.26, 0.055, 0.26)), shirtDark, 0, 1.695, 0.005);
  const brim = solid(
    track(new BoxGeometry(0.24, 0.022, 0.13)),
    shirtDark,
    0,
    1.678,
    -0.15,
  );
  brim.rotation.x = -0.12;
  solid(track(new BoxGeometry(0.18, 0.08, 0.06)), hair, 0, 1.585, 0.105);

  // ── Legs: a stable, slightly open target stance ─────────────────────────
  const thigh = track(new CylinderGeometry(0.082, 0.062, 1, 7));
  const shin = track(new CylinderGeometry(0.058, 0.046, 1, 7));
  const boot = track(new BoxGeometry(0.13, 0.07, 0.28));

  const leftHip = { x: -0.105, y: 0.9, z: -0.02 };
  const leftKnee = { x: -0.125, y: 0.48, z: -0.09 };
  const leftAnkle = { x: -0.15, y: 0.11, z: -0.06 };
  limb(thigh, trousers, leftHip, leftKnee);
  limb(shin, trousers, leftKnee, leftAnkle);
  solid(boot, boots, -0.15, 0.045, -0.13);

  const rightHip = { x: 0.105, y: 0.9, z: 0.02 };
  const rightKnee = { x: 0.13, y: 0.47, z: 0.07 };
  const rightAnkle = { x: 0.155, y: 0.11, z: 0.11 };
  limb(thigh, trousers, rightHip, rightKnee);
  limb(shin, trousers, rightKnee, rightAnkle);
  const rightBoot = solid(boot, boots, 0.16, 0.045, 0.05);
  rightBoot.rotation.y = 0.3;

  // ── Bow arm (left) holds the bow steady ────────────────────────────────
  const upperArm = track(new CylinderGeometry(0.058, 0.05, 1, 7));
  const lowerArm = track(new CylinderGeometry(0.05, 0.043, 1, 7));
  const hand = track(new SphereGeometry(0.055, 8, 6));
  const shoulder = track(new SphereGeometry(0.075, 8, 6));

  solid(shoulder, shirt, SHOULDER_LEFT.x, SHOULDER_LEFT.y, SHOULDER_LEFT.z);
  solid(shoulder, shirt, SHOULDER_RIGHT.x, SHOULDER_RIGHT.y, SHOULDER_RIGHT.z);
  limb(upperArm, shirt, SHOULDER_LEFT, ELBOW_LEFT);
  limb(lowerArm, shirt, ELBOW_LEFT, HAND_LEFT);
  solid(hand, skin, HAND_LEFT.x, HAND_LEFT.y, HAND_LEFT.z);

  // Leather bracer over the left forearm.
  const guard = track(new CylinderGeometry(0.068, 0.06, 1, 7));
  limb(
    guard,
    leather,
    lerpPoint(ELBOW_LEFT, HAND_LEFT, 0.38),
    lerpPoint(ELBOW_LEFT, HAND_LEFT, 0.82),
  );

  // ── Bow ────────────────────────────────────────────────────────────────
  const bowLimb = track(new CylinderGeometry(0.013, 0.022, 1, 6));
  const grip = solid(
    track(new BoxGeometry(0.05, 0.18, 0.06)),
    bowWood,
    BOW_X,
    BOW_Y,
    BOW_Z,
  );
  grip.rotation.z = 0.04;
  limb(bowLimb, bowWood, { x: BOW_X, y: BOW_Y + 0.07, z: BOW_Z }, BOW_TOP);
  limb(bowLimb, bowWood, { x: BOW_X, y: BOW_Y - 0.07, z: BOW_Z }, BOW_BOTTOM);

  // ── Quiver on the back, arrows poking over the shoulder ────────────────
  const quiver = solid(
    track(new CylinderGeometry(0.075, 0.06, 0.42, 8)),
    leather,
    0.16,
    1.15,
    0.2,
  );
  quiver.rotation.set(0.18, 0, -0.22);

  const quiverShaft = track(new CylinderGeometry(0.008, 0.008, 1, 5));
  const fletching = track(new BoxGeometry(0.045, 0.07, 0.012));
  const quiverTops: readonly Point[] = [
    { x: 0.2, y: 1.6, z: 0.3 },
    { x: 0.24, y: 1.57, z: 0.26 },
    { x: 0.15, y: 1.58, z: 0.33 },
  ];
  quiverTops.forEach((top, index) => {
    const base = { x: 0.15 + index * 0.015, y: 1.34, z: 0.22 + index * 0.005 };
    limb(quiverShaft, gold, base, top);
    const feather = solid(
      fletching,
      index % 2 === 0 ? gold : shirtDark,
      top.x,
      top.y - 0.03,
      top.z,
    );
    feather.rotation.y = index * 0.7;
  });

  // ── Right (drawing) arm: re-posed every frame ───────────────────────────
  const drawUpper = new Mesh(upperArm, shirt);
  const drawLower = new Mesh(lowerArm, shirt);
  const drawHand = new Mesh(hand, skin);
  root.add(drawUpper, drawLower, drawHand);

  // ── String + nocked arrow: re-posed every frame ─────────────────────────
  const stringGeometry = track(new CylinderGeometry(0.004, 0.004, 1, 4));
  const upperString = new Mesh(stringGeometry, stringMaterial);
  const lowerString = new Mesh(stringGeometry, stringMaterial);
  root.add(upperString, lowerString);

  const arrowShaft = new Mesh(
    track(new CylinderGeometry(0.007, 0.007, 1, 5)),
    new MeshLambertMaterial({ color: 0xc9a267 }),
  );
  const arrowFletch = new Mesh(
    track(new CylinderGeometry(0.02, 0.024, 1, 5)),
    new MeshLambertMaterial({ color: 0xc4453c }),
  );
  const arrowTip = new Mesh(
    track(new ConeGeometry(0.016, 0.07, 5)),
    new MeshLambertMaterial({ color: 0x8d939c }),
  );
  root.add(arrowShaft, arrowFletch, arrowTip);

  const setDraw = (progress: number): void => {
    const t = clamp(progress, 0, 1);
    const handPoint = lerpPoint(REST_HAND, FULL_HAND, t);
    const elbowPoint = lerpPoint(REST_ELBOW, FULL_ELBOW, t);

    place(drawUpper, SHOULDER_RIGHT, elbowPoint);
    place(drawLower, elbowPoint, handPoint);
    drawHand.position.set(handPoint.x, handPoint.y, handPoint.z);

    // The string forms a V from each limb tip to the drawing hand.
    place(upperString, BOW_TOP, handPoint);
    place(lowerString, BOW_BOTTOM, handPoint);

    // Nocked arrow: nock at the hand, shaft length fixed, pointing forward.
    const tip: Point = {
      x: BOW_X,
      y: BOW_Y + 0.02,
      z: handPoint.z - ARROW_LENGTH,
    };
    const dx = tip.x - handPoint.x;
    const dy = tip.y - handPoint.y;
    const dz = tip.z - handPoint.z;
    const length = Math.hypot(dx, dy, dz) || 1;
    const direction = new Vector3(dx / length, dy / length, dz / length);

    const nock = {
      x: handPoint.x,
      y: handPoint.y,
      z: handPoint.z,
    };
    const shaftEnd = {
      x: nock.x + direction.x * (length - 0.05),
      y: nock.y + direction.y * (length - 0.05),
      z: nock.z + direction.z * (length - 0.05),
    };
    place(arrowShaft, nock, shaftEnd);

    const featherEnd = {
      x: nock.x + direction.x * 0.1,
      y: nock.y + direction.y * 0.1,
      z: nock.z + direction.z * 0.1,
    };
    place(arrowFletch, nock, featherEnd);

    const coneTip = {
      x: tip.x - direction.x * 0.035,
      y: tip.y - direction.y * 0.035,
      z: tip.z - direction.z * 0.035,
    };
    arrowTip.position.set(coneTip.x, coneTip.y, coneTip.z);
    arrowTip.quaternion.copy(quaternionFromUnitVectors(Y_AXIS, direction));
  };

  setDraw(0);

  return {
    root,
    setDraw,
    setPlayerColour(colour) {
      shirt.color.setStyle(colour);
      shirtDark.color.setStyle(colour).multiplyScalar(0.72);
    },
    dispose() {
      scene.remove(root);
      for (const geometry of geometries) geometry.dispose();
    },
  };
};
