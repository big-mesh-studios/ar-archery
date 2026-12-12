/**
 * Splitting an arrow in two with `@random-mesh/rmsl-bvh-csg`.
 *
 * When an incoming arrow lands straight onto another arrow, we knock the
 * struck arrow apart: a CSG INTERSECTION on either side of the hit point keeps
 * the two halves, and each half is kicked with a slight rotation about the hit
 * point. Two intersections either side plus a small rotation; pure geometry,
 * no renderer required.
 */

import { Brush, Evaluator, INTERSECTION } from "@random-mesh/rmsl-bvh-csg";
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  type Scene,
} from "@random-mesh/rmsl/scene";
import { ARROW_LENGTH, ARROW_RADIUS } from "@ar-archery/engine";

export interface SplitArrowResult {
  /** Both halves, in arrow-local shaft space, hit point at `cutPoint`. */
  readonly pieces: readonly [BufferGeometry, BufferGeometry];
  /** The hit point on the shaft axis, local coordinate. */
  readonly cutPoint: number;
}

const rotateXAroundPivot = (
  geometry: BufferGeometry,
  pivotY: number,
  angle: number,
): void => {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  if (position === undefined) return;
  const pos = position.array as Float32Array;
  const norm = normal?.array as Float32Array | undefined;

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  for (let i = 0; i < position.count; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = pos[i * 3 + 2]!;
    const relY = y - pivotY;
    // Rotate about the shaft X axis through (0, pivotY, 0).
    pos[i * 3 + 1] = pivotY + relY * cos - z * sin;
    pos[i * 3 + 2] = relY * sin + z * cos;
    void x;
    if (norm !== undefined && normal !== undefined) {
      const nx = norm[i * 3]!;
      const ny = norm[i * 3 + 1]!;
      const nz = norm[i * 3 + 2]!;
      norm[i * 3 + 1] = ny * cos - nz * sin;
      norm[i * 3 + 2] = ny * sin + nz * cos;
      void nx;
    }
  }
};

/**
 * Splits a centred `length` × `radius` shaft at `cutPoint` (local shaft
 * coordinate, −L/2…L/2) into two pieces; piece A keeps everything before the
 * hit, piece B everything after; then piece A is kicked `+angle`, piece B
 * `−angle`, both rotated about the hit point on the shaft axis.
 */
export const splitArrowWithCsg = (
  length = ARROW_LENGTH,
  radius = ARROW_RADIUS,
  cutPoint = 0,
  angle = 0.12,
): SplitArrowResult => {
  const shaft = new Brush(
    new CylinderGeometry(radius, radius, length, 12),
    new MeshBasicMaterial(),
  );
  shaft.updateMatrixWorld(true);

  const evaluator = new Evaluator();
  evaluator.attributes = ["position", "normal"];

  const clampedCut = Math.max(
    -length / 2 + radius * 4,
    Math.min(length / 2 - radius * 4, cutPoint),
  );
  const margin = length * 0.25 + radius * 4;
  const extent = radius * 40;

  // Half-space boxes either side of the hit point on the shaft axis.
  const cutterA = new Brush(
    new BoxGeometry(extent, clampedCut + length / 2 + margin, extent),
    new MeshBasicMaterial(),
  );
  cutterA.position.y = (-length / 2 - margin + clampedCut) / 2;
  cutterA.updateMatrixWorld(true);

  const cutterB = new Brush(
    new BoxGeometry(extent, length / 2 + margin - clampedCut, extent),
    new MeshBasicMaterial(),
  );
  cutterB.position.y = (clampedCut + length / 2 + margin) / 2;
  cutterB.updateMatrixWorld(true);

  const pieceA = evaluator.evaluate(shaft, cutterA, INTERSECTION) as Brush;
  const pieceB = evaluator.evaluate(shaft, cutterB, INTERSECTION) as Brush;

  const geometryA = pieceA.geometry;
  const geometryB = pieceB.geometry;

  rotateXAroundPivot(geometryA, clampedCut, +angle);
  rotateXAroundPivot(geometryB, clampedCut, -angle);

  // CSG results retain nothing we need from the source brush transforms; both
  // pieces share the original shaft's local frame.
  return { pieces: [geometryA, geometryB], cutPoint: clampedCut };
};

/**
 * Replace `mesh` in `scene` with its two CSG halves, kicked slightly apart
 * about the hit point. `cutFraction` is where along the shaft the incoming
 * arrow struck, 0…1 from shaft tip-end to tail-end in rendered shaft space.
 */
export const splitRenderedArrow = (
  scene: Scene,
  mesh: Mesh,
  cutFraction = 0.5,
  angle = 0.12,
  material?: MeshBasicMaterial,
): Mesh[] => {
  const clampedFraction = Math.max(0.08, Math.min(0.92, cutFraction));
  const cutPoint = clampedFraction * ARROW_LENGTH - ARROW_LENGTH / 2;
  const { pieces } = splitArrowWithCsg(
    ARROW_LENGTH,
    ARROW_RADIUS,
    cutPoint,
    angle,
  );

  const sharedMaterial = material ?? (mesh.material as MeshBasicMaterial);
  const replacements: Mesh[] = [];
  for (const geometry of pieces) {
    const piece = new Mesh(geometry, sharedMaterial);
    piece.position.copy(mesh.position);
    piece.quaternion.copy(mesh.quaternion);
    piece.scale.copy(mesh.scale);
    piece.name = `${mesh.name || "arrow"}-split`;
    scene.add(piece);
    replacements.push(piece);
  }
  scene.remove(mesh);
  return replacements;
};
