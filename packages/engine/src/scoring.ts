/** Scoring for an archery round. */

import type { ArrowOutcome, ArrowEventKind } from "./types";
import { clamp } from "./types";

export interface ScoreState {
  readonly arrowsShot: number;
  readonly arrowsPerRound: number;
  readonly score: number;
  readonly hits: number;
  /** Best single-arrow score. */
  readonly best: number;
  /** Sum of scoring-ring hits (arrows that struck anywhere on a target). */
  readonly targetStrikes: number;
  readonly lastPoints: number;
  readonly lastEvent: ArrowEventKind | "none";
  readonly lastImpactDistance?: number;
  readonly lastZoneRadius?: number;
  readonly perTarget: Readonly<Record<number, number>>;
  readonly hitTargetIds: readonly number[];
  readonly finished: boolean;
}

export const emptyScore = (arrowsPerRound = 12): ScoreState => ({
  arrowsShot: 0,
  arrowsPerRound,
  score: 0,
  hits: 0,
  best: 0,
  targetStrikes: 0,
  lastPoints: 0,
  lastEvent: "none",
  perTarget: {},
  hitTargetIds: [],
  finished: false,
});

/** Fold one arrow's outcome into the round. */
export const recordArrow = (
  state: ScoreState,
  outcome: ArrowOutcome,
): ScoreState => {
  const hit = outcome.result === "target" ? outcome.targetHit : undefined;
  const points = hit?.points ?? 0;
  const arrowsShot = state.arrowsShot + 1;

  const perTarget = { ...state.perTarget };
  let hitTargetIds = state.hitTargetIds;
  if (hit !== undefined) {
    const targetId = hit.targetId;
    perTarget[targetId] = (perTarget[targetId] ?? 0) + points;
    if (!hitTargetIds.includes(targetId))
      hitTargetIds = [...hitTargetIds, targetId];
  }

  return {
    ...state,
    arrowsShot,
    score: state.score + points,
    hits: state.hits + (points > 0 ? 1 : 0),
    best: Math.max(state.best, points),
    targetStrikes: state.targetStrikes + (hit !== undefined ? 1 : 0),
    lastPoints: points,
    lastEvent: outcome.result,
    lastImpactDistance: hit?.impactDistance,
    lastZoneRadius: hit?.zoneRadius,
    perTarget,
    hitTargetIds,
    finished: arrowsShot >= state.arrowsPerRound,
  };
};

/** Hit rate over shots taken, 0…1. */
export const accuracyOf = (state: ScoreState): number =>
  state.arrowsShot === 0 ? 0 : clamp(state.hits / state.arrowsShot, 0, 1);

/** Average points per arrow. */
export const averageOf = (state: ScoreState): number =>
  state.arrowsShot === 0 ? 0 : state.score / state.arrowsShot;

export const clampPower = (value: number): number => clamp(value, 0.05, 1);
