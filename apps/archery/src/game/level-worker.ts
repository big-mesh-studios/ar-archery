/**
 * Bakes the whole open world off the main thread: height field, surfaces,
 * trees, a flat shooting pad at the origin, then every chunk at every LOD. A
 * finite level means nothing has to stream later — the loading bar is the
 * entire world being built once.
 */

import {
  DEFAULT_WORLD,
  Surface,
  bakeCourse,
  buildChunkMesh,
  chunkCount,
  flattenPad,
  heightAt,
  type BakedCourse,
  type ChunkMeshData,
} from "@ar-archery/course";
import type { LevelRequest, LevelResponse } from "./level-protocol";
import {
  ARENA,
  CASTLE,
  LANE,
  LANE_CLEAR_POINTS,
  VIEW_CORRIDOR_POINTS,
} from "./venue-layout";

/** Keep in sync with world.ts. */
const PLAYER_X = 0;
const PLAYER_Z = 0;
const PAD_RADIUS = 14;

/**
 * Carve the tournament ground: a big flat arena for the horseshoe stands, a
 * mown lane up which the target retreats, and a clearing for the castle. All
 * three clear trees, so the venue is never tangled in the original woodland.
 */
const carveVenue = (baked: BakedCourse): BakedCourse => {
  const arenaGround = heightAt(baked, ARENA.centerX, ARENA.centerZ);
  let course = flattenPad(
    baked,
    ARENA.centerX,
    ARENA.centerZ,
    ARENA.groundRadius,
    ARENA.groundBlend,
    Surface.Tee,
    arenaGround,
  );

  for (const point of LANE_CLEAR_POINTS) {
    course = flattenPad(
      course,
      point.x,
      point.z,
      LANE.halfWidth + 2,
      LANE.blend,
      Surface.Fairway,
      arenaGround,
    );
  }

  // A cleared, gently rolling sight line out to the castle.
  for (const point of VIEW_CORRIDOR_POINTS) {
    course = flattenPad(course, point.x, point.z, 20, 16, Surface.Rough);
  }

  // The shooting pad is already inside the arena, but pin it exactly flat.
  course = flattenPad(
    course,
    PLAYER_X,
    PLAYER_Z,
    PAD_RADIUS,
    12,
    Surface.Tee,
    arenaGround,
  );

  // The castle gets a gentle local clearing (and its own natural ground level).
  course = flattenPad(
    course,
    CASTLE.x,
    CASTLE.z,
    CASTLE.clearRadius,
    CASTLE.clearBlend,
    Surface.Rough,
  );

  return course;
};

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LevelRequest>) => void) | null;
  postMessage(message: LevelResponse, transfer?: Transferable[]): void;
};

const post = (message: LevelResponse, transfer?: Transferable[]): void => {
  if (transfer === undefined) scope.postMessage(message);
  else scope.postMessage(message, transfer);
};

scope.onmessage = (event: MessageEvent<LevelRequest>): void => {
  if (event.data.type !== "bake") return;

  try {
    const baked = bakeCourse(DEFAULT_WORLD, (progress) => {
      post({ type: "progress", ...progress });
    });

    post({
      type: "progress",
      phase: "Raising the tournament ground",
      done: 0,
      total: 1,
    });
    const course = carveVenue(baked);
    post({
      type: "progress",
      phase: "Raising the tournament ground",
      done: 1,
      total: 1,
    });

    const counts = chunkCount(course);
    const chunkMeshes: ChunkMeshData[] = [];
    const total = counts.x * counts.z * course.spec.lodSteps.length;
    let done = 0;

    for (let chunkZ = 0; chunkZ < counts.z; chunkZ++) {
      for (let chunkX = 0; chunkX < counts.x; chunkX++) {
        for (let lod = 0; lod < course.spec.lodSteps.length; lod++) {
          const mesh = buildChunkMesh(course, chunkX, chunkZ, lod);
          chunkMeshes.push(mesh);
          done += 1;
        }
      }
      post({ type: "progress", phase: "Meshing chunks", done, total });
    }

    const level = {
      course,
      chunkMeshes,
      chunkCountX: counts.x,
      chunkCountZ: counts.z,
    };

    const transfer: Transferable[] = [
      course.heights.buffer as ArrayBuffer,
      course.surfaces.buffer as ArrayBuffer,
    ];
    for (const mesh of chunkMeshes) {
      transfer.push(
        mesh.positions.buffer as ArrayBuffer,
        mesh.normals.buffer as ArrayBuffer,
        mesh.colors.buffer as ArrayBuffer,
        mesh.indices.buffer as ArrayBuffer,
      );
    }

    post({ type: "done", level }, transfer);
  } catch (error) {
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
