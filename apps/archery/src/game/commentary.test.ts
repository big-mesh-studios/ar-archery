// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  chooseCommentaryLine,
  commentaryLineCount,
  formatCommentary,
  parseToneText,
  scoreCue,
  type CommentaryCue,
} from "./commentary";

describe("parseToneText", () => {
  it("splits utterances and reads annotations", () => {
    const segments = parseToneText(
      "[[pitch=1.2 rate=1.05 volume=0.8 pause=150]]Gold, gold!|That's a ten.",
    );
    expect(segments.length).toBe(2);
    expect(segments[0]!.text).toBe("Gold, gold!");
    expect(segments[0]!.pitch).toBeCloseTo(1.2);
    expect(segments[0]!.rate).toBeCloseTo(1.05);
    expect(segments[0]!.volume).toBeCloseTo(0.8);
    expect(segments[0]!.pause).toBe(150);
    expect(segments[1]!.text).toBe("That's a ten.");
  });

  it("clamps values + ignores unknown annotations", () => {
    const segments = parseToneText("[[pitch=99 speed=4]]Hello");
    expect(segments[0]!.pitch).toBe(2);
    expect(segments[0]!.rate).toBe(1);
  });
});

describe("formatCommentary", () => {
  it("substitutes context keys", () => {
    expect(
      formatCommentary("{player} scored {points}; {arrowsLeft} left.", {
        player: "Alex",
        points: 10,
        arrowsLeft: 3,
      }),
    ).toBe("Alex scored 10; 3 left.");
  });
});

describe("scoreCue", () => {
  it("maps points to scoreN cues clamped 0…10", () => {
    expect(scoreCue(0)).toBe("score0");
    expect(scoreCue(7)).toBe("score7");
    expect(scoreCue(10)).toBe("score10");
    expect(scoreCue(99)).toBe("score10");
    expect(scoreCue(-1)).toBe("score0");
  });
});

describe("tournament commentary coverage", () => {
  const cues: CommentaryCue[] = [
    "matchStart",
    "archerReady",
    "nock",
    "draw",
    "release",
    "score0",
    "score1",
    "score2",
    "score3",
    "score4",
    "score5",
    "score6",
    "score7",
    "score8",
    "score9",
    "score10",
    "newBest",
    "matchOver",
  ];

  it("every cue has at least one line; scoring cues have several", () => {
    for (const cue of cues) expect(commentaryLineCount(cue)).toBeGreaterThan(0);
    for (let n = 0; n <= 10; n++) {
      expect(commentaryLineCount(`score${n}` as CommentaryCue)).toBeGreaterThan(
        0,
      );
    }
    expect(commentaryLineCount("score10")).toBeGreaterThan(2);
  });

  it("picks a line avoiding the previous when possible", () => {
    const first = chooseCommentaryLine("score10", undefined, () => 0.99);
    const second = chooseCommentaryLine("score10", first, () => 0.99);
    expect(second).not.toBe(first);
  });
});

describe("voice + lang annotations", () => {
  it("parses quoted voice + lang", () => {
    const segments = parseToneText(
      '[[pitch=1.1 voice="Google UK English Male" lang=en-GB]]Gold, gold!',
    );
    expect(segments[0]!.voice).toBe("Google UK English Male");
    expect(segments[0]!.lang).toBe("en-GB");
    expect(segments[0]!.pitch).toBeCloseTo(1.1);
  });

  it("parses single-word voice", () => {
    const segments = parseToneText("[[voice=Daniel]]Hello");
    expect(segments[0]!.voice).toBe("Daniel");
  });
});
