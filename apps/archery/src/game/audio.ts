/**
 * Tournament commentary: browser speech synthesis for an archery match.
 *
 * No sound files. Everything is lazy about autoplay: commentary spoken before
 * the first real pointer/key/touch gesture is held until it happens, and a
 * muted match stays silent until sound is asked for again. Commentary lines
 * may carry the tone annotations documented in `commentary.ts`.
 */

import {
  chooseCommentaryLine,
  formatCommentary,
  parseToneText,
  type CommentaryContext,
  type CommentaryCue,
  type SpeechSegment,
} from "./commentary";

const MUTE_KEY = "ar-archery:muted";

const readStoredMute = (): boolean => {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

const storeMute = (muted: boolean): void => {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // Private mode can refuse storage; muting still works for this session.
  }
};

/** A minimal voice shape, so selection is testable without a browser. */
export interface VoiceCandidate {
  readonly name: string;
  readonly lang: string;
  readonly voiceURI?: string;
  readonly default?: boolean;
  readonly localService?: boolean;
}

export interface VoicePreference {
  /** Exact name / voiceURI / case-insensitive substring, or regex. */
  readonly preferredVoice?: string | RegExp;
  /** Preferred language tag; default `en-GB` (English / England). */
  readonly lang?: string;
  /** Extra name patterns to prefer, ahead of the built-ins. */
  readonly preferredNames?: readonly (string | RegExp)[];
}

const EN_GB_MALE_NAMES: readonly (string | RegExp)[] = [
  /google uk english male/i,
  /microsoft (george|ryan|thomas|james|daniel|guy)/i,
  /\bdaniel\b/i, // macOS / iOS English (UK) male
  /\barthur\b/i,
  /\boliver\b/i,
  /\bgordon\b/i,
  /\bmalcolm\b/i,
  /\beddie\b/i,
  /\breed\b/i,
  /\brocko\b/i,
  /\bralph\b/i,
  /english.*united kingdom.*male/i,
  /united kingdom.*male/i,
  /en-gb.*(rjs|gba|gbb|gbd|gbf)/i,
  /\bmale\b/i,
];

const MALE_HINTS =
  /\b(male|man|men|guy|george|ryan|thomas|james|daniel|arthur|oliver|gordon|malcolm|eddie|reed|rocko|ralph)\b/i;
const FEMALE_HINTS =
  /\b(female|woman|women|girl|samantha|serena|kate|karen|moira|tessa|fiona|stephanie|victoria|susan|hazel|libby|sonia|amy|emma|joanna|salli|ivy|kimberly)\b/i;

const langOf = (voice: VoiceCandidate): string =>
  (voice.lang || "").replace(/_/g, "-").toLowerCase();

const patternMatch = (value: string, pattern: string | RegExp): boolean => {
  if (pattern instanceof RegExp) {
    pattern.lastIndex = 0;
    return pattern.test(value);
  }
  const needle = pattern.toLowerCase();
  return value.toLowerCase().includes(needle) || value.toLowerCase() === needle;
};

const voiceMatches = (
  voice: VoiceCandidate,
  pattern: string | RegExp,
): boolean =>
  patternMatch(voice.name, pattern) ||
  (voice.voiceURI !== undefined && patternMatch(voice.voiceURI, pattern));

/**
 * Choose the best voice. Preference order:
 * 1. explicitly preferred voice (name / voiceURI / regex / substring);
 * 2. English (England) `en-GB`, male-named voice (Daniel, Google UK English
 *    Male, Microsoft George, …);
 * 3. `en-GB` voice;
 * 4. English male-named; 5. any English; 6. system default; 7. anything.
 * Browsers don't expose gender, so male-ness is inferred from voice names.
 */
export const chooseVoice = (
  voices: readonly VoiceCandidate[],
  preference: VoicePreference = {},
): VoiceCandidate | undefined => {
  if (voices.length === 0) return undefined;

  const preferredNames = [
    ...(preference.preferredNames ?? []),
    ...EN_GB_MALE_NAMES,
  ];
  const preferredLang = (preference.lang ?? "en-GB")
    .replace(/_/g, "-")
    .toLowerCase();

  const scored = voices.map((voice, index) => {
    let score = 0;
    const lang = langOf(voice);
    const name = voice.name || "";

    if (
      preference.preferredVoice !== undefined &&
      voiceMatches(voice, preference.preferredVoice)
    ) {
      score += 1000;
    }
    for (const pattern of preferredNames) {
      if (patternMatch(name, pattern)) {
        score += 60;
        break;
      }
    }
    if (MALE_HINTS.test(name)) score += 25;
    if (FEMALE_HINTS.test(name)) score -= 30;

    if (preferredLang !== "" && lang === preferredLang) score += 50;
    if (preferredLang.startsWith("en") && lang === "en-gb") score += 35;
    if (lang.startsWith("en")) score += 15;
    if (preferredLang !== "" && lang.startsWith(preferredLang.split("-")[0]!))
      score += 5;

    if (voice.default === true) score += 3;
    if (voice.localService === true) score += 1;

    return { voice, score, index };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored[0]?.voice;
};

const pickVoice = (
  preference: VoicePreference = {},
): SpeechSynthesisVoice | undefined => {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return undefined;
  }
  const voices = window.speechSynthesis.getVoices();
  return chooseVoice(voices, preference) as SpeechSynthesisVoice | undefined;
};

const VOICE_KEY = "ar-archery:voice";
const LANG_KEY = "ar-archery:voice-lang";

const readStoredVoice = (): string | undefined => {
  try {
    return window.localStorage.getItem(VOICE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
};

const readStoredLang = (): string | undefined => {
  try {
    return window.localStorage.getItem(LANG_KEY) ?? undefined;
  } catch {
    return undefined;
  }
};

const storeVoice = (voiceName: string | undefined): void => {
  try {
    if (voiceName === undefined || voiceName === "") {
      window.localStorage.removeItem(VOICE_KEY);
    } else {
      window.localStorage.setItem(VOICE_KEY, voiceName);
    }
  } catch {
    // Private mode can refuse storage; session preference still applies.
  }
};

export interface TournamentAudioOptions {
  /** Preferred voice name / voiceURI / regex. */
  readonly preferredVoice?: string | RegExp;
  /** Preferred language; default `en-GB` (English / England). */
  readonly lang?: string;
}

export class TournamentAudio {
  private muted = false;
  private unlocked = false;
  private speechToken = 0;
  private preferredVoice?: string | RegExp;
  private preferredLang: string;
  private pendingCommentary:
    { cue: CommentaryCue; context: CommentaryContext } | undefined;
  private readonly lastLine = new Map<CommentaryCue, string>();

  /**
   * Primes speech. Browsers only allow speech inside a user gesture; the
   * Start button calls this directly. One-shot listeners also unlock on the
   * first pointer/key/touch anywhere.
   */
  readonly unlock = (): void => {
    if (this.unlocked) return;
    this.unlocked = true;
    if (
      !this.muted &&
      typeof window !== "undefined" &&
      "speechSynthesis" in window
    ) {
      // Some browsers only allow speech after one utterance created inside a
      // gesture. A silent primer satisfies that check.
      const primer = new SpeechSynthesisUtterance(" ");
      primer.volume = 0;
      window.speechSynthesis.speak(primer);
    }
    const pending = this.pendingCommentary;
    this.pendingCommentary = undefined;
    if (pending !== undefined) this.commentary(pending.cue, pending.context);
  };

  private readonly onVoicesChanged = (): void => {};

  constructor(options: TournamentAudioOptions = {}) {
    this.muted = typeof window === "undefined" ? false : readStoredMute();
    this.preferredLang =
      options.lang ??
      (typeof window === "undefined" ? undefined : readStoredLang()) ??
      "en-GB";
    if (options.preferredVoice !== undefined) {
      this.preferredVoice = options.preferredVoice;
    } else if (typeof window !== "undefined") {
      this.preferredVoice = readStoredVoice();
    } else {
      this.preferredVoice = undefined;
    }

    if (typeof window !== "undefined") {
      window.addEventListener("pointerdown", this.unlock, {
        capture: true,
        once: true,
      });
      window.addEventListener("keydown", this.unlock, {
        capture: true,
        once: true,
      });
      window.addEventListener("touchstart", this.unlock, {
        capture: true,
        once: true,
      });
      if ("speechSynthesis" in window) {
        window.speechSynthesis.addEventListener(
          "voiceschanged",
          this.onVoicesChanged,
        );
      }
    }
  }

  /** Choose a preferred voice by name / voiceURI / regex; `undefined` resets. */
  setPreferredVoice(voice: string | RegExp | undefined): void {
    this.preferredVoice = voice;
    if (typeof voice === "string" || voice === undefined) storeVoice(voice);
  }

  /** Preferred language tag; default `en-GB`. */
  setPreferredLang(lang: string | undefined): void {
    this.preferredLang = lang ?? "en-GB";
    try {
      if (typeof window !== "undefined") {
        if (lang === undefined || lang === "")
          window.localStorage.removeItem(LANG_KEY);
        else window.localStorage.setItem(LANG_KEY, lang);
      }
    } catch {
      // session-only
    }
  }

  /** List voices the platform offers, for a picker. */
  listVoices(): SpeechSynthesisVoice[] {
    if (typeof window === "undefined" || !("speechSynthesis" in window))
      return [];
    return window.speechSynthesis.getVoices();
  }

  get preferredVoiceName(): string {
    return typeof this.preferredVoice === "string" ? this.preferredVoice : "";
  }

  get preferredVoiceLang(): string {
    return this.preferredLang;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (typeof window !== "undefined") storeMute(muted);
    if (muted) {
      this.cancelSpeech();
      this.pendingCommentary = undefined;
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Speaks one scripted tournament commentary cue. */
  commentary(cue: CommentaryCue, context: CommentaryContext = {}): void {
    if (this.muted || typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) return;
    if (!this.unlocked) {
      this.pendingCommentary = { cue, context };
      return;
    }

    const previous = this.lastLine.get(cue);
    const line = chooseCommentaryLine(cue, previous);
    this.lastLine.set(cue, line);
    this.speak(parseToneText(formatCommentary(line, context)));
  }

  dispose(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", this.unlock, { capture: true });
      window.removeEventListener("keydown", this.unlock, { capture: true });
      window.removeEventListener("touchstart", this.unlock, { capture: true });
      if ("speechSynthesis" in window) {
        window.speechSynthesis.removeEventListener(
          "voiceschanged",
          this.onVoicesChanged,
        );
      }
    }
    this.cancelSpeech();
  }

  private speak(segments: readonly SpeechSegment[]): void {
    if (segments.length === 0 || this.muted) return;
    this.speechToken += 1;
    const token = this.speechToken;
    const synthesis = window.speechSynthesis;
    synthesis.cancel();

    const speakAt = (index: number): void => {
      if (token !== this.speechToken || this.muted) return;
      const segment = segments[index];
      if (segment === undefined) return;
      const utterance = new SpeechSynthesisUtterance(segment.text);
      const preferredVoice = segment.voice ?? this.preferredVoice;
      const lang = segment.lang ?? this.preferredLang;
      const voice = pickVoice({
        preferredVoice,
        lang,
      });
      if (voice !== undefined) utterance.voice = voice;
      utterance.lang = lang || voice?.lang || "en-GB";
      utterance.pitch = segment.pitch;
      utterance.rate = segment.rate;
      utterance.volume = segment.volume;
      utterance.onend = () => {
        if (token !== this.speechToken || this.muted) return;
        if (segment.pause > 0) {
          window.setTimeout(() => speakAt(index + 1), segment.pause);
        } else {
          speakAt(index + 1);
        }
      };
      utterance.onerror = () => {
        if (token === this.speechToken && !this.muted) speakAt(index + 1);
      };
      synthesis.speak(utterance);
    };
    speakAt(0);
  }

  private cancelSpeech(): void {
    this.speechToken += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }
}
