// @vitest-environment node
import { describe, expect, it } from "vitest";
import { chooseVoice, type VoiceCandidate } from "./audio";

const v = (
  name: string,
  lang: string,
  extra: Partial<VoiceCandidate> = {},
): VoiceCandidate => ({
  name,
  lang,
  ...extra,
});

describe("chooseVoice", () => {
  it("prefers Google UK English Male on en-GB", () => {
    const voices = [
      v("Samantha", "en-US"),
      v("Google US English", "en-US"),
      v("Google UK English Female", "en-GB"),
      v("Google UK English Male", "en-GB"),
      v("Microsoft Susan", "en-GB"),
    ];
    expect(chooseVoice(voices)?.name).toBe("Google UK English Male");
  });

  it("prefers Daniel (English/England male)", () => {
    const voices = [
      v("Samantha", "en-US"),
      v("Daniel", "en-GB"),
      v("Serena", "en-GB"),
    ];
    expect(chooseVoice(voices)?.name).toBe("Daniel");
  });

  it("prefers Microsoft George (en-GB male)", () => {
    const voices = [
      v("Microsoft Susan - English (United Kingdom)", "en-GB"),
      v("Microsoft George - English (United Kingdom)", "en-GB"),
    ];
    expect(chooseVoice(voices)?.name).toBe(
      "Microsoft George - English (United Kingdom)",
    );
  });

  it("explicit preference wins over heuristics", () => {
    const voices = [v("Daniel", "en-GB"), v("Google UK English Male", "en-GB")];
    expect(
      chooseVoice(voices, { preferredVoice: "Google UK English Male" })?.name,
    ).toBe("Google UK English Male");
    expect(
      chooseVoice(voices, { preferredVoice: /google uk english male/i })?.name,
    ).toBe("Google UK English Male");
    expect(chooseVoice(voices, { preferredVoice: "Daniel" })?.name).toBe(
      "Daniel",
    );
  });

  it("falls back en-GB → en-GB any → English → default → anything", () => {
    expect(
      chooseVoice([
        v("Anything French", "fr-FR"),
        v("Something English", "en-US"),
      ])?.lang,
    ).toBe("en-US");
    expect(
      chooseVoice([v("Google UK English Female", "en-GB"), v("X", "fr-FR")])
        ?.name,
    ).toBe("Google UK English Female");
    expect(
      chooseVoice([v("A", "fr-FR", { default: true }), v("B", "de-DE")])?.name,
    ).toBe("A");
    expect(chooseVoice([v("Only Voice", "fr-FR")])?.name).toBe("Only Voice");
  });

  it("matches lang preference", () => {
    const voices = [v("Daniel", "en-GB"), v("Samantha", "en-US")];
    expect(
      chooseVoice(voices, { preferredVoice: "Samantha", lang: "en-US" })?.name,
    ).toBe("Samantha");
  });
});
