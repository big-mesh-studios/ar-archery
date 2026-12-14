/** Renders flight + resting arrows; optional CSG knockout for arrow-on-arrow. */

import {
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type Scene,
} from "@random-mesh/rmsl/scene";
import { ARROW_LENGTH, ARROW_RADIUS } from "@ar-archery/engine";
import { normalizeVec, quaternionFromUnitVectors, Y_AXIS } from "./math3";
import { splitRenderedArrow } from "./arrow-split";
import type { Vec3 } from "@ar-archery/engine";

export interface PlacedArrow {
  readonly id: number;
  readonly mesh: Mesh;
  readonly tip: Vec3;
  readonly direction: Vec3; // unit shaft direction
  readonly shaftCenter: Vec3;
}

export interface ArrowRenderer {
  readonly flight: Mesh;
  readonly resting: PlacedArrow[];
  /** Point flight arrow at `tip`, shaft direction `direction`. */
  placeFlight(tip: Vec3, direction: Vec3): void;
  hideFlight(): void;
  /** Convert flight arrow into a resting arrow at `tip`, shaft `direction`. */
  restFlight(tip: Vec3, direction: Vec3): PlacedArrow;
  /** Knock out an existing resting arrow into two CSG halves. */
  knockOut(arrowId: number, hitPoint: Vec3): Mesh[] | undefined;
  /** Move a resting arrow (used when the target board is carried back). */
  translate(arrowId: number, delta: Vec3): void;
  /** Remove all resting + flight arrows. */
  clear(): void;
  dispose(): void;
}

let nextArrowId = 1;

const shaftCenterFor = (tip: Vec3, direction: Vec3): Vec3 => ({
  x: tip.x - direction.x * (ARROW_LENGTH / 2),
  y: tip.y - direction.y * (ARROW_LENGTH / 2),
  z: tip.z - direction.z * (ARROW_LENGTH / 2),
});

export const createArrowRenderer = (scene: Scene): ArrowRenderer => {
  const geometry = new CylinderGeometry(
    ARROW_RADIUS,
    ARROW_RADIUS,
    ARROW_LENGTH,
    6,
  );
  const shaftMaterial = new MeshBasicMaterial({ color: 0x8a5a2b });
  const tipMaterial = shaftMaterial;

  const makeMesh = (name: string): Mesh => {
    const mesh = new Mesh(geometry, tipMaterial);
    mesh.name = name;
    scene.add(mesh);
    return mesh;
  };

  const flight = makeMesh("flight-arrow");
  flight.visible = false;
  const resting: PlacedArrow[] = [];
  const sharedGeometry = geometry;

  const place = (mesh: Mesh, tip: Vec3, direction: Vec3): void => {
    const dir = normalizeVec(direction);
    const center = shaftCenterFor(tip, {
      x: dir.x,
      y: dir.y,
      z: dir.z,
    });
    mesh.position.set(center.x, center.y, center.z);
    mesh.quaternion.copy(
      quaternionFromUnitVectors(Y_AXIS, new Vector3(dir.x, dir.y, dir.z)),
    );
    mesh.visible = true;
  };

  return {
    flight,
    resting,
    placeFlight(tip, direction) {
      place(flight, tip, direction);
    },
    hideFlight() {
      flight.visible = false;
    },
    restFlight(tip, direction) {
      const dir = normalizeVec(direction);
      const center = shaftCenterFor(tip, dir);
      // A separate mesh per resting arrow shares geometry + material.
      const mesh = makeMesh(`resting-arrow-${nextArrowId}`);
      mesh.visible = true;
      mesh.position.set(center.x, center.y, center.z);
      mesh.quaternion.copy(
        quaternionFromUnitVectors(Y_AXIS, new Vector3(dir.x, dir.y, dir.z)),
      );
      const placed: PlacedArrow = {
        id: nextArrowId++,
        mesh,
        tip,
        direction: { x: dir.x, y: dir.y, z: dir.z },
        shaftCenter: center,
      };
      resting.push(placed);
      flight.visible = false;
      return placed;
    },
    knockOut(arrowId, hitPoint) {
      const index = resting.findIndex((a) => a.id === arrowId);
      if (index < 0) return undefined;
      const [arrow] = resting.splice(index, 1);
      if (arrow === undefined) return undefined;
      scene.remove(arrow.mesh);
      // Which point along the shaft was struck? Project hitPoint - shaftCenter
      // onto direction, in 0…1 shaft fraction.
      const rel = {
        x: hitPoint.x - arrow.shaftCenter.x,
        y: hitPoint.y - arrow.shaftCenter.y,
        z: hitPoint.z - arrow.shaftCenter.z,
      };
      const proj =
        rel.x * arrow.direction.x +
        rel.y * arrow.direction.y +
        rel.z * arrow.direction.z;
      const cutFraction = 0.5 + proj / ARROW_LENGTH;
      // Borrow `splitRenderedArrow`, but it needs a scene-added mesh; re-add
      // temporarily since we already removed ours.
      scene.add(arrow.mesh);
      return splitRenderedArrow(
        scene,
        arrow.mesh,
        cutFraction,
        0.14,
        shaftMaterial as MeshBasicMaterial,
      );
    },
    translate(arrowId, delta) {
      const index = resting.findIndex((arrow) => arrow.id === arrowId);
      if (index < 0) return;
      const arrow = resting[index]!;
      const tip: Vec3 = {
        x: arrow.tip.x + delta.x,
        y: arrow.tip.y + delta.y,
        z: arrow.tip.z + delta.z,
      };
      const shaftCenter: Vec3 = {
        x: arrow.shaftCenter.x + delta.x,
        y: arrow.shaftCenter.y + delta.y,
        z: arrow.shaftCenter.z + delta.z,
      };
      arrow.mesh.position.set(shaftCenter.x, shaftCenter.y, shaftCenter.z);
      resting[index] = { ...arrow, tip, shaftCenter };
    },
    clear() {
      for (const arrow of resting) scene.remove(arrow.mesh);
      resting.length = 0;
      flight.visible = false;
    },
    dispose() {
      scene.remove(flight);
      for (const arrow of resting) scene.remove(arrow.mesh);
      resting.length = 0;
      sharedGeometry.dispose();
    },
  };
};
