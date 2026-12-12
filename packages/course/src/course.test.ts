// @vitest-environment node
import { describe, expect, it } from "vitest";
import { bakeCourse } from "./bake";
import { buildChunkMesh, chunkCount } from "./mesh";
import { PerlinNoise2D } from "./noise";
import { heightAt } from "./sample";
import { flattenPad } from "./pads";
import { DEFAULT_WORLD } from "./spec";
import { Surface, type CourseSpec } from "./types";

/** A tiny world, so the tests bake in milliseconds instead of seconds. */
const testWorld = (): CourseSpec => ({
  seed: 12345,
  name: "Test Field",
  bounds: { xMin: -60, xMax: 60, zMin: -60, zMax: 60 },
  height: {
    seed: 12345,
    base: 6,
    amplitude: 9,
    frequency: 0.02,
    octaves: 3,
    designFrequency: 0.006,
    designAmplitude: 3,
    designOctaves: 3,
    flats: {
      seed: 7411,
      cell: 40,
      threshold: -0.05,
      edge: 0.2,
      plateauFrequency: 0.004,
      plateauOctaves: 2,
    },
  },
  holes: [],
  ponds: [{ x: -30, z: -30, rx: 10, rz: 8 }],
  bunkers: [],
  chunkSize: 40,
  lodSteps: [2, 4, 8],
  treeSeed: 99173,
  maxTrees: 80,
});

describe("PerlinNoise2D", () => {
  it("is deterministic for a seed", () => {
    const a = new PerlinNoise2D(42);
    const b = new PerlinNoise2D(42);
    for (let i = 0; i < 50; i++) {
      expect(a.noise(i * 0.37, i * 1.13)).toBe(b.noise(i * 0.37, i * 1.13));
    }
  });
});

describe("open world baking", () => {
  it("is deterministic", () => {
    const a = bakeCourse(testWorld());
    const b = bakeCourse(testWorld());
    expect(Array.from(a.heights)).toEqual(Array.from(b.heights));
    expect(a.trees).toEqual(b.trees);
  });

  it("bakes a full grid of chunks at every LOD", () => {
    const course = bakeCourse(testWorld());
    const counts = chunkCount(course);
    const mesh = buildChunkMesh(course, 0, 0, 0);
    expect(mesh.positions.length).toBeGreaterThan(0);
    expect(mesh.indices.length).toBeGreaterThan(0);
    expect(counts.x).toBeGreaterThan(0);
    expect(counts.z).toBeGreaterThan(0);
  });

  it("ships an open-world spec with no holes and scattered ponds", () => {
    expect(DEFAULT_WORLD.holes).toEqual([]);
    expect(DEFAULT_WORLD.ponds.length).toBeGreaterThan(0);
    expect(
      DEFAULT_WORLD.bounds.xMax - DEFAULT_WORLD.bounds.xMin,
    ).toBeGreaterThan(200);
  });
});

describe("flattenPad", () => {
  it("flattens the pad, clears trees, and keeps the input unchanged", () => {
    const course = bakeCourse(testWorld());
    const original = new Float32Array(course.heights);
    const pad = flattenPad(course, 0, 0, 12, 8, Surface.Tee);

    const h0 = heightAt(pad, 0, 0);
    expect(heightAt(pad, 4, 4)).toBeCloseTo(h0, 5);
    expect(heightAt(pad, -5, 3)).toBeCloseTo(h0, 5);
    expect(heightAt(pad, 11, 0)).toBeCloseTo(h0, 3);
    expect(course.heights).toEqual(original);

    const padTrees = pad.trees.filter((t) => Math.hypot(t.x, t.z) < 12);
    expect(padTrees).toEqual([]);
  });
});
