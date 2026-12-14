/**
 * Where the tournament ground lives. These constants are shared by the level
 * worker (which flattens the ground and clears trees for the stadium, the
 * shooting lane and the castle) and by the renderer (which builds the venue).
 */

export const ARENA = {
  centerX: 0,
  centerZ: 6,
  /** Radius of the clear, flat tournament ground. */
  groundRadius: 37,
  groundBlend: 18,
  /** Empty ring between the arena centre and the first row of seats. */
  innerRadius: 11,
  tiers: 5,
  tierDepth: 3.3,
  tierRise: 1.32,
  /**
   * Radians of the horseshoe removed at the front (−z), where the lane runs.
   * Narrow enough that the stands frame the lane and the forward end of the
   * right-hand tier stays in the archer's view.
   */
  openingAngle: 1.15,
  segments: 72,
  outerWallRise: 1.1,
} as const;

/**
 * The shooting line: a few metres behind the centre of the horseshoe, so the
 * archer stands inside the bowl and both ends of the stands are in view.
 */
export const PLAYER = {
  x: ARENA.centerX,
  z: ARENA.centerZ + 4,
} as const;

export const LANE = {
  /** The mown strip the target is carried down. */
  halfWidth: 13,
  clearFromZ: 6,
  clearToZ: -100,
  step: 8,
  blend: 10,
} as const;

export const TARGET_MARK = {
  startDistance: 26,
  step: 8,
  rounds: 7,
  radius: 0.9,
} as const;

export const CASTLE = {
  x: 0,
  z: -238,
  clearRadius: 56,
  clearBlend: 26,
  moatOuter: 52,
  moatInner: 33,
  islandRadius: 31,
  rockHeight: 7,
} as const;

/** Points on the ground the worker should flatten and clear, beyond the arena. */
export const LANE_CLEAR_POINTS: readonly { x: number; z: number }[] = (() => {
  const points: { x: number; z: number }[] = [];
  for (let z = LANE.clearFromZ; z >= LANE.clearToZ; z -= 12) {
    points.push({ x: ARENA.centerX, z });
  }
  return points;
})();

/**
 * A cleared sight line from the end of the mown lane to the castle, so the
 * fortress on its island reads from the shooting line instead of hiding in
 * the trees. These pads follow the natural ground rather than the arena level.
 */
export const VIEW_CORRIDOR_POINTS: readonly { x: number; z: number }[] = [
  { x: ARENA.centerX, z: -116 },
  { x: ARENA.centerX, z: -140 },
  { x: ARENA.centerX, z: -165 },
  { x: ARENA.centerX, z: -190 },
];

/** The royal box sits at the forward end of the right-hand stand's top tier. */
export const ROYAL_BOX = {
  angle: 2.5,
  radius: 25.8,
} as const;

/** The absolute stadium top height above the arena ground, in metres. */
export const STADIUM_TOP = ARENA.tiers * ARENA.tierRise;
