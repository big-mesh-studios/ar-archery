/** The vocabulary the archery simulation shares with the HUD and the renderer. */

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

export const distance2D = (a: Vec3, b: Vec3): number =>
  Math.hypot(a.x - b.x, a.z - b.z);

export const distance3D = (a: Vec3, b: Vec3): number =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** One shot. Power is the draw fraction 0…1; aims are radians. */
export interface ArrowShot {
  readonly power: number;
  /** Horizontal aim. 0 is straight down −z; positive turns toward +x. */
  readonly aimYaw: number;
  /** Elevation above the horizon, radians. */
  readonly aimPitch: number;
  /** Constant wind acceleration, metres per second squared. */
  readonly wind?: Vec3;
}

export type ArrowEventKind =
  "rest" | "target" | "tree" | "water" | "ob" | "arrowOnArrow";

export interface ArrowEvent {
  readonly kind: ArrowEventKind;
  readonly position: Vec3;
  readonly at: number;
  /** Target id when kind === "target". */
  readonly targetId?: number;
  /** Points scored when kind === "target". */
  readonly points?: number;
  /** Ring radius the arrow fell inside, in metres, when kind === "target". */
  readonly zoneRadius?: number;
  /** Distance from the target centre, in metres, when kind === "target". */
  readonly impactDistance?: number;
  /** Struck resting arrow id when kind === "arrowOnArrow". */
  readonly arrowId?: number;
}

export interface TracePoint {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ArrowOutcome {
  /** Sampled at 60 Hz for the flight camera and rendering. */
  readonly trace: readonly TracePoint[];
  readonly events: readonly ArrowEvent[];
  readonly launch: Vec3;
  readonly final: Vec3;
  readonly launchSpeed: number;
  readonly apex: number;
  readonly duration: number;
  /** Horizontal distance from launch to rest, in metres. */
  readonly total: number;
  /** The terminal event kind. */
  readonly result: ArrowEventKind;
  /** Set when result === "target". */
  readonly targetHit?: {
    readonly targetId: number;
    readonly points: number;
    readonly impactDistance: number;
    readonly zoneRadius: number;
  };
}

/** One scoring ring. `radius` is the outer radius of the ring in metres. */
export interface TargetZone {
  readonly radius: number;
  readonly points: number;
  readonly color?: string;
}

/** A square-faced scoring target on a stand, facing the shooter. */
export interface ArcheryTarget {
  readonly id: number;
  /** Centre of the target face. */
  readonly position: Vec3;
  /** Unit horizontal direction the face looks toward (toward the shooter). */
  readonly normal: Vec3;
  /** Outer radius of the scoring face in metres. */
  readonly radius: number;
  /** Scoring rings, innermost first. */
  readonly zones: readonly TargetZone[];
  readonly label?: string;
}

export const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export const wrapAngle = (angle: number): number => {
  const fullTurn = Math.PI * 2;
  return ((angle % fullTurn) + fullTurn) % fullTurn;
};
