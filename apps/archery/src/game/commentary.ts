/**
 * Archery-tournament commentary script and its tiny tone-annotation language.
 *
 * Browser speech synthesis does not agree on SSML: Chrome reads some tags,
 * Firefox ignores most of them, and either way a stray `<prosody>` is often
 * spoken aloud. Instead, each phrase carries its own annotation and the game
 * speaks the phrases as separate utterances:
 *
 *     "[[pitch=1.18 rate=1.06]]Gold, gold, gold!|That's a perfect ten."
 *
 * `|` starts a new utterance, and `[[key=value ...]]` sets its pitch, rate,
 * volume and the pause after it. Same shape as Fairway Mirage's commentary,
 * retuned for a tournament range.
 */

export interface SpeechSegment {
  readonly text: string;
  readonly pitch: number;
  readonly rate: number;
  readonly volume: number;
  /** Milliseconds to wait before the next segment. */
  readonly pause: number;
  /** Preferred voice name / voiceURI for this segment, if annotated. */
  readonly voice?: string;
  /** Preferred language tag (e.g. `en-GB`) for this segment, if annotated. */
  readonly lang?: string;
}

export interface CommentaryContext {
  readonly player?: string;
  readonly arrowNumber?: number;
  readonly arrowsLeft?: number;
  readonly score?: number;
  readonly best?: number;
  readonly points?: number;
  readonly accuracy?: number;
  readonly match?: number;
  readonly target?: string;
  readonly impactDistance?: number;
  readonly impactMm?: number;
}

/** Cues fired across a tournament round. `score0`…`score10` per arrow. */
export type CommentaryCue =
  | "matchStart"
  | "archerReady"
  | "nock"
  | "draw"
  | "release"
  | "score0"
  | "score1"
  | "score2"
  | "score3"
  | "score4"
  | "score5"
  | "score6"
  | "score7"
  | "score8"
  | "score9"
  | "score10"
  | "arrowOnArrow"
  | "newBest"
  | "matchOver";

const DEFAULT_SPEECH: Omit<SpeechSegment, "text"> = {
  pitch: 0.96,
  rate: 1,
  volume: 0.92,
  pause: 0,
};

const LINES: Record<CommentaryCue, readonly string[]> = {
  matchStart: [
    "[[pitch=1.05 rate=1.02]]Welcome to the archery tournament!|[[pitch=0.98]]{player} takes the first place on the line.",
    "The range is set.|[[pitch=1.04]]{player} takes aim.",
    "[[pitch=1.02]]Ladies and gentlemen, welcome.|{player} leads off.",
    "Good afternoon.|[[pitch=1.02]]{player} to shoot.",
  ],
  archerReady: [
    "{player} steps up.|[[pitch=0.96]]{arrowsLeft} arrows remaining.",
    "[[pitch=1.02]]{player} nocks an arrow.|On the line.",
    "[[pitch=1.0]]{player} ready.|Arrow {arrowNumber}.",
    "The archer is ready.|[[pitch=0.98]]{player}, arrow {arrowNumber}.",
    "[[pitch=1.02]]{player} at the shooting line.|[[pitch=0.96]]{arrowsLeft} arrows left.",
  ],
  nock: ["[[pitch=1.0]]Nocked.", "Arrow nocked.", "[[pitch=1.02]]On the line."],
  draw: [
    "[[pitch=1.06]]Full draw.",
    "[[pitch=1.04]]Full draw. Sights set.",
    "[[pitch=1.02]]Anchoring.",
    "[[pitch=1.08]]Drawing back.",
  ],
  release: [
    "[[pitch=1.04 rate=1.02]]And... away!",
    "[[pitch=1.02]]Arrow away.",
    "[[pitch=1.06 rate=1.04]]Flying arrow!",
    "[[pitch=1.0]]Released.",
    "[[pitch=1.05]]Smooth release.",
  ],
  score0: [
    "[[pitch=0.86 rate=0.92]]That's a miss.|[[pitch=0.9]]No score.",
    "[[pitch=0.84 rate=0.9]]Oh, that one went wide.|Zero.",
    "[[pitch=0.88]]Not on the target.|[[pitch=0.9]]No points.",
    "[[pitch=0.86]]The arrow finds grass.|[[pitch=0.92]]A big fat zero.",
    "[[pitch=0.84 rate=0.9]]Unlucky.|No score.",
    "[[pitch=0.88]]He shoots, he scores nothing!|[[pitch=0.9]]A goose egg.",
  ],
  score1: [
    "[[pitch=0.92]]One.|Outer white.",
    "[[pitch=0.94]]One point.",
    "[[pitch=0.92]]Just one!|Outer ring.",
    "[[pitch=0.9 rate=0.94]]That'll have to do.|One.",
    "[[pitch=0.94]]One point, just inside.",
  ],
  score2: [
    "[[pitch=0.98]]Two.|[[pitch=0.96]]White ring.",
    "[[pitch=1.0]]Two points.",
    "[[pitch=0.98]]Two! Snatched.",
    "[[pitch=0.96]]Second ring.|Two.",
  ],
  score3: [
    "[[pitch=1.0]]Three!|[[pitch=0.98]]Outer black.",
    "[[pitch=1.02]]Three points.",
    "[[pitch=1.0]]Three! On the black.",
    "[[pitch=0.98]]Hold on... three!",
  ],
  score4: [
    "[[pitch=1.04]]Four!|[[pitch=1.0]]Black ring.",
    "[[pitch=1.04]]Four points.",
    "[[pitch=1.02]]Four! Solid shooting.",
  ],
  score5: [
    "[[pitch=1.06]]Five!|[[pitch=1.02]]Outer blue.",
    "[[pitch=1.06]]Five points.",
    "[[pitch=1.04]]Five! Halfway to gold.",
    "[[pitch=1.04]]That's a five.",
  ],
  score6: [
    "[[pitch=1.08]]Six!|[[pitch=1.04]]Blue ring.",
    "[[pitch=1.08]]Six points.",
    "[[pitch=1.06]]Six! Nice shooting.",
  ],
  score7: [
    "[[pitch=1.1]]Seven!|[[pitch=1.05]]Outer red.",
    "[[pitch=1.1]]Seven points.",
    "[[pitch=1.08]]Seven! Red city.",
    "[[pitch=1.08]]That's a seven!",
  ],
  score8: [
    "[[pitch=1.12]]Eight!|[[pitch=1.06]]Red ring.",
    "[[pitch=1.12]]Eight points.",
    "[[pitch=1.1]]Eight! Superb.",
  ],
  score9: [
    "[[pitch=1.16 rate=1.04]]Nine!|[[pitch=1.08]]Inner gold!",
    "[[pitch=1.14]]Nine points!",
    "[[pitch=1.14 rate=1.04]]Oh, so close.|Nine!",
    "[[pitch=1.16]]Nine! Only one short of perfection.",
  ],
  arrowOnArrow: [
    "[[pitch=1.14 rate=1.04]]Split arrow!|Another arrow knocked out.",
    "[[pitch=1.1]]An arrow on an arrow!|Knocked apart.",
    "[[pitch=1.16]]Robin Hood!|[[pitch=1.02]]Well... arrow in arrow.",
    "[[pitch=1.12]]Directly onto another arrow.|Split in two.",
  ],
  score10: [
    "[[pitch=1.24 rate=1.08]]Gold, gold, gold!|That's a perfect ten!",
    "[[pitch=1.2 rate=1.06]]An X!|[[pitch=1.1]]Right through the spider!",
    "[[pitch=1.22]]That's a ten!|[[pitch=1.08]]Perfect shooting.",
    "[[pitch=1.24]]Bullseye!|[[pitch=1.1]]Ten points!",
    "[[pitch=1.2 rate=1.05]]He has found the middle!|Ten!",
    "[[pitch=1.22]]Clean bullseye.|Gold for {player}.",
  ],
  newBest: [
    "[[pitch=1.1 rate=1.02]]That's a new personal best!|{best} points.",
    "[[pitch=1.08]]Best round yet.",
    "[[pitch=1.12]]{player} raises the bar.",
  ],
  matchOver: [
    "[[pitch=1.08 rate=1.0]]That's the end of the round.|Final score: {score}.",
    "[[pitch=1.05]]Final arrow.|{player} finishes with {score}.",
    "[[pitch=1.06]]Round complete.|[[pitch=0.98]]{score} points. {accuracy} percent accuracy.",
    "[[pitch=1.04]]Match complete.|[[pitch=0.98]]Congratulations, {player}.",
  ],
};

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

/** `scoreN` cue for an arrow worth `points`, clamped to 0…10. */
export const scoreCue = (points: number): CommentaryCue =>
  `score${Math.max(0, Math.min(10, Math.round(points)))}` as CommentaryCue;

/**
 * Parses annotation markup into timed speech segments. Numeric keys clamp;
 * unknown annotations are ignored; `voice="…"` / `lang=…` pick a voice.
 */
export const parseToneText = (text: string): SpeechSegment[] =>
  text
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      let payload = part;
      const segment: {
        -readonly [K in keyof SpeechSegment]: SpeechSegment[K];
      } = {
        ...DEFAULT_SPEECH,
        text: "",
      };
      const annotation = /^\[\[([^\]]*)\]\]\s*/.exec(payload);
      if (annotation !== null) {
        payload = payload.slice(annotation[0].length).trim();
        const body = annotation[1]!;

        // String-valued voice + lang annotations. `voice="Google UK English Male"`.
        const voiceMatch = /(?:^|[\s,])voice=("[^"]+"|'[^']+'|[^\s,]+)/.exec(
          body,
        );
        if (voiceMatch !== null) segment.voice = stripQuotes(voiceMatch[1]!);
        const langMatch = /(?:^|[\s,])lang=("[^"]+"|'[^']+'|[^\s,]+)/.exec(
          body,
        );
        if (langMatch !== null) segment.lang = stripQuotes(langMatch[1]!);

        for (const token of body.split(/[\s,]+/)) {
          const [key, raw] = token.split("=");
          if (key === "voice" || key === "lang") continue;
          const value = Number(raw);
          if (!Number.isFinite(value)) continue;
          switch (key) {
            case "pitch":
              segment.pitch = clamp(value, 0.5, 2);
              break;
            case "rate":
              segment.rate = clamp(value, 0.5, 2);
              break;
            case "volume":
              segment.volume = clamp(value, 0, 1);
              break;
            case "pause":
              segment.pause = clamp(value, 0, 2000);
              break;
          }
        }
      }
      return { ...segment, text: payload };
    })
    .filter((segment) => segment.text.length > 0);

const stripQuotes = (value: string): string =>
  value.length >= 2 &&
  ((value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'")))
    ? value.slice(1, -1)
    : value;

export const formatCommentary = (
  template: string,
  context: CommentaryContext,
): string =>
  template
    .replace(/\{(\w+)\}/g, (_match, key: string) => {
      const value = context[key as keyof CommentaryContext];
      return value === undefined ? "" : String(value);
    })
    .replace(/\s{2,}/g, " ")
    .trim();

/**
 * Picks a line for a cue, avoiding the immediately previous line when there is
 * more than one choice. The random source is injectable for tests.
 */
export const chooseCommentaryLine = (
  cue: CommentaryCue,
  previous?: string,
  random: () => number = Math.random,
): string => {
  const lines = LINES[cue];
  const choices =
    previous !== undefined && lines.length > 1
      ? lines.filter((line) => line !== previous)
      : lines;
  const index = Math.min(
    choices.length - 1,
    Math.max(0, Math.floor(random() * choices.length)),
  );
  return choices[index]!;
};

export const commentaryLineCount = (cue: CommentaryCue): number =>
  LINES[cue].length;
