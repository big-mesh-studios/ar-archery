/**
 * Real arrow physics on **Rapier** (`@dimforge/rapier3d-deterministic`).
 *
 * The incoming arrow is a Rapier dynamic rigid body with CCD; gravity comes
 * from the physics world; quadratic drag + wind are applied per fixed step.
 * Baked terrain heights, scoring targets, ponds, bounds and resting arrows are
 * tested per step; the first terminal event wins. Like the pure preview
 * simulator, output is a 60 Hz trace + terminal event, so rendering, scoring
 * and camera read one authoritative result. Rapier is the authority for
 * arrow motion; the baked world remains the authority for the ground.
 */

import RAPIER from "@dimforge/rapier3d-deterministic/rapier.js";
import {
  heightAt,
  inBounds,
  pondAt,
  type BakedLevel,
} from "@ar-archery/course";
import {
  ARROW_DRAG,
  ARROW_RADIUS,
  checkArrowOnArrow,
  checkTargetHit,
  checkTreeHit,
  launchVelocity,
  type ArcheryTarget,
  type ArrowEvent,
  type ArrowOutcome,
  type ArrowShot,
  type RestingArrowBody,
  type TracePoint,
  type Vec3,
} from "@ar-archery/engine";

const FIXED_DT = 1 / 240;
const SAMPLE_EVERY = 1 / 60;
const MAX_FLIGHT_SECONDS = 30;

export const RAPIER_READY = typeof RAPIER === "object";

/**
 * Simulate one arrow shot in a fresh Rapier world.
 *
 * `restingArrows` are already-stuck arrows (for arrow-on-arrow checks);
 * `targets` are still-standing scoring targets. `origin` is the arrow tip at
 * release; `shot` carries draw power + aims.
 */
export const simulateArrowRapier = (
  level: BakedLevel,
  origin: Vec3,
  shot: ArrowShot,
  targets: readonly ArcheryTarget[] = [],
  restingArrows: readonly RestingArrowBody[] = [],
): ArrowOutcome => {
  const course = level.course;
  const { velocity: launchVel, speed } = launchVelocity(shot);

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(origin.x, origin.y, origin.z)
      .setLinvel(launchVel.x, launchVel.y, launchVel.z)
      .setCcdEnabled(true)
      .setAdditionalMass(0.025)
      .setLinearDamping(0) // drag applied explicitly per step
      .setAngularDamping(1),
  );

  const trace: TracePoint[] = [{ t: 0, x: origin.x, y: origin.y, z: origin.z }];
  const events: ArrowEvent[] = [];
  const wind = shot.wind ?? { x: 0, y: 0, z: 0 };

  let now = 0;
  let recordAt = SAMPLE_EVERY;
  let apex = origin.y;
  let lastInside = origin;
  let result: ArrowEvent["kind"] = "rest";
  let targetHit: ArrowOutcome["targetHit"];
  let terminalAt = 0;
  let p0: Vec3 = { ...origin };

  const pushTrace = (at: number, point: Vec3): void => {
    const last = trace[trace.length - 1]!;
    if (at <= last.t + 1e-9) return;
    trace.push({ t: at, x: point.x, y: point.y, z: point.z });
  };

  let stopped = false;

  while (now < MAX_FLIGHT_SECONDS && !stopped) {
    // Rapier applies gravity in `world.step()`; we add drag + wind.
    const v0 = body.linvel();
    const speedNow = Math.hypot(v0.x, v0.y, v0.z);
    const dragK = ARROW_DRAG * speedNow * FIXED_DT;
    body.setLinvel(
      {
        x: v0.x + (-dragK * v0.x + wind.x * FIXED_DT),
        y: v0.y + (-dragK * v0.y + wind.y * FIXED_DT),
        z: v0.z + (-dragK * v0.z + wind.z * FIXED_DT),
      },
      true,
    );

    world.step();

    const tp = body.translation();
    const p1: Vec3 = { x: tp.x, y: tp.y, z: tp.z };
    const v1 = body.linvel();
    const velocity: Vec3 = { x: v1.x, y: v1.y, z: v1.z };
    now += FIXED_DT;

    if (inBounds(course, p1.x, p1.z)) lastInside = p1;
    apex = Math.max(apex, p1.y);

    let eventAt = now;
    let event: ArrowEvent | undefined;

    // 1. Targets first.
    let hitTarget:
      | (NonNullable<ReturnType<typeof checkTargetHit>> & { targetId: number })
      | undefined;
    for (const target of targets) {
      const hit = checkTargetHit(target, p0, p1);
      if (hit === undefined) continue;
      if (hitTarget === undefined || hit.t < hitTarget.t) {
        hitTarget = { ...hit, targetId: target.id };
      }
    }

    if (hitTarget !== undefined) {
      eventAt = now - FIXED_DT + hitTarget.t * FIXED_DT;
      event = {
        kind: "target",
        position: hitTarget.position,
        at: eventAt,
        targetId: hitTarget.targetId,
        points: hitTarget.points,
        zoneRadius: hitTarget.zoneRadius,
        impactDistance: hitTarget.impactDistance,
      };
      result = "target";
      targetHit = {
        targetId: hitTarget.targetId,
        points: hitTarget.points,
        impactDistance: hitTarget.impactDistance,
        zoneRadius: hitTarget.zoneRadius,
      };
    } else {
      // 2. Another arrow, landing straight on.
      const arrowHit = checkArrowOnArrow(restingArrows, p0, p1, velocity);
      if (arrowHit !== undefined) {
        eventAt = now - FIXED_DT + arrowHit.t * FIXED_DT;
        event = {
          kind: "arrowOnArrow",
          position: arrowHit.position,
          at: eventAt,
          arrowId: arrowHit.arrowId,
        };
        result = "arrowOnArrow";
      } else {
        // 3. Trees.
        const treeHit = checkTreeHit(course, p0, p1);
        if (treeHit !== undefined) {
          eventAt = now - FIXED_DT + treeHit.t * FIXED_DT;
          event = {
            kind: "tree",
            position: treeHit.position,
            at: eventAt,
          };
          result = "tree";
        } else {
          // 4. Water.
          const pond = pondAt(course, p1.x, p1.z);
          if (
            pond !== undefined &&
            p1.y <= pond.waterY + 0.05 &&
            velocity.y < 0
          ) {
            event = {
              kind: "water",
              position: { x: p1.x, y: pond.waterY, z: p1.z },
              at: now,
            };
            result = "water";
          } else if (!inBounds(course, p1.x, p1.z)) {
            event = { kind: "ob", position: p1, at: now };
            result = "ob";
          } else {
            // 5. Terrain.
            const ground = heightAt(course, p1.x, p1.z);
            const contact = ground + ARROW_RADIUS;
            if (p1.y <= contact && velocity.y < 0) {
              event = {
                kind: "rest",
                position: { ...p1, y: contact },
                at: now,
              };
              result = "rest";
            }
          }
        }
      }
    }

    if (event !== undefined) {
      events.push(event);
      terminalAt = eventAt;
      pushTrace(eventAt, event.position);
      stopped = true;
      break;
    }

    if (now >= recordAt) {
      pushTrace(now, p1);
      recordAt += SAMPLE_EVERY;
    }

    p0 = p1;
  }

  const finalTranslation = body.translation();
  let final: Vec3 = {
    x: finalTranslation.x,
    y: finalTranslation.y,
    z: finalTranslation.z,
  };

  if (events.length === 0) {
    events.push({ kind: "rest", position: final, at: now });
    terminalAt = now;
    pushTrace(now, final);
    result = "rest";
  }

  // Terminal accuracy wins: set final from event.
  const terminal = events[events.length - 1];
  if (terminal !== undefined) final = terminal.position;

  const endTime = terminalAt || now;
  trace.sort((a, b) => a.t - b.t);

  const ob = events.some((e) => e.kind === "ob");
  const finalPoint = ob ? lastInside : final;

  world.free();

  return {
    trace,
    events,
    launch: origin,
    final,
    launchSpeed: speed,
    apex: apex - origin.y,
    duration: endTime,
    total: Math.hypot(finalPoint.x - origin.x, finalPoint.z - origin.z),
    result,
    targetHit,
  };
};

/**
 * Build a Rapier trimesh scene (for callers that want terrain collision
 * checks inside Rapier itself); exposed so tools can verify colliders.
 */
export const rapierTerrainProbe = (level: BakedLevel): number => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const terrain = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  let colliders = 0;
  for (const mesh of level.chunkMeshes) {
    if (mesh.lod !== 0) continue;
    const vertices = mesh.positions.subarray(0, mesh.mainVertexCount * 3);
    const indices = mesh.indices.subarray(0, mesh.mainIndexCount);
    if (indices.length === 0) continue;
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.8),
      terrain,
    );
    colliders += 1;
  }
  world.free();
  return colliders;
};
