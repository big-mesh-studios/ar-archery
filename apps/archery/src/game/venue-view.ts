/**
 * The medieval tournament ground: a horseshoe of stepped stone stands packed
 * with eight instanced crowd archetypes, a covered royal box, pennants, and a
 * few period props (hay and pitchfork, a guillotine, a weapon rack, barrels).
 * Beyond the lane sits a castle on a rock island, ringed by a moat and joined
 * to the bank by a drawbridge.
 *
 * Everything is low-poly primitives and custom ring geometry so the whole
 * venue costs a handful of draw calls and a modest triangle budget.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Side,
  SphereGeometry,
  Vector3,
  type Material,
  type Scene,
} from "@random-mesh/rmsl/scene";
import { heightAt, type BakedCourse } from "@ar-archery/course";
import { ARENA, CASTLE, ROYAL_BOX, STADIUM_TOP } from "./venue-layout";
import type { WaterMaterial } from "../render/water-material";

export interface VenueView {
  readonly group: Group;
  update(time: number): void;
  dispose(): void;
}

/** Small deterministic PRNG so the crowd is identical every load. */
const makeRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
};

interface QuadSink {
  readonly positions: number[];
  readonly normals: number[];
  readonly indices: number[];
}

const addQuad = (
  sink: QuadSink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  n: readonly [number, number, number],
): void => {
  const base = sink.positions.length / 3;
  for (const p of [a, b, c, d]) sink.positions.push(p[0], p[1], p[2]);
  for (let i = 0; i < 4; i++) sink.normals.push(n[0], n[1], n[2]);
  sink.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
};

const sinkGeometry = (sink: QuadSink): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(sink.positions), 3, false, "vertex"),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(sink.normals), 3, false, "vertex"),
  );
  geometry.setIndex(new BufferAttribute(new Uint32Array(sink.indices), 1));
  return geometry;
};

const newSink = (): QuadSink => ({ positions: [], normals: [], indices: [] });

const addRingTop = (
  sink: QuadSink,
  inner: number,
  outer: number,
  y: number,
  a0: number,
  a1: number,
  segments: number,
): void => {
  for (let i = 0; i < segments; i++) {
    const t0 = a0 + ((a1 - a0) * i) / segments;
    const t1 = a0 + ((a1 - a0) * (i + 1)) / segments;
    addQuad(
      sink,
      [Math.sin(t0) * inner, y, Math.cos(t0) * inner],
      [Math.sin(t0) * outer, y, Math.cos(t0) * outer],
      [Math.sin(t1) * outer, y, Math.cos(t1) * outer],
      [Math.sin(t1) * inner, y, Math.cos(t1) * inner],
      [0, 1, 0],
    );
  }
};

const addRingWall = (
  sink: QuadSink,
  radius: number,
  y0: number,
  y1: number,
  a0: number,
  a1: number,
  segments: number,
  inward: boolean,
): void => {
  for (let i = 0; i < segments; i++) {
    const t0 = a0 + ((a1 - a0) * i) / segments;
    const t1 = a0 + ((a1 - a0) * (i + 1)) / segments;
    const mid = (t0 + t1) / 2;
    const sign = inward ? -1 : 1;
    addQuad(
      sink,
      [Math.sin(t0) * radius, y0, Math.cos(t0) * radius],
      [Math.sin(t1) * radius, y0, Math.cos(t1) * radius],
      [Math.sin(t1) * radius, y1, Math.cos(t1) * radius],
      [Math.sin(t0) * radius, y1, Math.cos(t0) * radius],
      [Math.sin(mid) * sign, 0, Math.cos(mid) * sign],
    );
  }
};

const addEndCap = (
  sink: QuadSink,
  angle: number,
  inner: number,
  outer: number,
  height: number,
  facingSign: number,
): void => {
  const sx = Math.sin(angle);
  const sz = Math.cos(angle);
  addQuad(
    sink,
    [sx * inner, 0, sz * inner],
    [sx * outer, 0, sz * outer],
    [sx * outer, height, sz * outer],
    [sx * inner, height, sz * inner],
    [Math.cos(angle) * facingSign, 0, -Math.sin(angle) * facingSign],
  );
};

/** A flat ring of ground/water in the XZ plane. */
const ringDiscGeometry = (
  inner: number,
  outer: number,
  segments: number,
): BufferGeometry => {
  const sink = newSink();
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    addQuad(
      sink,
      [Math.sin(a0) * inner, 0, Math.cos(a0) * inner],
      [Math.sin(a1) * inner, 0, Math.cos(a1) * inner],
      [Math.sin(a1) * outer, 0, Math.cos(a1) * outer],
      [Math.sin(a0) * outer, 0, Math.cos(a0) * outer],
      [0, 1, 0],
    );
  }
  return sinkGeometry(sink);
};

/** Moves a primitive so its local origin sits at its base. */
const translateGeometry = (
  geometry: BufferGeometry,
  x: number,
  y: number,
  z: number,
): BufferGeometry => {
  const position = geometry.getAttribute("position");
  if (position !== undefined) {
    const array = position.array as Float32Array;
    for (let i = 0; i < position.count; i++) {
      array[i * 3] = array[i * 3]! + x;
      array[i * 3 + 1] = array[i * 3 + 1]! + y;
      array[i * 3 + 2] = array[i * 3 + 2]! + z;
    }
    position.needsUpdate = true;
  }
  return geometry;
};

interface CrowdSeat {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly scale: number;
  readonly rotation: number;
  readonly brightness: number;
}

interface CrowdArchetype {
  readonly colour: number;
  readonly skin: number;
  readonly body: () => BufferGeometry;
  readonly bodyHeight: number;
  readonly hat: "none" | "cone" | "cap" | "tall";
  readonly height: number;
  readonly girth: number;
  readonly count: number;
}

const CROWD: readonly CrowdArchetype[] = [
  {
    colour: 0x3f7d55,
    skin: 0xd9a77b,
    body: () => new CylinderGeometry(0.16, 0.23, 0.82, 6),
    bodyHeight: 0.82,
    hat: "none",
    height: 0.94,
    girth: 1,
    count: 0,
  },
  {
    colour: 0xa53a34,
    skin: 0xd8a47a,
    body: () => new CylinderGeometry(0.15, 0.24, 0.84, 6),
    bodyHeight: 0.84,
    hat: "cone",
    height: 0.93,
    girth: 1,
    count: 0,
  },
  {
    colour: 0x3c5c8f,
    skin: 0xc78f65,
    body: () => new ConeGeometry(0.24, 0.9, 7),
    bodyHeight: 0.9,
    hat: "none",
    height: 0.9,
    girth: 1.02,
    count: 0,
  },
  {
    colour: 0xb08b35,
    skin: 0xe0b088,
    body: () => new CylinderGeometry(0.18, 0.25, 0.86, 6),
    bodyHeight: 0.86,
    hat: "cap",
    height: 0.98,
    girth: 1.06,
    count: 0,
  },
  {
    colour: 0x68458f,
    skin: 0xc98f6b,
    body: () => new CylinderGeometry(0.14, 0.21, 0.74, 6),
    bodyHeight: 0.74,
    hat: "tall",
    height: 0.9,
    girth: 0.92,
    count: 0,
  },
  {
    colour: 0x59606b,
    skin: 0xb87c58,
    body: () => new BoxGeometry(0.34, 0.88, 0.26),
    bodyHeight: 0.88,
    hat: "cap",
    height: 1.04,
    girth: 1.18,
    count: 0,
  },
  {
    colour: 0x2f7a78,
    skin: 0xd39b72,
    body: () => new CylinderGeometry(0.15, 0.22, 0.8, 6),
    bodyHeight: 0.8,
    hat: "none",
    height: 0.92,
    girth: 1,
    count: 0,
  },
  {
    colour: 0x8a6a3d,
    skin: 0xe2b58d,
    body: () => new CylinderGeometry(0.11, 0.16, 0.58, 6),
    bodyHeight: 0.58,
    hat: "none",
    height: 0.68,
    girth: 0.76,
    count: 0,
  },
] as const;

const skinMaterials = CROWD.map(
  (type) => new MeshLambertMaterial({ color: type.skin }),
);
const hatMaterial = new MeshLambertMaterial({ color: 0x2c2a2f });

const addBox = (
  parent: Group,
  width: number,
  height: number,
  depth: number,
  material: Material,
  x: number,
  y: number,
  z: number,
  rotationY = 0,
): Mesh => {
  const mesh = new Mesh(track(new BoxGeometry(width, height, depth)), material);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotationY;
  parent.add(mesh);
  return mesh;
};

const waste: BufferGeometry[] = [];
const materials: Material[] = [];

const track = <T extends BufferGeometry>(geometry: T): T => {
  waste.push(geometry);
  return geometry;
};

const makeMaterial = (
  parameters: ConstructorParameters<typeof MeshLambertMaterial>[0],
): MeshLambertMaterial => {
  const material = new MeshLambertMaterial(parameters);
  materials.push(material);
  return material;
};

const addCrowd = (group: Group, random: () => number): void => {
  const seats: CrowdSeat[][] = CROWD.map(() => []);
  const halfOpen = ARENA.openingAngle / 2;
  const ranges = [
    { a0: Math.PI + halfOpen, a1: Math.PI * 2 },
    { a0: 0, a1: Math.PI - halfOpen },
  ];

  for (let tier = 0; tier < ARENA.tiers; tier++) {
    const r0 = ARENA.innerRadius + tier * ARENA.tierDepth;
    const y = (tier + 1) * ARENA.tierRise;
    for (const row of [0.3, 0.72]) {
      const radius = r0 + ARENA.tierDepth * row;
      for (const range of ranges) {
        const span = range.a1 - range.a0;
        const count = Math.max(1, Math.floor((span * radius) / 1.45));
        for (let i = 0; i < count; i++) {
          const angle =
            range.a0 + ((i + 0.5) / count) * span + (random() - 0.5) * 0.02;
          // Leave a gap where the royal box is perched.
          const rawDelta =
            ((angle - ROYAL_BOX.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          if (Math.abs(rawDelta) < 0.24 && radius > ROYAL_BOX.radius - 5) {
            continue;
          }
          const type = Math.floor(random() * CROWD.length);
          // The crowd group is added to the stadium group, which already sits
          // at the arena centre, so seat positions are local to the arena.
          seats[type]!.push({
            x: Math.sin(angle) * radius,
            z: Math.cos(angle) * radius,
            y,
            scale: 0.86 + random() * 0.24,
            rotation: random() * Math.PI * 2,
            brightness: 0.84 + random() * 0.26,
          });
        }
      }
    }
  }

  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  const matrix = new Matrix4();
  const yAxis = new Vector3(0, 1, 0);
  const colour = new Color();

  seats.forEach((list, typeIndex) => {
    if (list.length === 0) return;
    const type = CROWD[typeIndex]!;
    const bodyMaterial = makeMaterial({ color: type.colour });
    const bodyGeometry = track(type.body());
    translateGeometry(bodyGeometry, 0, type.bodyHeight / 2, 0);
    const bodyMesh = new InstancedMesh(bodyGeometry, bodyMaterial, list.length);
    bodyMesh.name = `crowd-body-${typeIndex}`;

    const headGeometry = track(new SphereGeometry(0.115, 5, 4));
    translateGeometry(headGeometry, 0, type.bodyHeight + 0.13, 0);
    const headMesh = new InstancedMesh(
      headGeometry,
      skinMaterials[typeIndex]!,
      list.length,
    );
    headMesh.name = `crowd-head-${typeIndex}`;

    let hatMesh: InstancedMesh | undefined;
    if (type.hat !== "none") {
      const hatGeometry = track(
        type.hat === "cone"
          ? new ConeGeometry(0.16, 0.2, 7)
          : type.hat === "tall"
            ? new ConeGeometry(0.13, 0.42, 6)
            : new CylinderGeometry(0.14, 0.16, 0.1, 6),
      );
      const top = type.bodyHeight + (type.hat === "tall" ? 0.42 : 0.27);
      translateGeometry(hatGeometry, 0, top, 0);
      hatMesh = new InstancedMesh(hatGeometry, hatMaterial, list.length);
      hatMesh.name = `crowd-hat-${typeIndex}`;
    }

    list.forEach((seat, index) => {
      position.set(seat.x, seat.y, seat.z);
      quaternion.setFromAxisAngle(yAxis, seat.rotation);
      const s = seat.scale;
      scale.set(s, s, s);
      matrix.compose(position, quaternion, scale);
      bodyMesh.setMatrixAt(index, matrix);
      headMesh.setMatrixAt(index, matrix);
      hatMesh?.setMatrixAt(index, matrix);
      // The material already carries the archetype's colour, so the instance
      // colour only adds a little brightness variation along the rows.
      colour.setHex(0xffffff).multiplyScalar(seat.brightness);
      bodyMesh.setColorAt(index, colour);
    });

    bodyMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    if (bodyMesh.instanceColor !== null)
      bodyMesh.instanceColor.needsUpdate = true;
    if (hatMesh !== undefined) hatMesh.instanceMatrix.needsUpdate = true;

    group.add(bodyMesh, headMesh);
    if (hatMesh !== undefined) group.add(hatMesh);
  });
};

/** A raised covered box for the king and queen, looking down the range. */
const addRoyalBox = (
  group: Group,
  groundY: number,
): { readonly flags: Mesh[] } => {
  const red = makeMaterial({ color: 0x7c1f2a });
  const redDark = makeMaterial({ color: 0x57151d });
  const wood = makeMaterial({ color: 0x5a3a20 });
  const gold = makeMaterial({ color: 0xd9b13b });
  const skin = makeMaterial({ color: 0xd9a77b });
  const blue = makeMaterial({ color: 0x2f4f7a });

  const box = new Group();
  box.name = "royal-box";
  const radius = ROYAL_BOX.radius;
  box.position.set(
    ARENA.centerX + Math.sin(ROYAL_BOX.angle) * radius,
    groundY + STADIUM_TOP,
    ARENA.centerZ + Math.cos(ROYAL_BOX.angle) * radius,
  );
  box.rotation.y = ROYAL_BOX.angle;
  group.add(box);

  addBox(box, 9.4, 0.45, 5.4, wood, 0, -0.22, 0);
  addBox(box, 9.4, 0.18, 0.28, gold, 0, 0.03, -2.65);
  for (const x of [-4.2, 4.2]) {
    for (const z of [-2.2, 2.2]) {
      addBox(box, 0.24, 4.2, 0.24, wood, x, 2.1, z);
    }
  }
  // The front of the box overhangs the tier below; carry it on a short post.
  addBox(box, 0.28, 1.4, 0.28, wood, -4.2, -0.7, -2.2);
  // Its forward edge also stands past the end of the stand, so tie it back to
  // the top tier with a timber rim and a knee brace.
  addBox(box, 0.3, 0.3, 5.8, wood, 4.2, -0.62, 0);
  const knee = addBox(box, 3.35, 0.22, 0.22, wood, 2.8, -0.9, -2.2);
  knee.rotation.z = 0.303;
  // Shallow pitched canopy, built from two angled slabs.
  const canopyLeft = addBox(box, 5.2, 0.26, 6, red, -2.4, 4.55, 0);
  canopyLeft.rotation.z = -0.16;
  const canopyRight = addBox(box, 5.2, 0.26, 6, red, 2.4, 4.55, 0);
  canopyRight.rotation.z = 0.16;
  addBox(box, 10.2, 0.18, 0.35, gold, 0, 4.3, -2.85);
  addBox(box, 9.8, 0.5, 0.18, redDark, 0, 3.9, -2.55);
  addBox(box, 9.2, 2.6, 0.2, redDark, 0, 1.6, 2.5);

  // Thrones and the royal pair, looking down the lane (−z).
  for (const [x, colour] of [
    [-1.25, red],
    [1.25, blue],
  ] as const) {
    addBox(box, 1.25, 0.55, 1.1, wood, x, 0.28, 0.55);
    addBox(box, 1.25, 1.6, 0.18, wood, x, 1.1, 1.12);
    const body = new Mesh(
      track(new CylinderGeometry(0.23, 0.3, 0.85, 7)),
      colour,
    );
    body.position.set(x, 0.95, 0.58);
    box.add(body);
    const head = new Mesh(track(new SphereGeometry(0.15, 7, 6)), skin);
    head.position.set(x, 1.55, 0.58);
    box.add(head);
    const crownMesh = new Mesh(track(new ConeGeometry(0.13, 0.2, 6)), gold);
    crownMesh.position.set(x, 1.73, 0.58);
    box.add(crownMesh);
  }

  // Two guards with spears at the front corners.
  for (const x of [-3.7, 3.7]) {
    const body = new Mesh(
      track(new CylinderGeometry(0.19, 0.25, 0.86, 6)),
      wood,
    );
    body.position.set(x, 0.6, -1.45);
    box.add(body);
    const head = new Mesh(track(new SphereGeometry(0.13, 6, 5)), skin);
    head.position.set(x, 1.18, -1.45);
    box.add(head);
    const helm = new Mesh(track(new ConeGeometry(0.16, 0.2, 6)), gold);
    helm.position.set(x, 1.34, -1.45);
    box.add(helm);
    const spear = new Mesh(
      track(new CylinderGeometry(0.025, 0.025, 3.4, 5)),
      wood,
    );
    spear.position.set(x + 0.28, 1.7, -1.45);
    box.add(spear);
    const tip = new Mesh(track(new ConeGeometry(0.07, 0.28, 5)), gold);
    tip.position.set(x + 0.28, 3.5, -1.45);
    box.add(tip);
  }

  // Royal standard above the canopy.
  const pole = new Mesh(
    track(new CylinderGeometry(0.045, 0.045, 4.4, 5)),
    wood,
  );
  pole.position.set(0, 6.4, 2.5);
  box.add(pole);
  const flag = new Mesh(
    track(new PlaneGeometry(2.3, 1.3)),
    makeMaterial({ color: 0x9b2c35, side: Side.DoubleSide }),
  );
  flag.position.set(1.15, 7.7, 2.5);
  box.add(flag);

  return { flags: [flag] };
};

const addCastle = (
  group: Group,
  course: BakedCourse,
  water: WaterMaterial,
): { readonly flags: Mesh[] } => {
  const groundY = heightAt(course, CASTLE.x, CASTLE.z);
  const root = new Group();
  root.name = "castle";
  root.position.set(CASTLE.x, groundY, CASTLE.z);
  group.add(root);

  const stone = makeMaterial({ color: 0x8b8579 });
  const stoneDark = makeMaterial({ color: 0x6c675d });
  const stoneLight = makeMaterial({ color: 0xa39c8c });
  const roof = makeMaterial({ color: 0x6d2f2b });
  const wood = makeMaterial({ color: 0x5f4126 });
  const grass = makeMaterial({ color: 0x4c7540 });
  const dark = new MeshBasicMaterial({ color: 0x191a1d });
  materials.push(dark);
  const gold = makeMaterial({ color: 0xd9b13b });

  // Moat and rock island.
  const moat = new Mesh(
    track(ringDiscGeometry(CASTLE.moatInner, CASTLE.moatOuter, 56)),
    water,
  );
  moat.position.y = 0.35;
  root.add(moat);

  const rock = new Mesh(
    track(
      new CylinderGeometry(
        CASTLE.islandRadius,
        CASTLE.islandRadius + 4,
        CASTLE.rockHeight,
        16,
      ),
    ),
    stoneDark,
  );
  rock.position.y = CASTLE.rockHeight / 2;
  root.add(rock);
  const turf = new Mesh(
    track(
      new CylinderGeometry(
        CASTLE.islandRadius - 0.2,
        CASTLE.islandRadius,
        0.8,
        16,
      ),
    ),
    grass,
  );
  turf.position.y = CASTLE.rockHeight + 0.15;
  root.add(turf);

  const castle = new Group();
  castle.position.y = CASTLE.rockHeight + 0.4;
  root.add(castle);

  const half = 22;
  const wallHeight = 8;
  const wallThickness = 1.8;

  // Curtain walls: two side walls and a solid back wall.
  addBox(
    castle,
    half * 2,
    wallHeight,
    wallThickness,
    stone,
    0,
    wallHeight / 2,
    -half,
  );
  addBox(
    castle,
    wallThickness,
    wallHeight,
    half * 2,
    stone,
    -half,
    wallHeight / 2,
    0,
  );
  addBox(
    castle,
    wallThickness,
    wallHeight,
    half * 2,
    stone,
    half,
    wallHeight / 2,
    0,
  );

  // Front wall is split around the gate.
  addBox(
    castle,
    half - 7,
    wallHeight,
    wallThickness,
    stone,
    -(half + 7) / 2,
    wallHeight / 2,
    half,
  );
  addBox(
    castle,
    half - 7,
    wallHeight,
    wallThickness,
    stone,
    (half + 7) / 2,
    wallHeight / 2,
    half,
  );

  // Corner towers and gate towers.
  const towerPositions: readonly (readonly [number, number, number])[] = [
    [-half, -half, 16],
    [half, -half, 16],
    [-half, half, 16],
    [half, half, 16],
    [-7, half, 17],
    [7, half, 17],
  ];
  for (const [x, z, height] of towerPositions) {
    const tower = new Mesh(
      track(new CylinderGeometry(4.4, 4.9, height, 10)),
      stone,
    );
    tower.position.set(x, height / 2, z);
    castle.add(tower);
    const cap = new Mesh(track(new ConeGeometry(5.4, 4.2, 10)), roof);
    cap.position.set(x, height + 2.1, z);
    castle.add(cap);
  }

  // The keep.
  addBox(castle, 14, 20, 14, stoneLight, 0, 10, -7);
  const keepRoof = new Mesh(track(new ConeGeometry(10.2, 5.6, 4)), roof);
  keepRoof.position.set(0, 22.8, -7);
  keepRoof.rotation.y = Math.PI / 4;
  castle.add(keepRoof);
  for (const x of [-5.5, 5.5]) {
    for (const z of [-12.5, -1.5]) {
      const turret = new Mesh(
        track(new CylinderGeometry(2.1, 2.4, 9, 8)),
        stone,
      );
      turret.position.set(x, 22.6, z);
      castle.add(turret);
      const cap = new Mesh(track(new ConeGeometry(2.7, 3.2, 8)), roof);
      cap.position.set(x, 28.7, z);
      castle.add(cap);
    }
  }

  // Gate: a dark opening, timber gate and a lowered drawbridge.
  addBox(castle, 8, 7.2, 1.2, stoneDark, 0, 3.6, half + 0.2);
  addBox(castle, 5.8, 5.6, 0.6, dark, 0, 2.8, half + 0.9);
  addBox(castle, 6.6, 0.5, 0.8, gold, 0, 6.6, half + 0.9);

  // A timber approach crosses the island turf at the gate's level; the lowered
  // drawbridge then descends from the island edge to the far bank, clearing the
  // moat instead of hanging in the air above it.
  const approachNearZ = half + 0.5;
  const approachFarZ = CASTLE.islandRadius + 0.5;
  const approachY = 0.02;
  const approach = addBox(
    castle,
    7.2,
    0.3,
    approachFarZ - approachNearZ,
    wood,
    0,
    approachY,
    (approachNearZ + approachFarZ) / 2,
  );
  approach.name = "drawbridge-approach";
  for (const x of [-3.5, 3.5]) {
    addBox(
      castle,
      0.22,
      0.5,
      approachFarZ - approachNearZ,
      wood,
      x,
      approachY + 0.4,
      (approachNearZ + approachFarZ) / 2,
    );
  }

  const bridgeNearZ = approachFarZ;
  const bridgeFarZ = CASTLE.moatOuter + 2.5;
  const bridgeNearY = -0.05;
  const bridgeFarY = -CASTLE.rockHeight + 0.55;
  const bridgeRun = bridgeFarZ - bridgeNearZ;
  const bridgeDrop = bridgeNearY - bridgeFarY;
  const bridgeLength = Math.hypot(bridgeRun, bridgeDrop);
  const bridgeAngle = Math.atan2(bridgeDrop, bridgeRun);
  const bridgeMidY = (bridgeNearY + bridgeFarY) / 2;
  const bridgeMidZ = (bridgeNearZ + bridgeFarZ) / 2;

  const bridge = addBox(
    castle,
    7.2,
    0.45,
    bridgeLength,
    wood,
    0,
    bridgeMidY,
    bridgeMidZ,
  );
  bridge.name = "drawbridge";
  bridge.rotation.x = bridgeAngle;
  for (const x of [-3.5, 3.5]) {
    const rail = addBox(
      castle,
      0.22,
      0.55,
      bridgeLength,
      wood,
      x,
      bridgeMidY + 0.5,
      bridgeMidZ,
    );
    rail.rotation.x = bridgeAngle;
  }

  // Two chains hang from the gatehouse down to the bridge sides.
  const chainTop: [number, number, number] = [0, 6.9, half + 1.2];
  const chainBottomZ = bridgeNearZ + bridgeRun * 0.55;
  const chainBottomY =
    bridgeNearY -
    (bridgeDrop * (chainBottomZ - bridgeNearZ)) / bridgeRun +
    0.15;
  for (const side of [-1, 1]) {
    const from: [number, number, number] = [
      side * 3.7,
      chainTop[1],
      chainTop[2],
    ];
    const to: [number, number, number] = [
      side * 3.55,
      chainBottomY,
      chainBottomZ,
    ];
    const dy = to[1] - from[1];
    const dz = to[2] - from[2];
    const chain = new Mesh(
      track(new CylinderGeometry(0.07, 0.07, Math.hypot(dy, dz), 5)),
      stoneDark,
    );
    chain.position.set(
      (from[0] + to[0]) / 2,
      (from[1] + to[1]) / 2,
      (from[2] + to[2]) / 2,
    );
    chain.rotation.x = Math.atan2(dz, dy);
    castle.add(chain);
  }

  // Crenellations around the walls.
  const merlonGeometry = track(new BoxGeometry(1.25, 1.35, 1.7));
  const merlons: { x: number; z: number; rot: number }[] = [];
  for (let x = -half + 2; x <= half - 2; x += 3.1) {
    merlons.push({ x, z: -half, rot: 0 });
  }
  for (let z = -half + 2; z <= half - 2; z += 3.1) {
    merlons.push({ x: -half, z, rot: Math.PI / 2 });
    merlons.push({ x: half, z, rot: Math.PI / 2 });
  }
  for (let x = -half + 2; x <= -8; x += 3.1) {
    merlons.push({ x, z: half, rot: 0 });
  }
  for (let x = 8; x <= half - 2; x += 3.1) {
    merlons.push({ x, z: half, rot: 0 });
  }
  const merlonMesh = new InstancedMesh(
    merlonGeometry,
    stoneLight,
    merlons.length,
  );
  const matrix = new Matrix4();
  merlons.forEach((m, index) => {
    matrix.makeRotationY(m.rot);
    matrix.setPosition(new Vector3(m.x, wallHeight + 0.55, m.z));
    merlonMesh.setMatrixAt(index, matrix);
  });
  merlonMesh.instanceMatrix.needsUpdate = true;
  castle.add(merlonMesh);

  // Windows on the keep.
  const windowGeometry = track(new BoxGeometry(0.8, 1.3, 0.25));
  for (const [x, y] of [
    [-3.2, 6],
    [0, 6],
    [3.2, 6],
    [-3.2, 11],
    [3.2, 11],
    [0, 16],
  ] as const) {
    const window = new Mesh(windowGeometry, dark);
    window.position.set(x, y, 0.1);
    castle.add(window);
  }

  // Flags on the gate towers.
  const flags: Mesh[] = [];
  for (const [x, z, colour] of [
    [-7, half, 0x9b2c35],
    [7, half, 0xd9b13b],
  ] as const) {
    const pole = new Mesh(track(new CylinderGeometry(0.12, 0.12, 8, 5)), wood);
    pole.position.set(x, 21, z);
    castle.add(pole);
    const flag = new Mesh(
      track(new PlaneGeometry(3.6, 1.9)),
      makeMaterial({ color: colour, side: Side.DoubleSide }),
    );
    flag.position.set(x + 1.8, 24.2, z);
    castle.add(flag);
    flags.push(flag);
  }

  return { flags };
};

/** Small set dressing that sells the period without costing many triangles. */
const addProps = (
  group: Group,
  groundY: number,
): { readonly flags: Mesh[] } => {
  const flags: Mesh[] = [];
  const wood = makeMaterial({ color: 0x5c3d23 });
  const woodLight = makeMaterial({ color: 0x8a6237 });
  const straw = makeMaterial({ color: 0xc9a45f });
  const iron = makeMaterial({ color: 0x5f636b });
  const steel = makeMaterial({ color: 0xa9adb5 });
  const cloth = makeMaterial({ color: 0x8f2c33, side: Side.DoubleSide });

  // Props live in world coordinates on the flat tournament ground, inside the
  // mouth of the horseshoe and off the shooting line, so they stay in the
  // archer's view instead of hiding at the ends of the stands.
  const propGroup = new Group();
  propGroup.name = "medieval-props";
  propGroup.position.set(0, groundY, 0);
  group.add(propGroup);

  // Hay heap and pitchfork, to the right of the shooting line.
  const hay = new Group();
  hay.position.set(6.6, 0, -9.5);
  propGroup.add(hay);
  for (const [x, y, z, sx, sy, sz] of [
    [0, 0.55, 0, 1.8, 1.0, 1.5],
    [1.1, 0.45, 0.5, 1.2, 0.8, 1.1],
    [-1.1, 0.4, -0.4, 1.1, 0.7, 1.0],
  ] as const) {
    const lump = new Mesh(track(new SphereGeometry(0.9, 7, 5)), straw);
    lump.position.set(x, y, z);
    lump.scale.set(sx, sy, sz);
    hay.add(lump);
  }
  const forkHandle = new Mesh(
    track(new CylinderGeometry(0.035, 0.045, 2.4, 5)),
    woodLight,
  );
  forkHandle.position.set(0.4, 1.3, 0.1);
  forkHandle.rotation.z = -0.32;
  hay.add(forkHandle);
  for (const x of [-0.18, 0, 0.18]) {
    const tine = new Mesh(
      track(new CylinderGeometry(0.018, 0.018, 0.62, 4)),
      iron,
    );
    tine.position.set(1.06 + x, 2.35, 0.1);
    tine.rotation.z = -0.32 + x * 0.16;
    hay.add(tine);
  }

  // Barrels and a crate beside the hay.
  for (const [x, z] of [
    [8.1, -10.6],
    [8.8, -12],
    [7.4, -12.2],
  ] as const) {
    const barrel = new Mesh(
      track(new CylinderGeometry(0.55, 0.55, 1.1, 8)),
      wood,
    );
    barrel.position.set(x, 0.55, z);
    propGroup.add(barrel);
    for (const y of [0.25, 0.85]) {
      const hoop = new Mesh(
        track(new CylinderGeometry(0.58, 0.58, 0.07, 8)),
        iron,
      );
      hoop.position.set(x, y, z);
      propGroup.add(hoop);
    }
  }
  addBox(propGroup, 1.1, 0.9, 1.1, woodLight, 7.8, 0.45, -10.2);
  addBox(propGroup, 0.9, 0.7, 0.9, wood, 8.7, 0.35, -11.4);

  // A guillotine on the left, deliberately stylised and bloodless.
  const guillotine = new Group();
  guillotine.position.set(-7.2, 0, -10);
  guillotine.rotation.y = 0.5;
  propGroup.add(guillotine);
  addBox(guillotine, 3.3, 0.4, 2.5, wood, 0, 0.2, 0);
  addBox(guillotine, 0.32, 4.6, 0.32, wood, -1.25, 2.3, -0.7);
  addBox(guillotine, 0.32, 4.6, 0.32, wood, 1.25, 2.3, -0.7);
  addBox(guillotine, 3.0, 0.38, 0.5, wood, 0, 4.55, -0.7);
  addBox(guillotine, 1.9, 0.18, 0.08, steel, 0, 2.8, -0.62);
  const blade = addBox(guillotine, 2.2, 1.6, 0.09, steel, 0, 3.55, -0.62);
  blade.rotation.z = -0.32;
  addBox(guillotine, 1.0, 0.16, 0.7, wood, 0, 0.45, 0.5);
  const rope = new Mesh(
    track(new CylinderGeometry(0.025, 0.025, 2.2, 4)),
    woodLight,
  );
  rope.position.set(0, 5.3, -0.7);
  guillotine.add(rope);

  // Weapon rack: spears and shields by the right side of the lane.
  const rack = new Group();
  rack.position.set(8.2, 0, -13.5);
  rack.rotation.y = -0.55;
  propGroup.add(rack);
  addBox(rack, 3.4, 0.22, 0.22, wood, 0, 1.25, 0);
  addBox(rack, 3.4, 0.22, 0.22, wood, 0, 2.1, 0);
  addBox(rack, 0.25, 1.3, 0.25, wood, -1.55, 0.65, 0);
  addBox(rack, 0.25, 1.3, 0.25, wood, 1.55, 0.65, 0);
  for (let i = 0; i < 5; i++) {
    const x = -1.25 + i * 0.62;
    const spear = new Mesh(
      track(new CylinderGeometry(0.025, 0.025, 3.2, 4)),
      woodLight,
    );
    spear.position.set(x, 1.8, 0.05);
    spear.rotation.z = (i - 2) * 0.035;
    rack.add(spear);
    const tip = new Mesh(track(new ConeGeometry(0.07, 0.28, 4)), steel);
    tip.position.set(x - (i - 2) * 0.06, 3.5, 0.05);
    rack.add(tip);
    const shield = new Mesh(
      track(new CylinderGeometry(0.36, 0.36, 0.09, 8)),
      cloth,
    );
    shield.rotation.x = Math.PI / 2;
    shield.position.set(x, 2.65, 0.2);
    rack.add(shield);
  }

  // Pennants along the lane so distance reads at a glance.
  for (let i = 0; i < 7; i++) {
    const z = ARENA.centerZ - 20 - i * 9;
    for (const x of [-9.5, 9.5]) {
      const pole = new Mesh(
        track(new CylinderGeometry(0.055, 0.07, 3.4, 5)),
        wood,
      );
      pole.position.set(ARENA.centerX + x, groundY + 1.7, z);
      group.add(pole);
      const flag = new Mesh(track(new PlaneGeometry(1.3, 0.75)), cloth);
      flag.position.set(ARENA.centerX + x + 0.68, groundY + 3.0, z);
      group.add(flag);
      flags.push(flag);
    }
  }

  return { flags };
};

export const createVenueView = (
  scene: Scene,
  course: BakedCourse,
  water: WaterMaterial,
): VenueView => {
  const group = new Group();
  group.name = "tournament-venue";
  scene.add(group);

  const groundY = heightAt(course, ARENA.centerX, ARENA.centerZ);

  const stoneA = makeMaterial({ color: 0xb3a486, side: Side.DoubleSide });
  const stoneB = makeMaterial({ color: 0x9d8e73, side: Side.DoubleSide });
  const stoneDark = makeMaterial({ color: 0x7e715b, side: Side.DoubleSide });
  const wood = makeMaterial({ color: 0x5a3e24 });

  const stadium = new Group();
  stadium.name = "stadium";
  stadium.position.set(ARENA.centerX, groundY, ARENA.centerZ);
  group.add(stadium);

  const halfOpen = ARENA.openingAngle / 2;
  const ranges = [
    { a0: Math.PI + halfOpen, a1: Math.PI * 2 },
    { a0: 0, a1: Math.PI - halfOpen },
  ];

  for (let tier = 0; tier < ARENA.tiers; tier++) {
    const r0 = ARENA.innerRadius + tier * ARENA.tierDepth;
    const r1 = r0 + ARENA.tierDepth;
    const yTop = (tier + 1) * ARENA.tierRise;
    const yPrev = tier * ARENA.tierRise;
    const sink = newSink();
    for (const range of ranges) {
      addRingTop(sink, r0, r1, yTop, range.a0, range.a1, ARENA.segments);
      addRingWall(
        sink,
        r0,
        yPrev,
        yTop,
        range.a0,
        range.a1,
        ARENA.segments,
        true,
      );
    }
    const mesh = new Mesh(sinkGeometry(sink), tier % 2 === 0 ? stoneA : stoneB);
    mesh.name = `stand-tier-${tier}`;
    stadium.add(mesh);
    waste.push(mesh.geometry);
  }

  // Outer retaining wall.
  const outerRadius = ARENA.innerRadius + ARENA.tiers * ARENA.tierDepth;
  const outerSink = newSink();
  for (const range of ranges) {
    addRingWall(
      outerSink,
      outerRadius,
      0,
      STADIUM_TOP,
      range.a0,
      range.a1,
      ARENA.segments,
      false,
    );
  }
  const outerMesh = new Mesh(sinkGeometry(outerSink), stoneDark);
  outerMesh.name = "stand-outer-wall";
  stadium.add(outerMesh);
  waste.push(outerMesh.geometry);

  // Solid ends either side of the opening.
  const endSink = newSink();
  addEndCap(
    endSink,
    Math.PI + halfOpen,
    ARENA.innerRadius,
    outerRadius,
    STADIUM_TOP,
    -1,
  );
  addEndCap(
    endSink,
    Math.PI - halfOpen,
    ARENA.innerRadius,
    outerRadius,
    STADIUM_TOP,
    1,
  );
  const endMesh = new Mesh(sinkGeometry(endSink), stoneDark);
  endMesh.name = "stand-end-caps";
  stadium.add(endMesh);
  waste.push(endMesh.geometry);

  // Crenellated outer parapet, broken where the royal box overhangs the wall.
  const merlonGeometry = track(new BoxGeometry(0.95, 1.0, 0.8));
  const merlonCount = 74;
  const merlonAngles: number[] = [];
  for (let i = 0; i < merlonCount; i++) {
    const t = i / merlonCount;
    const covered = Math.PI * 2 - ARENA.openingAngle;
    const angle = Math.PI + halfOpen + t * covered;
    const rawDelta =
      ((angle - ROYAL_BOX.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (Math.abs(rawDelta) < 0.2) continue;
    merlonAngles.push(angle);
  }
  const merlonMesh = new InstancedMesh(
    merlonGeometry,
    stoneDark,
    merlonAngles.length,
  );
  const matrix = new Matrix4();
  const q = new Quaternion();
  const yAxis = new Vector3(0, 1, 0);
  merlonAngles.forEach((angle, i) => {
    const x = Math.sin(angle) * outerRadius;
    const z = Math.cos(angle) * outerRadius;
    q.setFromAxisAngle(yAxis, angle);
    matrix.compose(
      new Vector3(x, STADIUM_TOP + 0.5, z),
      q,
      new Vector3(1, 1, 1),
    );
    merlonMesh.setMatrixAt(i, matrix);
  });
  merlonMesh.instanceMatrix.needsUpdate = true;
  stadium.add(merlonMesh);

  // Pennant poles on the parapet.
  const bannerColours = [0x8f2c33, 0xd9b13b, 0x2f4f7a, 0x3f7d55];
  const flags: Mesh[] = [];
  for (let i = 0; i < 8; i++) {
    const t = (i + 0.5) / 8;
    const covered = Math.PI * 2 - ARENA.openingAngle;
    const angle = Math.PI + halfOpen + t * covered;
    const radius = outerRadius + 0.2;
    const pole = new Mesh(track(new CylinderGeometry(0.08, 0.1, 4.2, 5)), wood);
    pole.position.set(
      Math.sin(angle) * radius,
      STADIUM_TOP + 2.2,
      Math.cos(angle) * radius,
    );
    stadium.add(pole);
    const flag = new Mesh(
      track(new PlaneGeometry(1.8, 1.05)),
      makeMaterial({
        color: bannerColours[i % bannerColours.length]!,
        side: Side.DoubleSide,
      }),
    );
    flag.position.set(
      Math.sin(angle) * radius + 0.9,
      STADIUM_TOP + 3.5,
      Math.cos(angle) * radius + 0.2,
    );
    stadium.add(flag);
    flags.push(flag);
  }

  addCrowd(stadium, makeRandom(0x51ad2f));
  const royal = addRoyalBox(group, groundY);
  flags.push(...royal.flags);
  const castle = addCastle(group, course, water);
  flags.push(...castle.flags);
  const props = addProps(group, groundY);
  flags.push(...props.flags);

  return {
    group,
    update(time) {
      for (let i = 0; i < flags.length; i++) {
        const flag = flags[i]!;
        flag.rotation.y = Math.sin(time * 1.6 + i * 1.7) * 0.22;
        flag.rotation.z = Math.sin(time * 2.1 + i) * 0.06;
      }
    },
    dispose() {
      scene.remove(group);
      for (const geometry of waste) geometry.dispose();
      // Materials are shared and owned by this long-lived venue; the renderer
      // releases its own program state when the scene goes away.
    },
  };
};
