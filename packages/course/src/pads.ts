/** Carving a flat, clear shooting pad into a baked world. */

import { heightAt } from "./sample";
import { Surface, type BakedCourse, type SurfaceId } from "./types";

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Flattens a disc of `radius` around `(cx, cz)` to the height already sampled
 * at the centre, blending back to the natural landscape over `blend` metres.
 * Inside the disc the surface becomes `surface`, and trees are cleared across
 * the whole flattened patch. Returns a new baked course; the input is unchanged.
 */
export const flattenPad = (
  course: BakedCourse,
  cx: number,
  cz: number,
  radius: number,
  blend = 10,
  surface: SurfaceId = Surface.Tee,
  /** Flatten to this height instead of the height already at the centre. */
  explicitHeight?: number,
): BakedCourse => {
  const targetHeight = explicitHeight ?? heightAt(course, cx, cz);
  const heights = new Float32Array(course.heights);
  const surfaces = new Uint8Array(course.surfaces);
  const reach = radius + blend;

  const ixMin = Math.max(
    0,
    Math.floor((cx - reach - course.xMin) / course.resolution),
  );
  const ixMax = Math.min(
    course.width - 1,
    Math.ceil((cx + reach - course.xMin) / course.resolution),
  );
  const izMin = Math.max(
    0,
    Math.floor((cz - reach - course.zMin) / course.resolution),
  );
  const izMax = Math.min(
    course.depth - 1,
    Math.ceil((cz + reach - course.zMin) / course.resolution),
  );

  for (let iz = izMin; iz <= izMax; iz++) {
    const z = course.zMin + iz * course.resolution;
    for (let ix = ixMin; ix <= ixMax; ix++) {
      const x = course.xMin + ix * course.resolution;
      const d = Math.hypot(x - cx, z - cz);
      if (d > reach) continue;

      const blendFactor = d <= radius ? 1 : 1 - smoothstep(radius, reach, d);
      const index = iz * course.width + ix;
      const original = heights[index]!;
      heights[index] = original + (targetHeight - original) * blendFactor;
      if (d <= radius) surfaces[index] = surface;
    }
  }

  const clearRadius = reach;
  const trees = course.trees.filter(
    (tree) => Math.hypot(tree.x - cx, tree.z - cz) > clearRadius,
  );

  return { ...course, heights, surfaces, trees };
};
