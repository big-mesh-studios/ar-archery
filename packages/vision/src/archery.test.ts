// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DrawReleaseRecorder,
  PoseAimCalibrator,
  drawAmountFromLandmarks,
  rawPoseAimSignals,
  type PoseAimReading,
} from "./archery";
import type { PoseLandmark } from "./types";

describe("DrawReleaseRecorder", () => {
  it("emits a release after a drawn snap-back", () => {
    const recorder = new DrawReleaseRecorder();
    let event: { power: number; t: number } | undefined;
    const series = [0, 0.1, 0.3, 0.55, 0.8, 0.65, 0.1, 0];
    let t = 0;
    for (const draw of series) {
      t += 100;
      const result = recorder.feed(draw, t);
      if (result !== undefined) event = result;
    }
    expect(event).toBeDefined();
    expect(event!.power).toBeGreaterThan(0.5);
    expect(event!.power).toBeLessThanOrEqual(1);
  });

  it("ignores a shallow wobble", () => {
    const recorder = new DrawReleaseRecorder();
    let fired = false;
    let t = 0;
    for (const draw of [0, 0.1, 0.15, 0.1, 0, 0.12, 0.05, 0]) {
      t += 100;
      if (recorder.feed(draw, t) !== undefined) fired = true;
    }
    expect(fired).toBe(false);
  });

  it("never fires on lost frames", () => {
    const recorder = new DrawReleaseRecorder();
    recorder.feed(0.8, 100);
    expect(recorder.feed(undefined, 200)).toBeUndefined();
    expect(recorder.feed(undefined, 300)).toBeUndefined();
  });

  it("simulateRelease runs the pipeline", () => {
    const recorder = new DrawReleaseRecorder();
    const events = recorder.simulateRelease(0.8);
    expect(events.length).toBe(1);
    expect(events[0]!.power).toBeGreaterThan(0.3);
  });
});

describe("drawAmountFromLandmarks", () => {
  const lm = (x: number, y: number, visibility = 1): PoseLandmark => ({
    x,
    y,
    visibility,
  });

  const base = (wristDistance: number): PoseLandmark[] => {
    const points: PoseLandmark[] = Array.from({ length: 33 }, () =>
      lm(0.5, 0.5),
    );
    points[11] = lm(0.4, 0.5); // left shoulder
    points[12] = lm(0.6, 0.5); // right shoulder
    points[15] = lm(0.4 + wristDistance / 2, 0.5); // left wrist...
    points[16] = lm(0.4 - wristDistance / 2 + 0.2, 0.5); // hmm
    // Simpler: place wrists symmetrically around centre separated by `wristDistance`
    points[15] = lm(0.5 - wristDistance / 2, 0.5);
    points[16] = lm(0.5 + wristDistance / 2, 0.5);
    return points;
  };

  it("reads wrist separation normalised by shoulder width", () => {
    const resting = drawAmountFromLandmarks(base(0.1))!;
    const drawn = drawAmountFromLandmarks(base(0.35))!;
    expect(drawn).toBeGreaterThan(resting);
    expect(drawn).toBeGreaterThan(0.3);
  });

  it("returns undefined when wrists are not confidently visible", () => {
    const points = base(0.3);
    points[15] = lm(0.3, 0.5, 0.1);
    expect(drawAmountFromLandmarks(points)).toBeUndefined();
  });
});

describe("PoseAimCalibrator", () => {
  const lm = (x: number, y: number, visibility = 1): PoseLandmark => ({
    x,
    y,
    visibility,
  });

  const pose = (opts: {
    noseX?: number;
    noseY?: number;
    shoulderRoll?: number;
    leftWristY?: number;
  }): PoseLandmark[] => {
    const points: PoseLandmark[] = Array.from({ length: 33 }, () =>
      lm(0.5, 0.5),
    );
    const roll = opts.shoulderRoll ?? 0;
    points[0] = lm(opts.noseX ?? 0.5, opts.noseY ?? 0.3); // nose
    points[11] = lm(0.4 - Math.cos(roll) * 0.1, 0.5 - Math.sin(roll) * 0.1); // left shoulder
    points[12] = lm(0.6 + Math.cos(roll) * 0.1, 0.5 + Math.sin(roll) * 0.1); // right shoulder
    // shoulder span ~0.2; left wrist at left shoulder height unless raised
    const leftShoulderY = 0.5 - Math.sin(roll) * 0.1;
    points[15] = lm(0.45, opts.leftWristY ?? leftShoulderY); // left (bow) wrist
    points[16] = lm(0.55, 0.5);
    return points;
  };

  it("auto-calibrates then reports relative offsets", () => {
    const calibrator = new PoseAimCalibrator();
    const neutral = pose({});
    const first = calibrator.read(neutral);
    expect(first).toBeDefined();
    expect(first!.yawOffset).toBe(0);
    expect(calibrator.calibrated).toBe(true);

    // Player turns head to one side.
    const turned = calibrator.read(pose({ noseX: 0.58 }));
    expect(turned).toBeDefined();
    expect(Math.abs(turned!.yawOffset)).toBeGreaterThan(0.05);

    // Player raises the bow arm.
    const raised = calibrator.read(pose({ leftWristY: 0.3 }));
    expect(raised).toBeDefined();
    expect(raised!.pitchOffset).toBeGreaterThan(0);
  });

  it("can recalibrate", () => {
    const calibrator = new PoseAimCalibrator();
    calibrator.read(pose({ noseX: 0.5 }));
    calibrator.reset();
    expect(calibrator.calibrated).toBe(false);
    const reading: PoseAimReading | undefined = calibrator.read(
      pose({ noseX: 0.58 }),
    );
    expect(reading!.yawOffset).toBe(0); // recalibrated to current pose
    expect(calibrator.calibrated).toBe(true);
  });
});

describe("rawPoseAimSignals", () => {
  it("returns undefined without confidence", () => {
    const points: PoseLandmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: 0.5,
      visibility: 0,
    }));
    expect(rawPoseAimSignals(points)).toBeUndefined();
  });
});
