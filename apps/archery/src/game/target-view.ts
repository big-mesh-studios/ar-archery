/**
 * The single tournament target: a painted WA face on a straw boss, lashed to a
 * wheeled wooden frame. The venue carries it further down the lane between
 * rounds, so every mesh lives in one group whose position the world can move.
 */

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Texture,
  type BufferGeometry,
  type Scene,
} from "@random-mesh/rmsl/scene";
import type { ArcheryTarget } from "@ar-archery/engine";
import { BLACK, BLUE, GOLD, RED, WHITE } from "@ar-archery/engine";

export interface TargetView {
  readonly group: Group;
  /** Place the target: `groundY` is the arena ground under its frame. */
  setTarget(target: ArcheryTarget, groundY: number): void;
  dispose(): void;
}

/** Paint the classic WA target face onto a canvas. */
export const createTargetTexture = (
  target: ArcheryTarget,
): HTMLCanvasElement => {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("A 2D context is required for targets.");

  const centre = size / 2;
  const zones = [...target.zones].sort((a, b) => b.radius - a.radius); // outer first
  const outer = target.radius;

  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, size, size);

  for (const zone of zones) {
    const r = (zone.radius / outer) * (size / 2 - 8);
    ctx.beginPath();
    ctx.arc(centre, centre, r, 0, Math.PI * 2);
    ctx.fillStyle = zone.color ?? WHITE;
    ctx.fill();
  }

  // Ring boundaries.
  ctx.strokeStyle = "rgba(30,30,30,0.45)";
  ctx.lineWidth = 1.5;
  for (const zone of zones) {
    const r = (zone.radius / outer) * (size / 2 - 8);
    ctx.beginPath();
    ctx.arc(centre, centre, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Centre cross for the innermost "X".
  ctx.strokeStyle = BLACK;
  ctx.lineWidth = 3;
  const innermost = target.zones[0]?.radius ?? outer * 0.1;
  const innerR = (innermost / outer) * (size / 2 - 8) * 0.5;
  ctx.beginPath();
  ctx.moveTo(centre - innerR, centre - innerR);
  ctx.lineTo(centre + innerR, centre + innerR);
  ctx.moveTo(centre + innerR, centre - innerR);
  ctx.lineTo(centre - innerR, centre + innerR);
  ctx.stroke();

  void BLUE;
  void GOLD;
  void RED;
  return canvas;
};

export const createTargetView = (scene: Scene): TargetView => {
  const group = new Group();
  group.name = "tournament-target";
  scene.add(group);

  const wood = new MeshLambertMaterial({ color: 0x6b4526 });
  const iron = new MeshLambertMaterial({ color: 0x4a4c52 });
  const straw = new MeshLambertMaterial({ color: 0xc39a5a });
  const rope = new MeshLambertMaterial({ color: 0xb9a274 });

  const geometries: BufferGeometry[] = [];
  const track = <T extends BufferGeometry>(geometry: T): T => {
    geometries.push(geometry);
    return geometry;
  };

  // Wheeled sled the boss is lashed to.
  const deck = new Mesh(track(new BoxGeometry(2.5, 0.18, 1.15)), wood);
  deck.position.y = 0.42;
  group.add(deck);

  const axle = new Mesh(track(new CylinderGeometry(0.07, 0.07, 2.2, 6)), iron);
  axle.rotation.z = Math.PI / 2;
  axle.position.set(0, 0.3, 0);
  group.add(axle);

  const wheelGeometry = track(new CylinderGeometry(0.3, 0.3, 0.14, 10));
  for (const x of [-0.95, 0.95]) {
    const wheel = new Mesh(wheelGeometry, wood);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(x, 0.3, 0);
    group.add(wheel);
  }

  // Two uprights and a crossbar behind the face.
  const uprightGeometry = track(new BoxGeometry(0.13, 2.3, 0.13));
  for (const x of [-0.62, 0.62]) {
    const upright = new Mesh(uprightGeometry, wood);
    upright.position.set(x, 1.45, -0.3);
    group.add(upright);
  }
  const crossbar = new Mesh(track(new BoxGeometry(1.5, 0.12, 0.12)), wood);
  crossbar.position.set(0, 2.55, -0.3);
  group.add(crossbar);

  // Straw boss: a square box, then the painted face on its front (local z=0,
  // which is exactly the scoring plane the engine tests).
  const boss = new Mesh(track(new BoxGeometry(2.3, 2.3, 0.2)), straw);
  boss.position.set(0, 1.65, -0.11);
  group.add(boss);

  const bossTrim = new Mesh(track(new BoxGeometry(2.42, 2.42, 0.1)), rope);
  bossTrim.position.set(0, 1.65, -0.18);
  group.add(bossTrim);

  let faceMesh: Mesh | undefined;
  let faceTexture: Texture | undefined;
  let faceGeometry: PlaneGeometry | undefined;
  let faceRadius = 0;

  const buildFace = (target: ArcheryTarget): void => {
    if (faceMesh !== undefined) group.remove(faceMesh);
    faceGeometry?.dispose();
    faceTexture?.dispose();
    faceRadius = target.radius;
    faceTexture = new Texture(createTargetTexture(target));
    faceGeometry = new PlaneGeometry(target.radius * 2, target.radius * 2);
    const material = new MeshBasicMaterial({
      color: 0xffffff,
      map: faceTexture,
    });
    faceMesh = new Mesh(faceGeometry, material);
    faceMesh.name = "target-face";
    // Local z = 0 is the scoring plane; the boss sits just behind it.
    faceMesh.position.set(0, 1.65, 0);
    group.add(faceMesh);
  };

  return {
    group,
    setTarget(target, groundY) {
      group.position.set(target.position.x, groundY, target.position.z);
      if (
        faceMesh === undefined ||
        Math.abs(faceRadius - target.radius) > 1e-4
      ) {
        buildFace(target);
      }
      if (faceMesh !== undefined) {
        faceMesh.position.y = target.position.y - groundY;
      }
      // Keep the boss and frame centred on the face height as well.
      const faceLocalY = target.position.y - groundY;
      boss.position.y = faceLocalY;
      bossTrim.position.y = faceLocalY;
      crossbar.position.y = faceLocalY + target.radius + 0.2;
    },
    dispose() {
      scene.remove(group);
      for (const geometry of geometries) geometry.dispose();
      faceGeometry?.dispose();
      faceTexture?.dispose();
    },
  };
};
