/** The open world as RMSL meshes: terrain chunks, pond discs, trees. */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type Camera,
  type Scene,
} from "@random-mesh/rmsl/scene";
import type { BakedLevel, ChunkMeshData, TreeSpec } from "@ar-archery/course";
import { TerrainMaterial } from "../render/terrain-material";
import { WaterMaterial } from "../render/water-material";
import { boxInFrustum, frustumPlanes, type FrustumPlane } from "./frustum";

export interface CourseView {
  readonly group: Group;
  readonly water: WaterMaterial;
  updateLod(camera: Camera): void;
  update(time: number): void;
  dispose(): void;
}

interface ChunkEntry {
  readonly centerX: number;
  readonly centerZ: number;
  readonly min: [number, number, number];
  readonly max: [number, number, number];
  readonly meshes: readonly Mesh[];
}

const expandBounds = (
  data: ChunkMeshData,
  min: [number, number, number],
  max: [number, number, number],
): void => {
  const positions = data.positions;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
};

const Y_AXIS = new Vector3(0, 1, 0);

const geometryFor = (data: ChunkMeshData): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(data.positions, 3, false, "vertex"),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(data.normals, 3, false, "vertex"),
  );
  geometry.setAttribute(
    "colour",
    new BufferAttribute(data.colors, 4, true, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  return geometry;
};

const treeMatrices = (trees: readonly TreeSpec[]): Matrix4[] => {
  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const quaternion = new Quaternion();

  return trees.map((tree) => {
    quaternion.setFromAxisAngle(Y_AXIS, tree.rotation);
    position.set(tree.x, tree.y, tree.z);
    scale.set(tree.scale, tree.scale, tree.scale);
    return matrix.compose(position, quaternion, scale).clone();
  });
};

const addTrees = (
  group: Group,
  trees: readonly TreeSpec[],
): {
  readonly geometry: BufferGeometry[];
  readonly materials: MeshLambertMaterial[];
} => {
  const geometry: BufferGeometry[] = [];
  const materials: MeshLambertMaterial[] = [];
  if (trees.length === 0) return { geometry, materials };

  const trunk = new CylinderGeometry(0.15, 0.24, 1.8, 5);
  const trunkMaterial = new MeshLambertMaterial({ color: 0x5c4029 });
  const canopy = new ConeGeometry(1.35, 3.1, 7);
  const canopyMaterial = new MeshLambertMaterial({ color: 0x4b7b3c });
  const crowns = new InstancedMesh(canopy, canopyMaterial, trees.length);
  const trunks = new InstancedMesh(trunk, trunkMaterial, trees.length);
  const matrices = treeMatrices(trees);
  const offset = new Matrix4();
  const colours = [0x3f6b34, 0x527f3c, 0x628c45];

  trees.forEach((tree, index) => {
    const base = matrices[index]!;
    trunks.setMatrixAt(index, base);

    offset.makeTranslation(0, 2.35, 0);
    crowns.setMatrixAt(index, base.clone().multiply(offset));

    const colour = colours[tree.variant % colours.length]!;
    crowns.setColorAt(index, new Color().setHex(colour));
  });

  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor !== null) crowns.instanceColor.needsUpdate = true;
  group.add(trunks, crowns);
  geometry.push(trunk, canopy);
  materials.push(trunkMaterial, canopyMaterial);
  return { geometry, materials };
};

/** A unit pond mesh: flat water to the shoreline, then a lip that dives. */
const POND_SEGMENTS = 48;
const pondGeometry = (): BufferGeometry => {
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 1, 0];
  const indices: number[] = [];
  const rings = [
    { radius: 0.99, y: 0 },
    { radius: 1.2, y: -2.6 },
  ];

  for (const ring of rings) {
    for (let i = 0; i < POND_SEGMENTS; i++) {
      const angle = (i / POND_SEGMENTS) * Math.PI * 2;
      positions.push(
        Math.cos(angle) * ring.radius,
        ring.y,
        Math.sin(angle) * ring.radius,
      );
      normals.push(0, 1, 0);
    }
  }

  for (let i = 0; i < POND_SEGMENTS; i++) {
    const next = (i + 1) % POND_SEGMENTS;
    const a = 1 + i;
    const an = 1 + next;
    const b = 1 + POND_SEGMENTS + i;
    const bn = 1 + POND_SEGMENTS + next;
    indices.push(0, a, an);
    indices.push(a, b, an, an, b, bn);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3, false, "vertex"),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(normals), 3, false, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
};

export const createCourseView = (
  scene: Scene,
  level: BakedLevel,
): CourseView => {
  const group = new Group();
  scene.add(group);

  const terrain = new TerrainMaterial();
  const water = new WaterMaterial();
  const disposables: BufferGeometry[] = [];

  const chunkMap = new Map<
    string,
    {
      x: number;
      z: number;
      min: [number, number, number];
      max: [number, number, number];
      meshes: Mesh[];
    }
  >();
  for (const data of level.chunkMeshes) {
    const key = `${data.chunkX},${data.chunkZ}`;
    let entry = chunkMap.get(key);
    if (entry === undefined) {
      entry = {
        x: data.chunkX,
        z: data.chunkZ,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        meshes: [],
      };
      chunkMap.set(key, entry);
    }
    expandBounds(data, entry.min, entry.max);
    const geometry = geometryFor(data);
    disposables.push(geometry);
    const mesh = new Mesh(geometry, terrain);
    mesh.name = `chunk-${data.chunkX}-${data.chunkZ}-lod${data.lod}`;
    group.add(mesh);
    entry.meshes.push(mesh);
  }

  const chunkSize = level.course.spec.chunkSize;
  const chunks: ChunkEntry[] = [...chunkMap.values()].map((entry) => ({
    centerX: level.course.xMin + (entry.x + 0.5) * chunkSize,
    centerZ: level.course.zMin + (entry.z + 0.5) * chunkSize,
    min: entry.min,
    max: entry.max,
    meshes: entry.meshes,
  }));

  const pondMeshGeometry = pondGeometry();
  disposables.push(pondMeshGeometry);
  for (const pond of level.course.ponds) {
    const mesh = new Mesh(pondMeshGeometry, water);
    mesh.position.set(pond.x, pond.waterY, pond.z);
    mesh.scale.set(pond.rx, 1, pond.rz);
    mesh.name = "pond";
    group.add(mesh);
  }

  const trees = addTrees(group, level.course.trees);
  disposables.push(...trees.geometry);

  const viewProjection = new Matrix4();
  const planes: FrustumPlane[] = frustumPlanes(new Matrix4());

  const updateLod = (camera: Camera): void => {
    camera.updateMatrixWorld(true);
    viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    frustumPlanes(viewProjection, planes);

    const focus = camera.position;
    for (const chunk of chunks) {
      const dx = focus.x - chunk.centerX;
      const dz = focus.z - chunk.centerZ;
      const distance2 = dx * dx + dz * dz;
      const wanted = distance2 < 135 * 135 ? 0 : distance2 < 280 * 280 ? 1 : 2;
      const inView = boxInFrustum(chunk.min, chunk.max, planes);
      for (let lod = 0; lod < chunk.meshes.length; lod++) {
        chunk.meshes[lod]!.visible = inView && lod === wanted;
      }
    }
  };

  return {
    group,
    water,
    updateLod,
    update(time) {
      water.time = time;
    },
    dispose() {
      for (const geometry of disposables) geometry.dispose();
      void trees.materials;
      scene.remove(group);
    },
  };
};
