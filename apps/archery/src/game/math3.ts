/** Small vector + quaternion helpers for arrow rendering and physics. */

import { Quaternion, Vector3 } from "@random-mesh/rmsl/scene";

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export const vecLength = (v: Vec3Like): number => Math.hypot(v.x, v.y, v.z);

export const normalizeVec = (v: Vec3Like): Vector3 => {
  const length = vecLength(v);
  if (length < 1e-9) return new Vector3(0, 1, 0);
  return new Vector3(v.x / length, v.y / length, v.z / length);
};

export const Y_AXIS = new Vector3(0, 1, 0);

/**
 * Quaternion taking unit vector `from` onto unit vector `to`
 * (three.js `setFromUnitVectors` semantics).
 */
export const quaternionFromUnitVectors = (
  from: Vector3,
  to: Vector3,
): Quaternion => {
  const rx = from.y * to.z - from.z * to.y;
  const ry = from.z * to.x - from.x * to.z;
  const rz = from.x * to.y - from.y * to.x;
  const rw = 1 + from.dot(to);

  if (rw < 1e-6) {
    // 180°: pick any perpendicular axis.
    const perp =
      Math.abs(from.x) > 0.6 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    // cross(from, perp)
    const cx = from.y * perp.z - from.z * perp.y;
    const cy = from.z * perp.x - from.x * perp.z;
    const cz = from.x * perp.y - from.y * perp.x;
    const len = Math.hypot(cx, cy, cz) || 1;
    return new Quaternion(cx / len, cy / len, cz / len, 0).normalize();
  }

  return new Quaternion(rx, ry, rz, rw).normalize();
};
