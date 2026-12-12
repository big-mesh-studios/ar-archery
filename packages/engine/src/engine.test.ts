// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Surface, DEFAULT_WORLD, type BakedCourse } from "@ar-archery/course";
import {
  simulateArrow,
  checkTargetHit,
  launchVelocity,
  GRAVITY,
} from "./physics";
import { createTargets, hasTreeLineOfSight, zonesFor } from "./targets";
import {
  emptyScore,
  recordArrow,
  accuracyOf,
  type ScoreState,
} from "./scoring";
import { checkArrowOnArrow, segmentSegmentClosest } from "./arrow-on-arrow";
import { checkTreeHit } from "./tree-hit";
import type { ArcheryTarget, ArrowOutcome, Vec3 } from "./types";

const flatCourse = (): BakedCourse => {
  const cells = 65;
  return {
    spec: {
      ...DEFAULT_WORLD,
      bounds: { xMin: -32, xMax: 32, zMin: -32, zMax: 32 },
    },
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

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

describe("launch velocity", () => {
  it("scales speed with draw power and aims correctly", () => {
    const half = launchVelocity({ power: 0.5, aimYaw: 0, aimPitch: 0 });
    const full = launchVelocity({ power: 1, aimYaw: 0, aimPitch: 0 });
    expect(full.speed).toBeGreaterThan(half.speed);
    // aim 0 = straight down -z
    expect(full.velocity.z).toBeLessThan(0);
    expect(Math.abs(full.velocity.x)).toBeLessThan(1e-9);
    expect(Math.abs(full.velocity.y)).toBeLessThan(1e-9);

    const up = launchVelocity({ power: 1, aimYaw: 0, aimPitch: Math.PI / 4 });
    expect(up.velocity.y).toBeGreaterThan(0);
  });
});

describe("simulateArrow", () => {
  it("lands on flat terrain and stops", () => {
    const course = flatCourse();
    const outcome = simulateArrow(
      course,
      { x: 0, y: 1.45, z: 0 },
      { power: 0.15, aimYaw: 0, aimPitch: 0 },
    );
    expect(outcome.result).toBe("rest");
    expect(outcome.trace.length).toBeGreaterThan(5);
    expect(outcome.duration).toBeGreaterThan(0);
    expect(outcome.apex).toBeGreaterThanOrEqual(0);
    // trace is monotonic in time
    for (let i = 1; i < outcome.trace.length; i++) {
      expect(outcome.trace[i]!.t).toBeGreaterThan(outcome.trace[i - 1]!.t);
    }
  });

  it("applies gravity", () => {
    const course = flatCourse();
    // shoot straight forward on flat ground; apex above launch shows arc
    const outcome = simulateArrow(
      course,
      { x: 0, y: 1.45, z: 0 },
      { power: 1, aimYaw: 0, aimPitch: 0 },
    );
    expect(GRAVITY).toBe(9.81);
    expect(outcome.apex).toBeGreaterThanOrEqual(0);
  });
});

describe("checkTargetHit", () => {
  const target: ArcheryTarget = {
    id: 1,
    position: { x: 0, y: 1.45, z: 0 },
    normal: { x: 0, y: 0, z: 1 },
    radius: 0.5,
    zones: zonesFor(0.5),
  };

  it("finds the innermost scoring ring for a centre hit", () => {
    const hit = checkTargetHit(target, v(0, 1.45, 1), v(0, 1.45, -1));
    expect(hit).toBeDefined();
    expect(hit!.points).toBe(10);
    expect(hit!.impactDistance).toBeCloseTo(0, 5);
  });

  it("scores outer rings for off-centre hits", () => {
    const offCentre = checkTargetHit(target, v(0.3, 1.45, 1), v(0.3, 1.45, -1));
    expect(offCentre).toBeDefined();
    expect(offCentre!.points).toBeLessThan(10);
    expect(offCentre!.points).toBeGreaterThan(0);
  });

  it("misses outside the target", () => {
    expect(
      checkTargetHit(target, v(2, 1.45, 1), v(2, 1.45, -1)),
    ).toBeUndefined();
  });

  it("shot a full arrow at a target", () => {
    const course = flatCourse();
    const outcome = simulateArrow(
      course,
      { x: 0, y: 1.45, z: 0 },
      { power: 0.7, aimYaw: 0, aimPitch: 0 },
      [
        {
          ...target,
          position: { x: 0, y: 1.45, z: -4 },
          normal: { x: 0, y: 0, z: 1 },
        },
      ],
    );
    // Flat shot will drop; just ensure no crash + valid result
    expect(["target", "rest"]).toContain(outcome.result);
  });
});

describe("zonesFor", () => {
  it("produces ten innermost-first rings scoring 10 down to 1", () => {
    const zones = zonesFor(1);
    expect(zones.length).toBe(10);
    expect(zones[0]!.points).toBe(10);
    expect(zones[0]!.radius).toBeCloseTo(0.1, 5);
    expect(zones[9]!.points).toBe(1);
    expect(zones[9]!.radius).toBeCloseTo(1.0, 5);
    for (let i = 1; i < zones.length; i++) {
      expect(zones[i]!.radius).toBeGreaterThan(zones[i - 1]!.radius);
      expect(zones[i]!.points).toBe(zones[i - 1]!.points - 1);
    }
  });
});

describe("createTargets", () => {
  it("is deterministic and places requested count", () => {
    const course = flatCourse();
    const shooter = { x: 0, y: 1.45, z: 0 };
    const a = createTargets(course, shooter, 8, 42);
    const b = createTargets(course, shooter, 8, 42);
    expect(a).toEqual(b);
    expect(a.length).toBe(8);
    for (const target of a) {
      expect(target.zones.length).toBe(10);
      expect(Math.hypot(target.normal.x, target.normal.z)).toBeCloseTo(1, 3);
    }
  });
});

describe("scoring", () => {
  const targetOutcome = (points: number): ArrowOutcome => ({
    trace: [],
    events: [{ kind: "target", position: { x: 0, y: 0, z: 0 }, at: 1 }],
    launch: { x: 0, y: 0, z: 0 },
    final: { x: 0, y: 0, z: 0 },
    launchSpeed: 50,
    apex: 2,
    duration: 1,
    total: 10,
    result: "target",
    targetHit: { targetId: 1, points, impactDistance: 0.01, zoneRadius: 0.05 },
  });

  it("accumulates score + hits + best", () => {
    let score: ScoreState = emptyScore(12);
    score = recordArrow(score, targetOutcome(10));
    score = recordArrow(score, {
      ...targetOutcome(0),
      result: "rest",
      targetHit: undefined,
    });
    score = recordArrow(score, targetOutcome(5));
    expect(score.arrowsShot).toBe(3);
    expect(score.score).toBe(15);
    expect(score.hits).toBe(2);
    expect(score.best).toBe(10);
    expect(accuracyOf(score)).toBeCloseTo(2 / 3, 5);
    expect(score.perTarget[1]).toBe(15);
    expect(score.hitTargetIds).toContain(1);
  });

  it("finishes after arrowsPerRound", () => {
    let score: ScoreState = emptyScore(3);
    score = recordArrow(score, targetOutcome(1));
    score = recordArrow(score, targetOutcome(1));
    expect(score.finished).toBe(false);
    score = recordArrow(score, targetOutcome(1));
    expect(score.finished).toBe(true);
    expect(score.score).toBe(3);
  });
});

describe("checkTreeHit", () => {
  const courseWithTree = (): BakedCourse => ({
    ...flatCourse(),
    trees: [{ x: 0, z: -10, y: 0, scale: 1, rotation: 0, variant: 0 }],
  });

  it("stops at the trunk", () => {
    const hit = checkTreeHit(courseWithTree(), v(0, 0.4, -8), v(0, 0.4, -12));
    expect(hit).toBeDefined();
    expect(hit!.t).toBeGreaterThan(0);
    expect(hit!.position.z).toBeCloseTo(-9.76, 2);
  });

  it("stops in the canopy", () => {
    const hit = checkTreeHit(courseWithTree(), v(0, 2, -8), v(0, 2, -12));
    expect(hit).toBeDefined();
    expect(hit!.position.z).toBeGreaterThan(-10);
    expect(hit!.position.z).toBeLessThan(-9);
  });

  it("misses a clear line", () => {
    expect(
      checkTreeHit(courseWithTree(), v(4, 2, -8), v(4, 2, -12)),
    ).toBeUndefined();
  });

  it("rejects a sight line that passes through a tree", () => {
    expect(
      hasTreeLineOfSight(courseWithTree(), v(0, 1.45, 0), v(0, 1.45, -20)),
    ).toBe(false);
    expect(
      hasTreeLineOfSight(courseWithTree(), v(4, 1.45, 0), v(4, 1.45, -20)),
    ).toBe(true);
  });

  it("ends a simulated flight with a tree event", () => {
    const outcome = simulateArrow(
      courseWithTree(),
      { x: 0, y: 1.45, z: 0 },
      { power: 1, aimYaw: 0, aimPitch: 0 },
    );
    expect(outcome.result).toBe("tree");
    expect(outcome.events.at(-1)?.kind).toBe("tree");
  });
});

describe("checkArrowOnArrow", () => {
  it("closest points on colinear segments", () => {
    const c = segmentSegmentClosest(
      v(0, 0, 1),
      v(0, 0, -1),
      v(0, 0, 0),
      v(0, 1, 0),
    );
    expect(c.squaredDistance).toBeCloseTo(0, 5);
  });

  it("detects an incoming arrow landing straight onto a resting arrow", () => {
    const L = 0.72;
    const restingDir = v(0, 0, -1);
    const restingCenter = v(0, 1.45, -10);
    const resting = [
      { id: 7, shaftCenter: restingCenter, direction: restingDir },
    ];

    // Build incoming shaft at p1 pose == resting shaft.
    const incomingDir = v(0, 0, -1);
    const p1tip = v(
      restingCenter.x + incomingDir.x * (L / 2) * -1 + incomingDir.x * (L / 2),
      restingCenter.y,
      restingCenter.z - L / 2, // tip at shaftCenter + dir*(L/2); dir=-z → tip = center + z*L/2?
    );
    // Simpler: p1tip = restingCenter - dir*(L/2) + dir*L/2? We want
    // incomingCenter (p1tip - dir*(L/2)) == restingCenter
    // → p1tip == restingCenter + dir*(L/2).
    const p1 = v(restingCenter.x, restingCenter.y, restingCenter.z - L / 2);
    void p1tip;
    void p1;
    const p1tipAligned = v(
      restingCenter.x + incomingDir.x * (L / 2),
      restingCenter.y + incomingDir.y * (L / 2),
      restingCenter.z + incomingDir.z * (L / 2),
    );
    const p0tipAligned = v(
      p1tipAligned.x - incomingDir.x * 0.1,
      p1tipAligned.y - incomingDir.y * 0.1,
      p1tipAligned.z - incomingDir.z * 0.1,
    );
    const hit = checkArrowOnArrow(
      resting,
      p0tipAligned,
      p1tipAligned,
      incomingDir,
    );
    expect(hit).toBeDefined();
    expect(hit!.arrowId).toBe(7);
    expect(hit!.alignment).toBeGreaterThan(0.94);
  });

  it("ignores crossing shots that are not straight on", () => {
    const resting = [
      {
        id: 1,
        shaftCenter: { x: 0, y: 1.45, z: -10 },
        direction: { x: 0, y: 0, z: -1 },
      },
    ];
    const hit = checkArrowOnArrow(
      resting,
      v(5, 1.45, -10),
      v(5, 1.45, -11),
      v(0, 0, -1),
    );
    expect(hit).toBeUndefined();
  });
});
