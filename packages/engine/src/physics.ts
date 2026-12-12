/**
 * Arrow flight, terrain impact and target scoring.
 *
 * All distances are metres, velocities metres per second, accelerations metres
 * per second squared. The world is the authority on the ground: every step
 * samples the baked height field. Shots are simulated ahead of time into a
 * 60 Hz trace; the renderer plays that trace back, which keeps the camera
 * chase smooth, the result deterministic, and live rendering and scoring in
 * perfect agreement about where the arrow went.
 */

import {
  Surface,
  heightAt,
  inBounds,
  pondAt,
  surfaceAt,
  type BakedCourse,
} from "@ar-archery/course";
import { clamp } from "./types";
import { checkTreeHit } from "./tree-hit";
import type {
  ArcheryTarget,
  ArrowEvent,
  ArrowOutcome,
  ArrowShot,
  TracePoint,
  Vec3,
} from "./types";

export const GRAVITY = 9.81;
/** An arrow in flight. */
export const ARROW_LENGTH = 0.72;
export const ARROW_RADIUS = 0.006;
/** Speed at full draw, metres per second. */
export const MAX_ARROW_SPEED = 58;
/** Speed fraction at a hair of draw. */
export const MIN_DRAW_SPEED = 0.32;
/** Quadratic-ish drag coefficient for an arrow shaft. */
export const ARROW_DRAG = 0.0008;
export const MAX_FLIGHT_SECONDS = 30;

/** Height of the bow hand above the ground, metres. */
export const BOW_HEIGHT = 1.45;
/** How far in front of the shooter the arrow leaves the bow. */
export const BOW_REACH = 0.35;

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

const add = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});

const scale = (a: Vec3, s: number): Vec3 => ({
  x: a.x * s,
  y: a.y * s,
  z: a.z * s,
});

/** Horizontal aim direction: 0 is −z, positive yaw turns toward +x. */
export const aimDirection = (yaw: number): Vec3 => ({
  x: Math.sin(yaw),
  y: 0,
  z: -Math.cos(yaw),
});

/** Full 3D launch direction from yaw + pitch. */
export const aimDirection3D = (yaw: number, pitch: number): Vec3 => {
  const forward = aimDirection(yaw);
  const horizontal = Math.cos(pitch);
  return {
    x: forward.x * horizontal,
    y: Math.sin(pitch),
    z: forward.z * horizontal,
  };
};

/** The launch velocity for a shot. Exposed so the HUD can show the numbers. */
export const launchVelocity = (
  shot: ArrowShot,
): { readonly velocity: Vec3; readonly speed: number } => {
  const power = clamp(shot.power, 0.05, 1);
  const speed =
    MAX_ARROW_SPEED * (MIN_DRAW_SPEED + (1 - MIN_DRAW_SPEED) * power);
  const direction = aimDirection3D(shot.aimYaw, shot.aimPitch);
  return { velocity: scale(direction, speed), speed };
};

/** Checks whether `point` has crossed `target`'s face; returns scoring info. */
export const checkTargetHit = (
  target: ArcheryTarget,
  p0: Vec3,
  p1: Vec3,
):
  | {
      readonly position: Vec3;
      readonly impactDistance: number;
      readonly points: number;
      readonly zoneRadius: number;
      readonly t: number;
    }
  | undefined => {
  const n = target.normal;
  const rel0x = p0.x - target.position.x;
  const rel0y = p0.y - target.position.y;
  const rel0z = p0.z - target.position.z;
  const s0 = rel0x * n.x + rel0y * n.y + rel0z * n.z;
  const s1 =
    (p1.x - target.position.x) * n.x +
    (p1.y - target.position.y) * n.y +
    (p1.z - target.position.z) * n.z;

  // Must cross the face plane this step, from the shooter side towards the face.
  if (s0 <= 0 || s1 > 0) return undefined;
  const t = s0 / (s0 - s1);
  if (!(t >= 0 && t <= 1)) return undefined;

  const hitPoint: Vec3 = {
    x: p0.x + (p1.x - p0.x) * t,
    y: p0.y + (p1.y - p0.y) * t,
    z: p0.z + (p1.z - p0.z) * t,
  };

  // Offset inside the face plane: project out the normal component.
  const relx = hitPoint.x - target.position.x;
  const rely = hitPoint.y - target.position.y;
  const relz = hitPoint.z - target.position.z;
  const along = relx * n.x + rely * n.y + relz * n.z;
  const inPlaneX = relx - n.x * along;
  const inPlaneY = rely - n.y * along;
  const inPlaneZ = relz - n.z * along;
  const impactDistance = Math.hypot(inPlaneX, inPlaneY, inPlaneZ);

  const outer = target.radius;
  if (impactDistance > outer) return undefined;

  // Innermost ring whose radius contains the impact.
  let zoneRadius = outer;
  let points = 1;
  for (const zone of target.zones) {
    if (impactDistance <= zone.radius) {
      zoneRadius = zone.radius;
      points = zone.points;
      break;
    }
  }
  if (target.zones.length === 0) points = 1;

  return { position: hitPoint, impactDistance, points, zoneRadius, t };
};

interface ArrowState {
  position: Vec3;
  velocity: Vec3;
  resting: boolean;
}

/**
 * Simulates one arrow to rest, returning a 60 Hz trace, terminal event and
 * scoring. `targets` are the still-standing scoring targets; the first target
 * crossed inside its scoring face ends the flight.
 */
export const simulateArrow = (
  course: BakedCourse,
  origin: Vec3,
  shot: ArrowShot,
  targets: readonly ArcheryTarget[] = [],
): ArrowOutcome => {
  const { velocity, speed } = launchVelocity(shot);
  const arrow: ArrowState = {
    position: { ...origin },
    velocity,
    resting: false,
  };

  const trace: TracePoint[] = [{ t: 0, x: origin.x, y: origin.y, z: origin.z }];
  const events: ArrowEvent[] = [];

  const wind = shot.wind ?? { x: 0, y: 0, z: 0 };
  const h = 1 / 120;
  const sampleEvery = 1 / 60;
  let now = 0;
  let recordAt = sampleEvery;
  let apex = origin.y;
  let lastInside = origin;
  let result: ArrowEvent["kind"] = "rest";

  const pushTrace = (at: number, point: Vec3): void => {
    const last = trace[trace.length - 1]!;
    if (at <= last.t + 1e-9) return;
    trace.push({ t: at, x: point.x, y: point.y, z: point.z });
  };

  let targetHit: ArrowOutcome["targetHit"];
  let terminalEventAt: number | undefined;

  while (now < MAX_FLIGHT_SECONDS) {
    const p0 = arrow.position;
    // Semi-implicit Euler.
    const v = arrow.velocity;
    const speedNow = Math.hypot(v.x, v.y, v.z);
    const dragK = ARROW_DRAG * speedNow;
    arrow.velocity = {
      x: v.x + (-dragK * v.x + wind.x) * h,
      y: v.y + (-dragK * v.y - GRAVITY) * h,
      z: v.z + (-dragK * v.z + wind.z) * h,
    };
    arrow.position = add(p0, scale(arrow.velocity, h));
    const p1 = arrow.position;
    now += h;

    if (inBounds(course, p1.x, p1.z)) lastInside = p1;
    apex = Math.max(apex, p1.y);

    let eventAt = now;
    let event: ArrowEvent | undefined;

    // 1. Targets first: an arrow stops in a target, not in the hill behind it.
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
      eventAt = now - h + hitTarget.t * h;
      arrow.position = hitTarget.position;
      arrow.velocity = { x: 0, y: 0, z: 0 };
      arrow.resting = true;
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
      // 2. Trees. The trunk and canopy are solid; the arrow sticks where it
      // entered.
      const treeHit = checkTreeHit(course, p0, p1);
      if (treeHit !== undefined) {
        eventAt = now - h + treeHit.t * h;
        arrow.position = treeHit.position;
        arrow.velocity = { x: 0, y: 0, z: 0 };
        arrow.resting = true;
        event = { kind: "tree", position: treeHit.position, at: eventAt };
        result = "tree";
      } else {
        // 3. Water.
        const pond = pondAt(course, p1.x, p1.z);
        if (
          pond !== undefined &&
          p1.y <= pond.waterY + 0.05 &&
          arrow.velocity.y < 0
        ) {
          arrow.position = { x: p1.x, y: pond.waterY, z: p1.z };
          arrow.velocity = { x: 0, y: 0, z: 0 };
          arrow.resting = true;
          event = { kind: "water", position: arrow.position, at: now };
          result = "water";
        } else if (!inBounds(course, p1.x, p1.z)) {
          // 4. Out of bounds.
          arrow.velocity = { x: 0, y: 0, z: 0 };
          arrow.resting = true;
          event = { kind: "ob", position: p1, at: now };
          result = "ob";
        } else {
          // 5. Terrain. The arrow sticks in the ground where it lands.
          const ground = heightAt(course, p1.x, p1.z);
          const contact = ground + ARROW_RADIUS;
          if (p1.y <= contact && arrow.velocity.y < 0) {
            arrow.position = { ...p1, y: contact };
            arrow.velocity = { x: 0, y: 0, z: 0 };
            arrow.resting = true;
            event = { kind: "rest", position: arrow.position, at: now };
            result = "rest";
          }
        }
      }
    }

    if (event !== undefined) {
      events.push(event);
      terminalEventAt = eventAt;
      // Fill any periodic checkpoint earlier than the event; then close out.
      while (recordAt < eventAt - 1e-9) {
        // Periodic checkpoints between the last record and event time; we
        // can't reconstruct them post hoc here, but the density above means
        // at most one checkpoint is missed; append event instead.
        break;
      }
      pushTrace(eventAt, arrow.position);
      break;
    }

    if (now >= recordAt) {
      pushTrace(now, arrow.position);
      recordAt += sampleEvery;
    }
  }

  if (events.length === 0) {
    events.push({ kind: "rest", position: arrow.position, at: now });
    terminalEventAt = now;
    pushTrace(now, arrow.position);
  }

  const endTime = terminalEventAt ?? now;
  const final = arrow.position;
  const ob = events.some((e) => e.kind === "ob");
  const finalPoint = ob ? lastInside : final;

  // Ensure monotonic ordering with the terminal sample last.
  trace.sort((a, b) => a.t - b.t);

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

/** Flatten a terminal rest point onto terrain for rendering. */
export const restingOnGround = (course: BakedCourse, point: Vec3): Vec3 => ({
  x: point.x,
  y: heightAt(course, point.x, point.z) + ARROW_RADIUS,
  z: point.z,
});

export { Surface };
