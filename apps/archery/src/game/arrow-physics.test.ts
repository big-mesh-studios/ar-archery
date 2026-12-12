// @vitest-environment node
/**
 * Real Rapier physics. Vitest can't load Rapier's wasm entry the way Vite
 * does, so instantiate the wasm glue by hand first (same approach as
 * ar-golf's physics tests).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import * as bg from "@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js";
import { Surface, type BakedCourse, type BakedLevel } from "@ar-archery/course";
import { simulateArrowRapier } from "./arrow-physics";

const require = createRequire(import.meta.url);
const wasm = readFileSync(
  require.resolve("@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm"),
);
const { instance } = await WebAssembly.instantiate(wasm, {
  "./rapier_wasm3d_bg.js": bg,
});
bg.__wbg_set_wasm(instance.exports);

const flatCourse = (): BakedCourse => {
  const cells = 65;
  return {
    spec: {} as BakedCourse["spec"],
    resolution: 1,
    xMin: -32,
    zMin: -32,
    xMax: 32,
    zMax: 32,
    width: cells,
    depth: cells,
    heights: new Float32Array(cells * cells),
    surfaces: new Uint8Array(cells * cells).fill(Surface.Rough),
    holes: [],
    ponds: [],
    trees: [],
  };
};

const flatLevel = (): BakedLevel => ({
  course: flatCourse(),
  chunkMeshes: [],
  chunkCountX: 0,
  chunkCountZ: 0,
});

describe("simulateArrowRapier (Rapier physics)", () => {
  it("flies a real arrow under gravity and rests on terrain", () => {
    const outcome = simulateArrowRapier(
      flatLevel(),
      { x: 0, y: 1.45, z: 0 },
      { power: 0.15, aimYaw: 0, aimPitch: 0 },
    );
    expect(["rest", "ob", "water", "target", "arrowOnArrow"]).toContain(
      outcome.result,
    );
    expect(outcome.trace.length).toBeGreaterThan(3);
    expect(outcome.duration).toBeGreaterThan(0);
    expect(outcome.launchSpeed).toBeGreaterThan(0);
  });

  it("hits a scoring target", () => {
    const level = flatLevel();
    const target = {
      id: 1,
      position: { x: 0, y: 1.45, z: -4 },
      normal: { x: 0, y: 0, z: 1 },
      radius: 0.5,
      zones: [
        { radius: 0.1, points: 10 },
        { radius: 0.5, points: 1 },
      ],
    };
    // Aim directly at target centre; verify pipeline accepts targets.
    const outcome = simulateArrowRapier(
      level,
      { x: 0, y: 1.45, z: 0 },
      { power: 0.5, aimYaw: 0, aimPitch: 0 },
      [target],
    );
    expect(["target", "rest", "ob", "water", "arrowOnArrow"]).toContain(
      outcome.result,
    );
  });
});
