/** Deterministic scoring-target placement across the open world. */

import {
  Surface,
  heightAt,
  inBounds,
  pondAt,
  slopeAt,
  surfaceAt,
  type BakedCourse,
} from "@ar-archery/course";
import { BOW_HEIGHT } from "./physics";
import { checkTreeHit } from "./tree-hit";
import type { ArcheryTarget, TargetZone, Vec3 } from "./types";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/** Classic WA target colours. */
export const GOLD = "#e9b949";
export const RED = "#d8443c";
export const BLUE = "#2d6bb5";
export const BLACK = "#1f2430";
export const WHITE = "#f4f1e8";

/**
 * Classic ten-ring scoring, innermost first. The innermost ring scores 10 and
 * is one tenth of the radius; rings widen by a tenth each; the outer ring
 * scores 1. The innermost two rings are gold, then red, blue, black, white.
 */
export const zonesFor = (outerRadius: number): TargetZone[] => {
  const zones: TargetZone[] = [];
  for (let ring = 1; ring <= 10; ring++) {
    // ring 1 is the innermost (smallest radius, 10 points); ring 10 the outer.
    const points = 11 - ring;
    const radius = (outerRadius * ring) / 10;
    const color =
      points >= 9
        ? GOLD
        : points >= 7
          ? RED
          : points >= 5
            ? BLUE
            : points >= 3
              ? BLACK
              : WHITE;
    zones.push({ radius, points, color });
  }
  return zones;
};

const hash = (seed: number, i: number): number => {
  let h = seed ^ Math.imul(i + 1, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const DISTANCE_PATTERN = [24, 36, 52, 78, 110, 48, 64, 92, 140, 42, 88, 120];

/** Check terrain isn't in the way between shooter and target. */
export const hasLineOfSight = (
  course: BakedCourse,
  from: Vec3,
  to: Vec3,
): boolean => {
  const steps = 28;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t;
    const z = from.z + (to.z - from.z) * t;
    const y = from.y + (to.y - from.y) * t;
    if (heightAt(course, x, z) > y + 0.4) return false;
  }
  return true;
};

/**
 * True when no tree trunk or canopy crosses the straight sight line. Uses the
 * same broad-phase grid + analytic trunk/cone fine pass as arrow impacts, so
 * targets are never hidden behind a tree the arrow would actually strike.
 */
export const hasTreeLineOfSight = (
  course: BakedCourse,
  from: Vec3,
  to: Vec3,
): boolean => checkTreeHit(course, from, to) === undefined;

/**
 * Scatters `count` scoring targets around `shooter`, at a spread of distances
 * and heights, facing the shooter, on clear dry slopes with line of sight.
 * Deterministic for a seed.
 */
export const createTargets = (
  course: BakedCourse,
  shooter: Vec3,
  count: number,
  seed = 20261212,
): ArcheryTarget[] => {
  const targets: ArcheryTarget[] = [];
  const maxAttempts = count * 40;
  let attempt = 0;

  while (targets.length < count && attempt < maxAttempts) {
    const i = targets.length;
    const k = attempt;
    attempt += 1;

    // Spread angles around the full circle with seeded jitter; slightly favour
    // the front half in early slots so there are always shots ready ahead.
    const baseAngle = (i / count) * Math.PI * 2 + (hash(seed, k) - 0.5) * 0.5;
    const angle =
      k < count ? baseAngle : hash(seed ^ 0x9e3779b9, k) * Math.PI * 2;
    const pattern = DISTANCE_PATTERN[i % DISTANCE_PATTERN.length]!;
    const distance = pattern + (hash(seed ^ 0x7f4a7c15, k) - 0.5) * 8;

    const x = shooter.x + Math.sin(angle) * distance;
    const z = shooter.z - Math.cos(angle) * distance;
    if (!inBounds(course, x, z)) continue;
    if (Math.hypot(x - shooter.x, z - shooter.z) < 18) continue;
    if (surfaceAt(course, x, z) === Surface.Water) continue;
    if (pondAt(course, x, z) !== undefined) continue;
    if (slopeAt(course, x, z) > 0.35) continue;

    const ground = heightAt(course, x, z);
    // Don't plant a target on the crest poking above everything around it.
    const clearance = clamp(1.0 + distance * 0.008, 1.0, 2.2);
    const faceCenterY = ground + clearance;

    const radius = clamp(0.35 + distance * 0.0035, 0.4, 0.9);

    // Face the shooter, level, aimed at the bow height at the shooter's spot.
    let nx = shooter.x - x;
    let nz = shooter.z - z;
    const horizontal = Math.hypot(nx, nz);
    if (horizontal < 1e-4) continue;
    nx /= horizontal;
    nz /= horizontal;

    const faceCenter: Vec3 = { x, y: faceCenterY + radius * 0.2, z };

    // Clear a thin sight line; hills, trunks or canopies between shooter and
    // target disqualify. Test the centre and both face edges so a tree that
    // covers half the target is rejected too.
    const aimHeight =
      shooter.y || heightAt(course, shooter.x, shooter.z) + BOW_HEIGHT;
    const sightFrom: Vec3 = { x: shooter.x, y: aimHeight, z: shooter.z };
    const tangentX = -nz;
    const tangentZ = nx;
    const edge = radius * 0.92;
    let blocked = false;
    for (const offset of [-edge, 0, edge]) {
      const sightTo: Vec3 = {
        x: faceCenter.x + tangentX * offset,
        y: faceCenter.y,
        z: faceCenter.z + tangentZ * offset,
      };
      if (!hasLineOfSight(course, sightFrom, sightTo)) {
        blocked = true;
        break;
      }
      if (!hasTreeLineOfSight(course, sightFrom, sightTo)) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    // Keep targets away from trees on both face and stand.
    for (const tree of course.trees) {
      const dx = tree.x - x;
      const dz = tree.z - z;
      if (Math.hypot(dx, dz) < tree.scale * 1.4 + radius + 0.5) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    // Keep targets from crowding one another.
    for (const existing of targets) {
      if (Math.hypot(existing.position.x - x, existing.position.z - z) < 10) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    targets.push({
      id: targets.length + 1,
      position: faceCenter,
      normal: { x: nx, y: 0, z: nz },
      radius,
      zones: zonesFor(radius),
      label: `Target ${targets.length + 1}`,
    });
  }

  // Fallback: relax most checks and drop remaining targets on open ground
  // nearby, but still prefer a slot with a clear tree line so a target is not
  // hidden behind a canopy. If nothing is clear, place it anyway.
  const fallbackAimHeight =
    shooter.y || heightAt(course, shooter.x, shooter.z) + BOW_HEIGHT;
  while (targets.length < count) {
    const i = targets.length;
    let x = 0;
    let z = 0;
    let nx = 0;
    let nz = 1;
    let ground = 0;
    let found = false;

    for (let attempt = 0; attempt < 36; attempt += 1) {
      const angle =
        (i / count) * Math.PI * 2 +
        attempt * 0.37 * (attempt % 2 === 0 ? 1 : -1);
      const distance = 30 + (i % 3) * 20 + (attempt % 5) * 7;
      const px = clamp(
        shooter.x + Math.sin(angle) * distance,
        course.xMin + 5,
        course.xMax - 5,
      );
      const pz = clamp(
        shooter.z - Math.cos(angle) * distance,
        course.zMin + 5,
        course.zMax - 5,
      );
      let dx = shooter.x - px;
      let dz = shooter.z - pz;
      const horizontal = Math.hypot(dx, dz);
      if (horizontal < 12) continue;
      dx /= horizontal;
      dz /= horizontal;
      const g = heightAt(course, px, pz);
      const sightTo: Vec3 = { x: px, y: g + 1.2, z: pz };
      if (
        !hasLineOfSight(
          course,
          { x: shooter.x, y: fallbackAimHeight, z: shooter.z },
          sightTo,
        ) ||
        !hasTreeLineOfSight(
          course,
          { x: shooter.x, y: fallbackAimHeight, z: shooter.z },
          sightTo,
        )
      ) {
        continue;
      }
      let treeAtFace = false;
      for (const tree of course.trees) {
        if (Math.hypot(tree.x - px, tree.z - pz) < tree.scale * 1.4 + 0.9) {
          treeAtFace = true;
          break;
        }
      }
      if (treeAtFace) continue;

      x = px;
      z = pz;
      nx = dx;
      nz = dz;
      ground = g;
      found = true;
      break;
    }

    if (!found) {
      const angle = (i / count) * Math.PI * 2;
      const distance = 30 + (i % 3) * 20;
      x = clamp(
        shooter.x + Math.sin(angle) * distance,
        course.xMin + 5,
        course.xMax - 5,
      );
      z = clamp(
        shooter.z - Math.cos(angle) * distance,
        course.zMin + 5,
        course.zMax - 5,
      );
      ground = heightAt(course, x, z);
      let dx = shooter.x - x;
      let dz = shooter.z - z;
      const horizontal = Math.hypot(dx, dz) || 1;
      nx = dx / horizontal;
      nz = dz / horizontal;
    }

    targets.push({
      id: targets.length + 1,
      position: { x, y: ground + 1.2, z },
      normal: { x: nx, y: 0, z: nz },
      radius: 0.5,
      zones: zonesFor(0.5),
      label: `Target ${targets.length + 1}`,
    });
  }

  return targets;
};
