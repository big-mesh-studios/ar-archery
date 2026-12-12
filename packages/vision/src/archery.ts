/**
 * Archery gesture extraction: a drawn bow release, from MediaPipe pose.
 *
 * A right-handed archer holds the bow in the left hand and draws the string
 * back with the right. MediaPipe gives 33 body joints; we watch the distance
 * between the two wrists, normalised by shoulder width. At address the wrists
 * are close; drawing pulls the draw hand back; release lets it snap forward.
 *
 * Robustness notes: low-confidence frames are ignored (a dropped sample never
 * fires a release); a short `DRAW_START` threshold filters casual motion; a
 * release is emitted when a genuinely drawn arrow starts snapping back, with
 * power from how far back the draw went.
 */

import { LEFT_WRIST, RIGHT_WRIST } from "./pose";
import type { PoseLandmark } from "./types";

export const LEFT_SHOULDER = 11;
export const RIGHT_SHOULDER = 12;
// `LEFT_WRIST` (15, bow hand) + `RIGHT_WRIST` (16, draw hand) come from `pose`.

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const visible = (
  landmark: PoseLandmark | undefined,
  minVisibility = 0.3,
): landmark is PoseLandmark =>
  landmark !== undefined &&
  Number.isFinite(landmark.x) &&
  Number.isFinite(landmark.y) &&
  (landmark.visibility ?? 1) >= minVisibility;

const dist2 = (a: PoseLandmark, b: PoseLandmark): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** Arm span proxy: shoulder width in normalised image units. */
export const shoulderWidth = (
  landmarks: readonly PoseLandmark[],
): number | undefined => {
  const left = landmarks[LEFT_SHOULDER];
  const right = landmarks[RIGHT_SHOULDER];
  if (!visible(left) || !visible(right)) return undefined;
  const width = dist2(left, right);
  return width > 1e-4 ? width : undefined;
};

/**
 * Normalised draw, 0…1: `(wristDistance − resting) / (fullDraw − resting)`.
 * `resting` ≈ shoulderWidth·0.3, `fullDraw` ≈ shoulderWidth·1.05.
 */
export const drawAmountFromLandmarks = (
  landmarks: readonly PoseLandmark[],
): number | undefined => {
  if (landmarks.length < 33) return undefined;
  const width = shoulderWidth(landmarks);
  if (width === undefined) return undefined;
  const leftWrist = landmarks[LEFT_WRIST];
  const rightWrist = landmarks[RIGHT_WRIST];
  if (!visible(leftWrist, 0.35) || !visible(rightWrist, 0.35)) return undefined;

  const wristDistance = dist2(leftWrist, rightWrist);
  const resting = width * 0.3;
  const fullDraw = width * 1.05;
  if (fullDraw <= resting) return undefined;
  return clamp((wristDistance - resting) / (fullDraw - resting), 0, 1);
};

export interface ReleaseEvent {
  /** 0…1 draw power. */
  readonly power: number;
  /** Milliseconds. */
  readonly t: number;
}

/** Innermost draw needed before a snap-back counts as a shot. */
export const MIN_RELEASE_DRAW = 0.25;
/** Draw fraction at which we consider the bow drawing. */
export const DRAW_START = 0.14;
/** Snap-back drop from the maximum that counts as a release. */
export const RELEASE_DROP = 0.18;
/** Draw below which we consider the string returned. */
export const RELEASE_LOW = 0.12;

export class DrawReleaseRecorder {
  private phase: "idle" | "drawing" = "idle";
  private maxDraw = 0;
  private lastSeen = 0;

  get state(): "idle" | "drawing" {
    return this.phase;
  }

  /** Current draw, 0…1 (0 when not drawing). */
  get draw(): number {
    return this.phase === "drawing" ? this.maxDraw : 0;
  }

  reset(): void {
    this.phase = "idle";
    this.maxDraw = 0;
  }

  /** Call when no sample arrives for a while. */
  tick(now: number): void {
    if (this.phase === "drawing" && now - this.lastSeen > 1500) this.reset();
  }

  /** Feed a normalised draw reading (or undefined when unreadable). */
  feed(drawAmount: number | undefined, t: number): ReleaseEvent | undefined {
    if (drawAmount === undefined) return undefined; // never fire on lost frames
    this.lastSeen = t;
    const draw = clamp(drawAmount, 0, 1);

    if (this.phase === "idle") {
      if (draw >= DRAW_START) {
        this.phase = "drawing";
        this.maxDraw = draw;
      }
      return undefined;
    }

    // drawing
    this.maxDraw = Math.max(this.maxDraw, draw);
    if (this.maxDraw < MIN_RELEASE_DRAW) {
      // Not drawn back far enough; a return to rest resets.
      if (draw < DRAW_START) this.reset();
      return undefined;
    }

    const snappedBack = draw < this.maxDraw - RELEASE_DROP;
    const released = draw < RELEASE_LOW;
    if (snappedBack || released) {
      const power = clamp(this.maxDraw, 0.15, 1);
      this.reset();
      return { power, t };
    }

    return undefined;
  }

  /** Synthetic full pipeline for the keyboard/touch/auto demo + tests. */
  simulateRelease(power = 0.82, start = 0): ReleaseEvent[] {
    const p = clamp(power, 0.15, 1);
    const full = p * 0.9; // maxDraw reached
    const samples = [
      0,
      0.1,
      0.25,
      0.45,
      0.6,
      full * 0.8,
      full,
      full * 0.5,
      p * 0.1,
      0,
    ];
    // Convert sampled draw series through the recorder.
    const out: ReleaseEvent[] = [];
    let t = start;
    for (const s of samples) {
      t += 100;
      const event = this.feed(s, t);
      if (event !== undefined) out.push(event);
    }
    return out;
  }
}

/** A synthetic draw-and-release for demos + tests, shaped like real samples. */
export const simulatedDrawRelease = (
  startMs: number,
  power = 0.82,
): { draw: number; t: number }[] => {
  const p = clamp(power, 0.15, 1);
  const samples: { draw: number; t: number }[] = [];
  const push = (draw: number, t: number): void => {
    samples.push({ draw, t: startMs + t });
  };
  push(0, 0);
  for (let i = 1; i <= 6; i++) push((p * i) / 6, i * 100);
  push(p * 0.55, 750);
  push(p * 0.2, 850);
  push(0, 950);
  return samples;
};

/* ------------------------------------------------------------------ */
/* Pose-derived aiming                                                 */
/* ------------------------------------------------------------------ */

export const NOSE = 0;

export interface PoseAimReading {
  /** Horizontal aim offset, −1…1 (relative to a calibrated neutral). */
  readonly yawOffset: number;
  /** Vertical aim offset, −1…1 (relative to calibrated neutral). */
  readonly pitchOffset: number;
  /** 0…1 tracking confidence. */
  readonly confidence: number;
}

export interface RawPoseAimSignals {
  /** Head displacement relative to shoulder midline, in shoulder widths. */
  readonly headOffset: number;
  /** Shoulder line tilt, radians. */
  readonly shoulderRoll: number;
  /** Bow-arm (left) elevation, in shoulder widths; positive is arm raised. */
  readonly bowArmElevation: number;
  /** Shoulder width in normalised image units. */
  readonly shoulderSpan: number;
  readonly confidence: number;
}

const confidenceOf = (landmark: PoseLandmark | undefined): number =>
  clamp(landmark?.visibility ?? 1, 0, 1);

/** Pull raw aiming signals from 33 MediaPipe landmarks. */
export const rawPoseAimSignals = (
  landmarks: readonly PoseLandmark[],
  mirrorX = true,
): RawPoseAimSignals | undefined => {
  if (landmarks.length < 33) return undefined;
  const nose = landmarks[NOSE];
  const leftShoulder = landmarks[LEFT_SHOULDER];
  const rightShoulder = landmarks[RIGHT_SHOULDER];
  const leftWrist = landmarks[LEFT_WRIST];
  if (!visible(nose, 0.3)) return undefined;
  if (!visible(leftShoulder, 0.3) || !visible(rightShoulder, 0.3))
    return undefined;
  if (!visible(leftWrist, 0.3)) return undefined;

  const shoulderSpan = dist2(leftShoulder, rightShoulder);
  if (shoulderSpan < 1e-4) return undefined;

  const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
  const rawHeadOffset = (nose.x - shoulderMidX) / shoulderSpan;
  const headOffset = mirrorX ? -rawHeadOffset : rawHeadOffset;
  const shoulderRoll = Math.atan2(
    rightShoulder.y - leftShoulder.y,
    rightShoulder.x - leftShoulder.x,
  );
  const bowArmElevation = (leftShoulder.y - leftWrist.y) / shoulderSpan;

  const confidence =
    (confidenceOf(nose) +
      confidenceOf(leftShoulder) +
      confidenceOf(rightShoulder) +
      confidenceOf(leftWrist)) /
    4;

  return {
    headOffset: clamp(headOffset, -1.5, 1.5),
    shoulderRoll,
    bowArmElevation: clamp(bowArmElevation, -1.5, 1.5),
    shoulderSpan,
    confidence,
  };
};

/** Convert raw signals into calibrated aim offsets. */
export class PoseAimCalibrator {
  private neutral: RawPoseAimSignals | undefined;

  get calibrated(): boolean {
    return this.neutral !== undefined;
  }

  reset(): void {
    this.neutral = undefined;
  }

  calibrate(landmarks: readonly PoseLandmark[]): boolean {
    const raw = rawPoseAimSignals(landmarks);
    if (raw === undefined || raw.confidence < 0.4) return false;
    this.neutral = raw;
    return true;
  }

  /** Read current pose aim, auto-calibrating on the first confident frame. */
  read(landmarks: readonly PoseLandmark[]): PoseAimReading | undefined {
    const raw = rawPoseAimSignals(landmarks);
    if (raw === undefined) return undefined;
    if (this.neutral === undefined) {
      if (raw.confidence >= 0.4) this.neutral = raw;
      return { yawOffset: 0, pitchOffset: 0, confidence: raw.confidence };
    }
    const n = this.neutral;

    const yawRaw =
      (raw.headOffset - n.headOffset) * 0.85 +
      (raw.shoulderRoll - n.shoulderRoll) * 0.3;
    const pitchRaw = raw.bowArmElevation - n.bowArmElevation;

    return {
      yawOffset: clamp(yawRaw, -1, 1),
      pitchOffset: clamp(pitchRaw, -1, 1),
      confidence: raw.confidence,
    };
  }
}

/** Convenience one-shot read without persistent calibration. */
export const poseAimFromLandmarks = (
  landmarks: readonly PoseLandmark[],
): PoseAimReading | undefined => {
  const raw = rawPoseAimSignals(landmarks);
  if (raw === undefined) return undefined;
  // Uncalibrated: map raw signals into small offsets.
  return {
    yawOffset: clamp(raw.headOffset * 0.6 + raw.shoulderRoll * 0.2, -1, 1),
    pitchOffset: clamp(raw.bowArmElevation - 0.9, -1, 1),
    confidence: raw.confidence,
  };
};
