/**
 * The shipped open world. One finite, hilly, procedurally generated meadow with
 * scattered ponds, wooded shelves, a flat shooting pad at the origin and room
 * for archery targets out to the horizon. Everything is metres; chunks are
 * 40 m; every chunk at every LOD is baked once in a worker.
 */

import type { CourseSpec } from "./types";

export const DEFAULT_WORLD: CourseSpec = {
  seed: 20261212,
  name: "Arrowfield",
  // A square finite open world. The shooting pad sits at the origin with clear
  // ground around it; ponds, trees and hills fill the rest.
  bounds: {
    xMin: -320,
    xMax: 320,
    zMin: -320,
    zMax: 320,
  },
  height: {
    seed: 20261212,
    base: 9,
    amplitude: 15,
    frequency: 0.0075,
    octaves: 4,
    designFrequency: 0.0028,
    designAmplitude: 5,
    designOctaves: 3,
    flats: {
      seed: 7411,
      cell: 54,
      threshold: -0.05,
      edge: 0.2,
      plateauFrequency: 0.0016,
      plateauOctaves: 2,
    },
  },
  holes: [],
  ponds: [
    { x: 120, z: 90, rx: 24, rz: 16 },
    { x: -150, z: 130, rx: 20, rz: 28 },
    { x: 96, z: -190, rx: 18, rz: 24 },
    { x: -120, z: -150, rx: 22, rz: 14 },
    { x: 240, z: -70, rx: 16, rz: 20 },
    { x: -240, z: 60, rx: 18, rz: 14 },
  ],
  bunkers: [],
  chunkSize: 40,
  lodSteps: [2, 4, 8],
  treeSeed: 99173,
  maxTrees: 1400,
};
