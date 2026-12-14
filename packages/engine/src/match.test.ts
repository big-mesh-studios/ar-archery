// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ArcheryMatch,
  MATCH_ROUNDS,
  PLAYER_COLOURS,
  TARGET_START_DISTANCE,
  TARGET_STEP,
  createRoundPlayers,
  sanitizeName,
} from "./match";

const twoPlayers = (): ArcheryMatch =>
  new ArcheryMatch(createRoundPlayers(["Robin", "Marian"]));

describe("sanitizeName", () => {
  it("trims, falls back and caps the scorecard length", () => {
    expect(sanitizeName("  Robin  ", "Player 1")).toBe("Robin");
    expect(sanitizeName("   ", "Player 1")).toBe("Player 1");
    expect(sanitizeName("x".repeat(80), "Player 1")).toHaveLength(40);
  });
});

describe("createRoundPlayers", () => {
  it("assigns ids and colours in roster order", () => {
    const players = createRoundPlayers(["Robin", "Marian", "Will"]);
    expect(players.map((player) => player.id)).toEqual(["p1", "p2", "p3"]);
    expect(players.map((player) => player.name)).toEqual([
      "Robin",
      "Marian",
      "Will",
    ]);
    expect(players[0]!.colour).toBe(PLAYER_COLOURS[0]);
    expect(players[2]!.colour).toBe(PLAYER_COLOURS[2]);
  });

  it("falls back for an empty name and an empty roster", () => {
    expect(createRoundPlayers([""])[0]!.name).toBe("Player 1");
    expect(createRoundPlayers([])[0]!.name).toBe("Player 1");
  });
});

describe("ArcheryMatch", () => {
  it("starts on round one with the first player at the near mark", () => {
    const match = twoPlayers();
    expect(match.roundNumber).toBe(1);
    expect(match.active).toBe(0);
    expect(match.currentPlayer.name).toBe("Robin");
    expect(match.targetDistance).toBe(TARGET_START_DISTANCE);
    expect(match.phase).toBe("aim");
    expect(match.finished).toBe(false);
    expect(match.snapshot().roundCount).toBe(MATCH_ROUNDS);
  });

  it("passes the turn to the next archer before moving the target", () => {
    const match = twoPlayers();
    match.record(8, true);
    expect(match.advance()).toBe("nextPlayer");
    expect(match.roundNumber).toBe(1);
    expect(match.active).toBe(1);
    expect(match.targetDistance).toBe(TARGET_START_DISTANCE);
    expect(match.phase).toBe("aim");
  });

  it("moves the target back and returns to the first archer after a full round", () => {
    const match = twoPlayers();
    match.record(9, true);
    match.advance();
    match.record(7, true);
    expect(match.advance()).toBe("nextRound");
    expect(match.roundNumber).toBe(2);
    expect(match.active).toBe(0);
    expect(match.targetDistance).toBe(TARGET_START_DISTANCE + TARGET_STEP);
    expect(match.phase).toBe("moving");
    match.startAiming();
    expect(match.phase).toBe("aim");
  });

  it("folds points and hits into the active player's card", () => {
    const match = twoPlayers();
    match.record(8.4, true);
    match.record(-3, false);
    const robin = match.snapshot().players[0]!;
    expect(robin.score).toBe(8);
    expect(robin.hits).toBe(1);
    expect(robin.arrows).toBe(2);
    expect(robin.best).toBe(8);
    expect(robin.lastPoints).toBe(0);
    // Only the last shot of the round is kept on the card.
    expect(robin.rounds[0]).toBe(0);
    expect(match.snapshot().players[1]!.score).toBe(0);
  });

  it("finishes after every archer has shot every round", () => {
    const match = new ArcheryMatch(createRoundPlayers(["Robin", "Marian"]), 2);
    for (let shot = 0; shot < 3; shot++) {
      expect(match.advance()).not.toBe("finished");
    }
    expect(match.finished).toBe(false);
    expect(match.advance()).toBe("finished");
    expect(match.finished).toBe(true);
    expect(match.phase).toBe("finished");
  });

  it("resets the card and returns to the first round", () => {
    const match = twoPlayers();
    match.record(10, true);
    match.advance();
    match.record(5, true);
    match.advance();
    match.reset();

    expect(match.roundNumber).toBe(1);
    expect(match.active).toBe(0);
    expect(match.phase).toBe("aim");
    expect(match.targetDistance).toBe(TARGET_START_DISTANCE);
    expect(match.totalArrows).toBe(0);
    for (const player of match.snapshot().players) {
      expect(player.score).toBe(0);
      expect(player.hits).toBe(0);
      expect(player.arrows).toBe(0);
      expect(player.best).toBe(0);
      expect(player.rounds.every((points) => points === null)).toBe(true);
    }
  });
});
