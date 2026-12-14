/**
 * A tournament match: named players take one arrow each at a single target,
 * and when everyone has shot the target is carried further down the range.
 *
 * The class is pure state — no rendering, no physics — so the world owns the
 * target's position while this owns whose turn it is and how the scorecard
 * reads. `advance` is deliberately a small state machine so the renderer can
 * animate the target between rounds without losing track of the score.
 */

export interface RoundPlayer {
  readonly id: string;
  readonly name: string;
  /** A CSS colour for the HUD, archer tunic and scoreboard. */
  readonly colour: string;
}

/** Distinct, legible colours for the HUD and the scorecard. */
export const PLAYER_COLOURS = [
  "#7dd3fc",
  "#fbbf24",
  "#f472b6",
  "#a3e635",
  "#c084fc",
  "#fb923c",
  "#34d399",
  "#f87171",
] as const;

/** Trims a typed name to a scorecard-friendly length, with a fallback. */
export const sanitizeName = (name: string, fallback: string): string => {
  const trimmed = name.trim().slice(0, 40);
  return trimmed.length === 0 ? fallback : trimmed;
};

/** Turns setup-screen names into match players. Order sets ids and colours. */
export const createRoundPlayers = (names: readonly string[]): RoundPlayer[] => {
  const list = names.length === 0 ? [""] : names;
  return list.map((name, index) => ({
    id: `p${index + 1}`,
    name: sanitizeName(name, `Player ${index + 1}`),
    colour: PLAYER_COLOURS[index % PLAYER_COLOURS.length]!,
  }));
};

export type MatchPhase = "aim" | "shot" | "moving" | "finished";
export type AdvanceResult = "nextPlayer" | "nextRound" | "finished";

export interface MatchPlayerSnapshot {
  readonly id: string;
  readonly name: string;
  readonly colour: string;
  readonly score: number;
  readonly hits: number;
  readonly arrows: number;
  readonly best: number;
  readonly lastPoints: number;
  readonly rounds: readonly (number | null)[];
}

export interface MatchSnapshot {
  readonly roundNumber: number;
  readonly roundCount: number;
  readonly active: number;
  readonly phase: MatchPhase;
  readonly targetDistance: number;
  readonly players: readonly MatchPlayerSnapshot[];
  readonly currentPlayer: RoundPlayer;
  readonly currentDistance: number;
  readonly finished: boolean;
}

/** Defaults for the single moving target. */
export const MATCH_ROUNDS = 7;
export const TARGET_START_DISTANCE = 26;
export const TARGET_STEP = 8;

interface Tally {
  score: number;
  hits: number;
  arrows: number;
  best: number;
  lastPoints: number;
  readonly rounds: (number | null)[];
}

export class ArcheryMatch {
  roundIndex = 0;
  active = 0;
  phase: MatchPhase = "aim";

  private readonly tallies: Tally[];
  private readonly roundCount: number;
  private readonly startDistance: number;
  private readonly distanceStep: number;

  constructor(
    readonly players: readonly RoundPlayer[],
    roundCount = MATCH_ROUNDS,
    startDistance = TARGET_START_DISTANCE,
    distanceStep = TARGET_STEP,
  ) {
    if (players.length === 0) throw new Error("A match needs a player.");
    this.roundCount = Math.max(1, Math.floor(roundCount));
    this.startDistance = startDistance;
    this.distanceStep = distanceStep;
    this.tallies = players.map(() => ({
      score: 0,
      hits: 0,
      arrows: 0,
      best: 0,
      lastPoints: 0,
      rounds: Array.from({ length: this.roundCount }, () => null),
    }));
  }

  get currentPlayer(): RoundPlayer {
    return this.players[this.active]!;
  }

  get roundNumber(): number {
    return this.roundIndex + 1;
  }

  get roundCountValue(): number {
    return this.roundCount;
  }

  /** Horizontal distance from the shooting line to the target this round. */
  get targetDistance(): number {
    return this.startDistance + this.roundIndex * this.distanceStep;
  }

  get targetDistanceForNextRound(): number {
    return (
      this.startDistance +
      Math.min(this.roundCount - 1, this.roundIndex + 1) * this.distanceStep
    );
  }

  get finished(): boolean {
    return this.phase === "finished";
  }

  get totalArrows(): number {
    return this.tallies.reduce((sum, tally) => sum + tally.arrows, 0);
  }

  beginShot(): void {
    if (this.phase === "aim") this.phase = "shot";
  }

  /** Clear the card and return to the first player on the first round. */
  reset(): void {
    this.roundIndex = 0;
    this.active = 0;
    this.phase = "aim";
    for (const tally of this.tallies) {
      tally.score = 0;
      tally.hits = 0;
      tally.arrows = 0;
      tally.best = 0;
      tally.lastPoints = 0;
      tally.rounds.fill(null);
    }
  }

  /** Fold one arrow into the active player's card. */
  record(points: number, hit: boolean): void {
    const tally = this.tallies[this.active]!;
    const scored = Math.max(0, Math.round(points));
    tally.score += scored;
    tally.hits += hit ? 1 : 0;
    tally.arrows += 1;
    tally.best = Math.max(tally.best, scored);
    tally.lastPoints = scored;
    tally.rounds[this.roundIndex] = scored;
  }

  /**
   * Move the match on after an arrow. The target itself starts moving when
   * this returns `nextRound`; the world calls `startAiming` once it has been
   * carried to its new mark.
   */
  advance(): AdvanceResult {
    this.phase = "moving";
    if (this.active + 1 < this.players.length) {
      this.active += 1;
      this.phase = "aim";
      return "nextPlayer";
    }
    if (this.roundIndex + 1 < this.roundCount) {
      this.roundIndex += 1;
      this.active = 0;
      return "nextRound";
    }
    this.phase = "finished";
    return "finished";
  }

  /** Called by the world after the target has been carried to its new mark. */
  startAiming(): void {
    if (this.phase === "moving") this.phase = "aim";
  }

  snapshot(): MatchSnapshot {
    return {
      roundNumber: this.roundNumber,
      roundCount: this.roundCount,
      active: this.active,
      phase: this.phase,
      targetDistance: this.targetDistance,
      currentPlayer: this.currentPlayer,
      currentDistance: this.targetDistance,
      finished: this.phase === "finished",
      players: this.players.map((player, index) => {
        const tally = this.tallies[index]!;
        return {
          id: player.id,
          name: player.name,
          colour: player.colour,
          score: tally.score,
          hits: tally.hits,
          arrows: tally.arrows,
          best: tally.best,
          lastPoints: tally.lastPoints,
          rounds: [...tally.rounds],
        };
      }),
    };
  }

  /** The score for one player this round, or null before they have shot. */
  roundPointsFor(playerIndex: number): number | null {
    return this.tallies[playerIndex]?.rounds[this.roundIndex] ?? null;
  }
}
