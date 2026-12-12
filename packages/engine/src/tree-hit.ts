/**
 * Arrows vs. trees.
 *
 * Trees are placed procedurally and rendered as a short trunk plus a tall
 * canopy cone. This module tests the arrow's per-step segment against those
 * two volumes, using a small spatial hash so a 1,400-tree course stays cheap
 * during a 30 s flight preview. The terminal hit is a first-class arrow event
 * (`kind: "tree"`), which lets the renderer stick the arrow and the audio
 * layer play the woody knock.
 */

import type { BakedCourse, TreeSpec } from "@ar-archery/course";
import type { Vec3 } from "./types";

/** Matches the trunk/canopy geometry in `course-view.ts`. */
const TRUNK_RADIUS = 0.24;
const TRUNK_TOP = 0.9; // rendered cylinder is centred on the tree origin
const CANOPY_RADIUS = 1.35;
const CANOPY_BASE = 0.8;
const CANOPY_HEIGHT = 3.1;

const CELL_SIZE = 4;
/** Broad-phase reach: the widest possible canopy (max tree scale 1.68). */
const MAX_CANOPY_REACH = CANOPY_RADIUS * 1.7;

export interface TreeHit {
  /** Point where the arrow entered the trunk or canopy. */
  readonly position: Vec3;
  /** Fraction along the incoming step, 0…1. */
  readonly t: number;
}

interface TreeIndex {
  readonly cells: Map<string, readonly number[]>;
}

const indexCache = new WeakMap<BakedCourse, TreeIndex>();

const cellKey = (cx: number, cz: number): string => `${cx},${cz}`;

const indexFor = (course: BakedCourse): TreeIndex => {
  const cached = indexCache.get(course);
  if (cached !== undefined) return cached;
  const cells = new Map<string, number[]>();
  course.trees.forEach((tree, index) => {
    const key = cellKey(
      Math.floor(tree.x / CELL_SIZE),
      Math.floor(tree.z / CELL_SIZE),
    );
    const bucket = cells.get(key);
    if (bucket === undefined) cells.set(key, [index]);
    else bucket.push(index);
  });
  const index: TreeIndex = { cells };
  indexCache.set(course, index);
  return index;
};

const pointAt = (from: Vec3, dx: number, dy: number, dz: number, t: number) =>
  ({ x: from.x + dx * t, y: from.y + dy * t, z: from.z + dz * t }) as const;

/** Roots of a·t² + b·t + c = 0, sorted ascending; empty when there are none. */
const quadraticRoots = (a: number, b: number, c: number): number[] => {
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) < 1e-12) return [];
    return [-c / b];
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  const r0 = (-b - root) / (2 * a);
  const r1 = (-b + root) / (2 * a);
  return r0 <= r1 ? [r0, r1] : [r1, r0];
};

/**
 * Earliest point where the segment `from → to` enters the tree's trunk
 * cylinder or canopy cone. Returns `undefined` when the segment misses.
 */
const hitTree = (
  from: Vec3,
  dx: number,
  dy: number,
  dz: number,
  tree: TreeSpec,
): TreeHit | undefined => {
  const scale = tree.scale;
  const base = tree.y;
  const trunkTop = base + TRUNK_TOP * scale;
  const trunkRadius = TRUNK_RADIUS * scale;

  let best: TreeHit | undefined;

  // --- Trunk: vertical cylinder with an optional top cap. ---
  const ox = from.x - tree.x;
  const oz = from.z - tree.z;
  // Starting inside the trunk already counts as an immediate hit.
  if (
    from.y >= base - 1e-9 &&
    from.y <= trunkTop + 1e-9 &&
    ox * ox + oz * oz <= trunkRadius * trunkRadius
  ) {
    best = { position: { ...from }, t: 0 };
  }
  const a = dx * dx + dz * dz;
  const b = 2 * (ox * dx + oz * dz);
  const c = ox * ox + oz * oz - trunkRadius * trunkRadius;
  const trunkRoots = quadraticRoots(a, b, c);
  for (const t of trunkRoots) {
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const y = from.y + dy * t;
    if (y >= base - 1e-9 && y <= trunkTop + 1e-9) {
      const clamped = Math.max(0, Math.min(1, t));
      if (best === undefined || clamped < best.t) {
        best = { position: pointAt(from, dx, dy, dz, clamped), t: clamped };
      }
      break;
    }
  }
  if (best === undefined && Math.abs(dy) > 1e-9) {
    // Top cap, in case the arrow drops onto the trunk from above.
    const t = (trunkTop - from.y) / dy;
    if (t >= 0 && t <= 1) {
      const px = ox + dx * t;
      const pz = oz + dz * t;
      if (px * px + pz * pz <= trunkRadius * trunkRadius) {
        best = { position: pointAt(from, dx, dy, dz, t), t };
      }
    }
  }

  // --- Canopy: upright cone, apex at base + 3.9·scale, base at +0.8·scale. ---
  const apexY = base + (CANOPY_BASE + CANOPY_HEIGHT) * scale;
  const canopyBaseY = base + CANOPY_BASE * scale;
  const slope = CANOPY_RADIUS / CANOPY_HEIGHT; // radius per metre below apex
  const qx = from.x - tree.x;
  const qy = from.y - apexY;
  const qz = from.z - tree.z;
  // Starting inside the canopy: clamp to the launch point.
  if (
    from.y >= canopyBaseY - 1e-9 &&
    from.y <= apexY + 1e-9 &&
    qx * qx + qz * qz <= (slope * (apexY - from.y)) ** 2
  ) {
    best = { position: { ...from }, t: 0 };
  }
  const ca = dx * dx + dz * dz - slope * slope * dy * dy;
  const cb = 2 * (qx * dx + qz * dz - slope * slope * qy * dy);
  const cc = qx * qx + qz * qz - slope * slope * qy * qy;
  const canopyRoots = quadraticRoots(ca, cb, cc);
  for (const t of canopyRoots) {
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const y = from.y + dy * t;
    if (y < canopyBaseY - 1e-9 || y > apexY + 1e-9) continue;
    const clamped = Math.max(0, Math.min(1, t));
    if (best === undefined || clamped < best.t) {
      best = {
        position: pointAt(from, dx, dy, dz, clamped),
        t: clamped,
      };
    }
    break;
  }
  if (Math.abs(dy) > 1e-9) {
    // Base cap: an arrow rising into the underside of the canopy.
    const t = (canopyBaseY - from.y) / dy;
    if (t >= 0 && t <= 1) {
      const px = qx + dx * t;
      const pz = qz + dz * t;
      const maxRadius = CANOPY_RADIUS * scale;
      if (px * px + pz * pz <= maxRadius * maxRadius) {
        if (best === undefined || t < best.t) {
          best = { position: pointAt(from, dx, dy, dz, t), t };
        }
      }
    }
  }

  return best;
};

/**
 * Check one flight step against every nearby tree, returning the earliest
 * entry point. `course.trees` is indexed lazily and cached per course.
 */
export const checkTreeHit = (
  course: BakedCourse,
  from: Vec3,
  to: Vec3,
): TreeHit | undefined => {
  const trees = course.trees;
  if (trees.length === 0) return undefined;

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const index = indexFor(course);
  const minX = Math.min(from.x, to.x) - MAX_CANOPY_REACH;
  const maxX = Math.max(from.x, to.x) + MAX_CANOPY_REACH;
  const minZ = Math.min(from.z, to.z) - MAX_CANOPY_REACH;
  const maxZ = Math.max(from.z, to.z) + MAX_CANOPY_REACH;
  const cx0 = Math.floor(minX / CELL_SIZE);
  const cx1 = Math.floor(maxX / CELL_SIZE);
  const cz0 = Math.floor(minZ / CELL_SIZE);
  const cz1 = Math.floor(maxZ / CELL_SIZE);

  let best: TreeHit | undefined;
  for (let cx = cx0; cx <= cx1; cx += 1) {
    for (let cz = cz0; cz <= cz1; cz += 1) {
      const bucket = index.cells.get(cellKey(cx, cz));
      if (bucket === undefined) continue;
      for (const treeIndex of bucket) {
        const tree = trees[treeIndex];
        if (tree === undefined) continue;
        const hit = hitTree(from, dx, dy, dz, tree);
        if (hit === undefined) continue;
        if (best === undefined || hit.t < best.t) best = hit;
      }
    }
  }
  return best;
};
