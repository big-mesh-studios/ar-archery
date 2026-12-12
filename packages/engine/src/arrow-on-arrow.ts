/** Detecting an incoming arrow landing straight onto another resting arrow. */

import { ARROW_LENGTH, ARROW_RADIUS } from "./physics";
import type { Vec3 } from "./types";

export interface RestingArrowBody {
  readonly id: number;
  /** Centre of the resting shaft. */
  readonly shaftCenter: Vec3;
  /** Unit shaft direction. */
  readonly direction: Vec3;
}

export interface ArrowOnArrowHit {
  readonly arrowId: number;
  /** Point on the struck arrow's shaft. */
  readonly position: Vec3;
  /** Fraction along the incoming step, 0…1. */
  readonly t: number;
  /** Fraction along the struck arrow's shaft, 0…1. */
  readonly shaftFraction: number;
  /** How parallel the two shafts are, 0…1. */
  readonly alignment: number;
}

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

const sub = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});

const add = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});

const scale = (a: Vec3, s: number): Vec3 => ({
  x: a.x * s,
  y: a.y * s,
  z: a.z * s,
});

const lengthOf = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);

export const normalizeVec3 = (a: Vec3): Vec3 => {
  const len = lengthOf(a);
  return len < 1e-9 ? { x: 0, y: 1, z: 0 } : scale(a, 1 / len);
};

/**
 * Closest points between segments `a0→a1` and `b0→b1`; returns squared
 * distance plus parameters. Standard closest-point-between-segments.
 */
export const segmentSegmentClosest = (
  a0: Vec3,
  a1: Vec3,
  b0: Vec3,
  b1: Vec3,
): {
  squaredDistance: number;
  s: number;
  t: number;
  pointA: Vec3;
  pointB: Vec3;
} => {
  const d1 = sub(a1, a0);
  const d2 = sub(b1, b0);
  const r = sub(a0, b0);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);

  let s: number;
  let t: number;

  if (a <= 1e-12 && e <= 1e-12) {
    s = 0;
    t = 0;
  } else if (a <= 1e-12) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = dot(d1, r);
    if (e <= 1e-12) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = dot(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const pointA = add(a0, scale(d1, s));
  const pointB = add(b0, scale(d2, t));
  const diff = sub(pointA, pointB);
  return { squaredDistance: dot(diff, diff), s, t, pointA, pointB };
};

/**
 * Checks whether the incoming arrow (tip `p0`→`p1`, current velocity
 * `velocity`, shaft direction taken from velocity) lands straight onto a
 * resting arrow. "Straight on" means the shafts are nearly parallel, the
 * incoming arrow arrives along the struck shaft's axis, and the closest points
 * are inside both shafts.
 */
export const checkArrowOnArrow = (
  resting: readonly RestingArrowBody[],
  p0tip: Vec3,
  p1tip: Vec3,
  velocity: Vec3,
  tStep0 = 0,
): ArrowOnArrowHit | undefined => {
  const speed = lengthOf(velocity);
  if (speed < 1e-6) return undefined;
  const incomingDir = scale(velocity, 1 / speed);

  // Incoming shaft for the current pose: arrow tip at `p1tip`, shaft
  // trailing back along `-incomingDir`; check it against resting shafts.
  const incomingCenter = add(p1tip, scale(incomingDir, -ARROW_LENGTH / 2));
  const incomingSeg0 = add(
    incomingCenter,
    scale(incomingDir, -ARROW_LENGTH / 2),
  );
  const incomingSeg1 = add(
    incomingCenter,
    scale(incomingDir, +ARROW_LENGTH / 2),
  );

  for (const arrow of resting) {
    const restDir = normalizeVec3(arrow.direction);
    const alignment = Math.abs(dot(incomingDir, restDir));
    if (alignment < 0.94) continue; // not landing straight onto the shaft

    const restSeg0 = add(arrow.shaftCenter, scale(restDir, -ARROW_LENGTH / 2));
    const restSeg1 = add(arrow.shaftCenter, scale(restDir, +ARROW_LENGTH / 2));
    const tolerance = ARROW_RADIUS * 4;

    // A. Incoming tip sweeping into contact with a resting shaft this step.
    const contact = segmentSegmentClosest(p0tip, p1tip, restSeg0, restSeg1);
    if (contact.squaredDistance <= tolerance * tolerance) {
      const toHit = sub(contact.pointB, p0tip);
      if (dot(toHit, velocity) >= 0) {
        return {
          arrowId: arrow.id,
          position: contact.pointB,
          t: clamp(contact.s, 0, 1),
          shaftFraction: clamp(contact.t, 0, 1),
          alignment,
        };
      }
    }

    // B. Incoming shaft for the current pose == overlapping a resting shaft.
    const incomingCenter = add(p1tip, scale(incomingDir, -ARROW_LENGTH / 2));
    const incomingSeg0 = add(
      incomingCenter,
      scale(incomingDir, -ARROW_LENGTH / 2),
    );
    const incomingSeg1 = add(
      incomingCenter,
      scale(incomingDir, +ARROW_LENGTH / 2),
    );

    const closest = segmentSegmentClosest(
      incomingSeg0,
      incomingSeg1,
      restSeg0,
      restSeg1,
    );
    if (closest.squaredDistance > tolerance * tolerance) continue;

    // The incoming arrow must travel towards the contact point, not away.
    const toHit = sub(closest.pointB, p0tip);
    if (dot(toHit, velocity) < 0) continue;

    return {
      arrowId: arrow.id,
      position: closest.pointB,
      t: tStep0,
      shaftFraction: clamp(closest.t, 0, 1),
      alignment,
    };
  }

  return undefined;
};
