/**
 * AR Archery open world.
 *
 * One baked procedural world, one shooting pad at the origin, scattered
 * scoring targets across hills, rough, clearings and shorelines. Shots are
 * real Rapier arrow bodies, pre-simulated into a 60 Hz trace and played back
 * with a flight camera; scoring follows the terminal event. Keyboard, touch
 * and MediaPipe pose all funnel into `shoot(power)`.
 */

import {
  AmbientLight,
  DirectionalLight,
  Line2,
  LineGeometry,
  Line2NodeMaterial,
  Vector3,
} from "@random-mesh/rmsl/scene";
import {
  heightAt,
  type BakedCourse,
  type BakedLevel,
} from "@ar-archery/course";
import {
  accuracyOf,
  aimDirection3D,
  BOW_HEIGHT,
  BOW_REACH,
  clamp,
  createTargets,
  emptyScore,
  recordArrow,
  simulateArrow,
  wrapAngle,
  type ArcheryTarget,
  type ArrowOutcome,
  type ScoreState,
  type TracePoint,
  type Vec3,
} from "@ar-archery/engine";
import { createViewport, type Viewport } from "../render/viewport";
import { ArcheryCamera } from "./camera";
import { createCourseView, type CourseView } from "./course-view";
import { createTargetView, type TargetView } from "./target-view";
import { createArrowRenderer, type ArrowRenderer } from "./arrow-render";
import { createArcherView, type ArcherView } from "./shooter-view";
import { createInput } from "./input";
import { simulateArrowRapier } from "./arrow-physics";
import { TournamentAudio } from "./audio";
import { ArrowSfx } from "./sfx";
import { scoreCue } from "./commentary";
import { showToast, updateHud } from "../ui/state";

type Mode = "aim" | "flying" | "settle" | "finished";

interface ActiveFlight {
  readonly outcome: ArrowOutcome;
  readonly startedAt: number;
  readonly shotOrigin: Vec3;
  /** Current shaft direction; refreshed each frame for the camera heading. */
  lastDirection: Vec3;
  index: number;
}

export const PLAYER_X = 0;
export const PLAYER_Z = 0;
export const PAD_RADIUS = 14;
export const TARGET_COUNT = 12;
export const ARROWS_PER_ROUND = 12;
export const PLAYER_NAME = "Player";

const AIM_YAW_STEP = (1.6 * Math.PI) / 180;
const AIM_PITCH_STEP = (1.2 * Math.PI) / 180;
const PITCH_MIN = -0.12;
const PITCH_MAX = 1.25;
export const POSE_MAX_YAW_OFFSET = Math.PI / 4;
export const POSE_MAX_PITCH_OFFSET = Math.PI / 6;

export class ArcheryWorld {
  private readonly viewport: Viewport;
  private readonly course: BakedCourse;
  private readonly level: BakedLevel;
  private readonly courseView: CourseView;
  private readonly targetView: TargetView;
  private readonly cameraRig: ArcheryCamera;
  private readonly archer: ArcherView;
  private readonly arrows: ArrowRenderer;
  private readonly aimLine: Line2;
  private readonly deleteInput: () => void;
  private readonly audio: TournamentAudio;
  private readonly sfx: ArrowSfx;

  private mode: Mode = "aim";
  private aimYaw = 0;
  private aimPitch = 0.12;
  private shooter: Vec3;
  private targets: ArcheryTarget[] = [];
  private hitTargetIds = new Set<number>();
  private score: ScoreState = emptyScore(ARROWS_PER_ROUND);
  private drawPower = 0.55;
  private drawing = false;
  private drawStartedAt = 0;
  /** Eased 0…1 bow draw used to pose the archer. */
  private archerDraw = 0;
  /** Pose-derived aim offsets (MediaPipe), added to keyboard/touch aim. */
  private poseAimYaw = 0;
  private poseAimPitch = 0;
  private poseAimEnabled = true;
  private flight: ActiveFlight | undefined;
  private settleAt = 0;
  private clock = 0;
  private lastFrame = 0;
  private lastHud = 0;
  private frames = 0;
  private fpsClock = 0;
  private fps = 0;
  private disposed = false;
  /** Best score persisted for `newBest`. */
  private bestEver = 0;
  private matchNumber = 1;

  constructor(canvas: HTMLCanvasElement, level: BakedLevel) {
    this.level = level;
    this.course = level.course;
    this.viewport = createViewport(canvas);
    this.viewport.setBackground(0xa9cbe0);

    const scene = this.viewport.scene;
    const sun = new DirectionalLight(0xfff1d0, 1.35);
    sun.position.set(90, 150, 70);
    scene.add(sun);
    scene.add(new AmbientLight(0xbdd7e6, 0.85));

    this.courseView = createCourseView(scene, level);
    this.targetView = createTargetView(scene, this.course);
    this.cameraRig = new ArcheryCamera(this.viewport.camera, this.course);
    this.arrows = createArrowRenderer(scene);

    // Shooter pad + low-poly archer.
    const shooterGround = heightAt(this.course, PLAYER_X, PLAYER_Z);
    this.shooter = { x: PLAYER_X, y: shooterGround + BOW_HEIGHT, z: PLAYER_Z };

    this.archer = createArcherView(scene);
    this.archer.root.position.set(PLAYER_X, shooterGround, PLAYER_Z);
    this.archer.setDraw(0);

    // Trajectory preview line.
    this.aimLine = new Line2(
      new LineGeometry([0, 0, 0, 1, 1, 0]),
      new Line2NodeMaterial({
        color: 0xf4f1e8,
        linewidth: 2,
        transparent: true,
        opacity: 0.45,
      }),
    );
    scene.add(this.aimLine);

    this.targets = createTargets(
      this.course,
      { x: PLAYER_X, y: shooterGround, z: PLAYER_Z },
      TARGET_COUNT,
      this.course.spec.seed,
    );
    this.targetView.setTargets(this.targets);

    // Initial aim at the nearest target.
    this.aimAtNearest();

    this.audio = new TournamentAudio();
    this.sfx = new ArrowSfx({ muted: this.audio.isMuted });
    updateHud({ audioMuted: this.audio.isMuted });

    this.deleteInput = createInput(canvas, {
      // Per-pixel drag / raw mouse movement. The frame loop redraws the aim
      // line and publishes the HUD, so pointer moves stay cheap on phones.
      onOrbit: (dx, dy) => {
        this.nudgeAimYaw(dx * 0.0034);
        this.nudgeAimPitch(-dy * 0.0028);
      },
      onZoom: (delta) => this.cameraRig.setZoom(delta),
      onAimYaw: (direction) => this.nudgeAimYaw(direction * AIM_YAW_STEP),
      onAimPitch: (direction) => this.nudgeAimPitch(direction * AIM_PITCH_STEP),
      onDrawStart: () => this.dispatchDrawStart(),
      onDrawRelease: () => this.dispatchDrawRelease(),
      onDrawCancel: () => this.dispatchDrawCancel(),
      onReset: () => this.resetRound(),
      canShoot: () => this.canShoot,
    });

    this.viewport.renderer.setAnimationLoop((time) => this.frame(time));
    this.beginAim(0);
    this.audio.commentary("matchStart", { player: PLAYER_NAME });
  }

  get canShoot(): boolean {
    return this.mode === "aim";
  }

  get currentDrawPower(): number {
    return this.drawPower;
  }

  setDrawPower(power: number): void {
    this.drawPower = clamp(power, 0, 1);
  }

  setDrawing(drawing: boolean): void {
    this.drawing = drawing;
  }

  /**
   * Feed a pose-derived aim offset (MediaPipe). `yawOffset`/`pitchOffset`
   * are −1…1 relative to calibrated neutral; combines additively with
   * keyboard + touch aim. `confidence` gates + weights application.
   */
  setPoseAim(
    reading:
      | {
          readonly yawOffset: number;
          readonly pitchOffset: number;
          readonly confidence: number;
        }
      | undefined,
    dt = 0.08,
  ): void {
    if (!this.poseAimEnabled) return;
    let targetYaw = 0;
    let targetPitch = 0;
    if (reading !== undefined && reading.confidence >= 0.3) {
      const weight = clamp((reading.confidence - 0.3) / 0.4, 0, 1);
      targetYaw =
        clamp(reading.yawOffset, -1, 1) * POSE_MAX_YAW_OFFSET * weight;
      targetPitch =
        clamp(reading.pitchOffset, -1, 1) * POSE_MAX_PITCH_OFFSET * weight;
    }
    const alpha = 1 - Math.exp(-4 * dt);
    this.poseAimYaw += (targetYaw - this.poseAimYaw) * alpha;
    this.poseAimPitch += (targetPitch - this.poseAimPitch) * alpha;
    this.updateAimLine();
    this.publishHud();
  }

  setPoseAimEnabled(enabled: boolean): void {
    this.poseAimEnabled = enabled;
    if (!enabled) this.clearPoseAim();
  }

  clearPoseAim(): void {
    this.poseAimYaw = 0;
    this.poseAimPitch = 0;
  }

  /** Effective aim = keyboard/touch base + pose offset. */
  private effectiveAimYaw(): number {
    return wrapAngle(this.aimYaw + this.poseAimYaw);
  }

  private effectiveAimPitch(): number {
    return clamp(this.aimPitch + this.poseAimPitch, PITCH_MIN, PITCH_MAX);
  }

  /** Choose a preferred commentary voice by name; undefined resets heuristic. */
  setPreferredVoice(voiceName: string | undefined): void {
    this.audio.setPreferredVoice(voiceName);
  }

  /** Preferred commentary language; default en-GB. */
  setPreferredVoiceLang(lang: string | undefined): void {
    this.audio.setPreferredLang(lang);
  }

  /** Hold-to-draw: start charging. Keyboard + touch + HUD all call this. */
  dispatchDrawStart(): void {
    if (!this.canShoot || this.drawing) return;
    this.drawing = true;
    this.drawStartedAt = performance.now();
    this.audio.commentary("nock", {});
    this.publishHud();
  }

  /** Hold-to-draw: release. Power comes from how long it was held. */
  dispatchDrawRelease(): void {
    if (!this.drawing) return;
    const heldMs = performance.now() - this.drawStartedAt;
    const power = drawPowerFor(heldMs);
    this.drawing = false;
    this.shoot(power);
  }

  /** Release a pose-detected draw with explicit power. */
  dispatchDrawReleaseWithPower(power: number): void {
    this.drawing = false;
    this.shoot(power);
  }

  dispatchDrawCancel(): void {
    this.drawing = false;
    this.publishHud();
  }

  nudgeAimYaw(delta: number): void {
    if (this.mode !== "aim") return;
    this.aimYaw = wrapAngle(this.aimYaw + delta);
    // The animation frame redraws the aim line and publishes the HUD.
  }

  nudgeAimPitch(delta: number): void {
    if (this.mode !== "aim") return;
    this.aimPitch = clamp(this.aimPitch + delta, PITCH_MIN, PITCH_MAX);
    // The animation frame redraws the aim line and publishes the HUD.
  }

  nudgeAim(direction: number): void {
    this.nudgeAimYaw(direction * AIM_YAW_STEP);
  }

  /** Called from keyboard + touch + MediaPipe. `power` 0…1 draw. */
  shoot(power: number): boolean {
    if (!this.canShoot) return false;
    const drawPower = clamp(power, 0.12, 1);
    this.drawPower = drawPower;
    this.drawing = false;

    const aimYaw = this.effectiveAimYaw();
    const aimPitch = this.effectiveAimPitch();
    const forward = aimDirection3D(aimYaw, aimPitch);
    const origin: Vec3 = {
      x: this.shooter.x + forward.x * BOW_REACH,
      y: this.shooter.y + forward.y * BOW_REACH,
      z: this.shooter.z + forward.z * BOW_REACH,
    };

    const shot = {
      power: drawPower,
      aimYaw,
      aimPitch,
      wind: { x: 0.4, y: 0, z: 0.2 }, // light crosswind, shown in HUD
    };

    const activeTargets = this.targets.filter(
      (t) => !this.hitTargetIds.has(t.id),
    );
    const restingBodies = this.arrows.resting.map((a) => ({
      id: a.id,
      shaftCenter: a.shaftCenter,
      direction: a.direction,
    }));

    // Real Rapier physics. Fall back to the pure preview simulator if Rapier
    // is unavailable on this device.
    let outcome: ArrowOutcome;
    try {
      outcome = simulateArrowRapier(
        this.level,
        origin,
        shot,
        activeTargets,
        restingBodies,
      );
    } catch (error) {
      console.warn("Rapier unavailable; using preview simulator.", error);
      outcome = simulateArrow(this.course, origin, shot, activeTargets);
    }

    const shotOrigin = origin;
    // Last shaft direction from the trace tail.
    const lastDirection = lastTraceDirection(outcome);

    this.mode = "flying";
    this.flight = {
      outcome,
      startedAt: this.clock,
      shotOrigin,
      lastDirection,
      index: 0,
    };
    this.aimLine.visible = false;
    this.audio.commentary("release", {
      player: PLAYER_NAME,
      arrowNumber: this.score.arrowsShot + 1,
      arrowsLeft: this.score.arrowsPerRound - this.score.arrowsShot - 1,
    });
    this.arrows.placeFlight(origin, lastDirection);
    this.sfx.release(drawPower);
    this.sfx.startFlight(drawPower);
    this.publishHud();
    return true;
  }

  /** Alias used by MediaPipe pose. */
  shootFromPose(power: number): boolean {
    return this.shoot(power);
  }

  resetRound(): void {
    this.score = emptyScore(ARROWS_PER_ROUND);
    this.hitTargetIds = new Set();
    this.targetView.setTargets(this.targets);
    this.arrows.clear();
    showToast("Round reset.", "info");
    this.beginAim(this.clock);
    this.audio.commentary("matchStart", { player: PLAYER_NAME });
  }

  startAudio(): void {
    this.audio.unlock();
    this.sfx.unlock();
  }

  toggleAudio(): boolean {
    const muted = this.audio.toggleMuted();
    this.sfx.setMuted(muted);
    updateHud({ audioMuted: muted });
    showToast(muted ? "Sound off." : "Sound on.", "info");
    return muted;
  }

  private aimAtNearest(): void {
    let nearest: ArcheryTarget | undefined;
    let bestDistance = Infinity;
    for (const target of this.targets) {
      const d = Math.hypot(
        target.position.x - this.shooter.x,
        target.position.z - this.shooter.z,
      );
      if (d < bestDistance) {
        bestDistance = d;
        nearest = target;
      }
    }
    if (nearest === undefined) return;
    const dx = nearest.position.x - this.shooter.x;
    const dz = nearest.position.z - this.shooter.z;
    const horizontal = Math.hypot(dx, dz) || 1;
    this.aimYaw = wrapAngle(Math.atan2(dx, -dz));
    this.aimPitch = clamp(
      Math.atan2(nearest.position.y - this.shooter.y, horizontal) + 0.05,
      PITCH_MIN,
      PITCH_MAX,
    );
  }

  private frame(timeMs: number): void {
    if (this.disposed) return;
    const time = timeMs / 1000;
    const dt =
      this.lastFrame === 0 ? 1 / 60 : Math.min(0.05, time - this.lastFrame);
    this.lastFrame = time;
    this.clock = time;

    this.updateFlight(time);

    if (this.drawing) {
      this.drawPower = drawPowerFor(performance.now() - this.drawStartedAt);
      this.updateAimLine();
    }

    // Ease the visible bow draw with the charge so the model reads the hold.
    const charging = this.mode === "aim" && this.drawing;
    const drawTarget = charging
      ? clamp((this.drawPower - MIN_DRAW_POWER) / (1 - MIN_DRAW_POWER), 0, 1)
      : 0;
    this.archerDraw += (drawTarget - this.archerDraw) * Math.min(1, dt * 16);
    this.archer.setDraw(this.archerDraw);

    if (this.mode === "aim") {
      this.archer.root.rotation.y = -this.effectiveAimYaw();
      this.cameraRig.address(
        this.shooter,
        this.effectiveAimYaw(),
        this.effectiveAimPitch(),
      );
      this.updateAimLine();
    } else if (this.mode === "flying") {
      this.cameraRig.lockArrow(
        this.flightPoint(time),
        this.flight?.lastDirection ?? this.shooter,
      );
    } else if (this.mode === "settle" && time >= this.settleAt) {
      this.runSettle(time);
    }

    this.cameraRig.update(dt);
    this.courseView.update(time);
    this.courseView.updateLod(this.viewport.camera);

    this.frames += 1;
    if (time - this.fpsClock >= 0.5) {
      this.fps = Math.round(this.frames / (time - this.fpsClock));
      this.frames = 0;
      this.fpsClock = time;
    }

    if (time - this.lastHud >= 0.1) {
      this.lastHud = time;
      this.publishHud();
    }

    this.viewport.renderer.render(this.viewport.scene, this.viewport.camera);
  }

  private flightPoint(time: number): Vec3 {
    const active = this.flight;
    if (active === undefined) return this.shooter;
    // Interpolate between 60 Hz samples so the lock-on camera is smooth even
    // when a frame lands between trace points.
    return sampleTrace(
      active.outcome.trace,
      active.index,
      time - active.startedAt,
    );
  }

  private updateFlight(time: number): void {
    const active = this.flight;
    if (active === undefined) return;

    const elapsed = time - active.startedAt;
    const trace = active.outcome.trace;
    while (
      active.index + 1 < trace.length &&
      trace[active.index + 1]!.t <= elapsed
    ) {
      active.index += 1;
    }
    const point = sampleTrace(trace, active.index, elapsed);
    const current: Vec3 = { x: point.x, y: point.y, z: point.z };

    // Shaft direction from the previous rendered point, or last known.
    let direction = active.lastDirection;
    if (active.index + 1 < trace.length) {
      const next = trace[active.index + 1]!;
      const prev = trace[Math.max(0, active.index)]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dy, dz);
      if (len > 1e-6) direction = { x: dx / len, y: dy / len, z: dz / len };
    } else if (active.index > 0) {
      const prev = trace[active.index - 1]!;
      const dx = point.x - prev.x;
      const dy = point.y - prev.y;
      const dz = point.z - prev.z;
      const len = Math.hypot(dx, dy, dz);
      if (len > 1e-6) direction = { x: dx / len, y: dy / len, z: dz / len };
    }

    this.arrows.placeFlight(current, direction);
    active.lastDirection = direction;

    const last = trace[trace.length - 1]!;
    if (elapsed >= last.t) {
      this.flight = undefined;
      this.finishArrow(active.outcome, active.shotOrigin, direction, time);
    }
  }

  private finishArrow(
    outcome: ArrowOutcome,
    shotOrigin: Vec3,
    lastDirection: Vec3,
    time: number,
  ): void {
    void shotOrigin;
    const before = this.score;
    this.score = recordArrow(this.score, outcome);

    const terminal = outcome.events[outcome.events.length - 1];
    const result = outcome.result;
    const points = outcome.targetHit?.points ?? 0;

    this.sfx.stopFlight();
    this.sfx.impact(result);

    if (result === "target" && outcome.targetHit !== undefined) {
      this.hitTargetIds.add(outcome.targetHit.targetId);
      this.targetView.setTargets(
        this.targets.filter((t) => !this.hitTargetIds.has(t.id)),
      );
    }

    // Resting arrows for arrow-on-arrow knockout.
    if (result === "arrowOnArrow") {
      const struckId = terminal?.arrowId;
      if (struckId !== undefined) {
        this.arrows.knockOut(struckId, terminal?.position ?? outcome.final);
      }
    }

    if (
      result === "rest" ||
      result === "target" ||
      result === "tree" ||
      result === "arrowOnArrow"
    ) {
      this.arrows.restFlight(outcome.final, lastDirection);
    } else {
      this.arrows.hideFlight();
    }

    const arrowsLeft = Math.max(
      0,
      this.score.arrowsPerRound - this.score.arrowsShot,
    );

    // Commentary + toast.
    if (result === "target") {
      const zone = outcome.targetHit;
      const message =
        points >= 10
          ? `Gold, gold, gold! Perfect ${points}.`
          : `${points} point${points === 1 ? "" : "s"}!`;
      showToast(message, points >= 7 ? "good" : "info");
      if (points > before.best) {
        // in-match best arrow
      }
    } else if (result === "arrowOnArrow") {
      showToast("Arrow split! Another arrow knocked out.", "good");
    } else if (result === "tree") {
      showToast("Into the trees — no score.", "warn");
    } else if (result === "water") {
      showToast("Into the water — no score.", "warn");
    } else if (result === "ob") {
      showToast("Out of bounds — no score.", "warn");
    } else {
      showToast("Missed the target.", "info");
    }

    const commentaryContext = {
      player: PLAYER_NAME,
      points,
      score: this.score.score,
      arrowsLeft,
      arrowNumber: this.score.arrowsShot,
      impactDistance:
        outcome.targetHit !== undefined
          ? Math.round(outcome.targetHit.impactDistance * 1000)
          : undefined,
      impactMm:
        outcome.targetHit !== undefined
          ? Math.round(outcome.targetHit.impactDistance * 1000)
          : undefined,
    };
    if (result === "arrowOnArrow") {
      this.audio.commentary("arrowOnArrow", commentaryContext);
    } else {
      this.audio.commentary(scoreCue(points), commentaryContext);
    }

    if (this.score.finished) {
      this.mode = "finished";
      const accuracy = Math.round(accuracyOf(this.score) * 100);
      if (this.score.score > this.bestEver) {
        this.bestEver = this.score.score;
      }
      // Free the mouse so the match-complete card is clickable.
      window.dispatchEvent(new CustomEvent("archery:releasepointer"));
      showToast(`Round complete — ${this.score.score} points!`, "good");
      this.audio.commentary("matchOver", {
        player: PLAYER_NAME,
        score: this.score.score,
        best: this.bestEver,
        accuracy,
      });
    } else {
      this.mode = "settle";
      this.settleAt = time + 0.85;
    }

    this.publishHud();
  }

  private runSettle(time: number): void {
    this.beginAim(time);
    const arrowsLeft = this.score.arrowsPerRound - this.score.arrowsShot;
    this.audio.commentary("archerReady", {
      player: PLAYER_NAME,
      arrowNumber: this.score.arrowsShot + 1,
      arrowsLeft,
      score: this.score.score,
    });
  }

  private beginAim(time: number): void {
    this.mode = this.score.finished ? "finished" : "aim";
    this.flight = undefined;
    this.sfx.stopFlight();
    this.aimLine.visible = this.mode === "aim";
    this.drawing = false;
    this.drawPower = 0.55;
    if (this.mode === "aim") {
      this.cameraRig.address(
        this.shooter,
        this.effectiveAimYaw(),
        this.effectiveAimPitch(),
      );
      this.updateAimLine();
    }
    this.publishHud();
    this.lastFrame = time;
  }

  private updateAimLine(): void {
    const aimYaw = this.effectiveAimYaw();
    const aimPitch = this.effectiveAimPitch();
    const forward = aimDirection3D(aimYaw, aimPitch);
    const origin: Vec3 = {
      x: this.shooter.x + forward.x * BOW_REACH,
      y: this.shooter.y + forward.y * BOW_REACH,
      z: this.shooter.z + forward.z * BOW_REACH,
    };
    const shot = {
      power: this.drawing ? this.drawPower : Math.max(0.35, this.drawPower),
      aimYaw,
      aimPitch,
      wind: { x: 0.4, y: 0, z: 0.2 },
    };
    let outcome: ArrowOutcome;
    try {
      outcome = simulateArrow(this.course, origin, shot, []);
    } catch {
      return;
    }

    const points = outcome.trace
      .filter((_, i) => i % 4 === 0)
      .map((p) => ({ x: p.x, y: p.y, z: p.z }));
    if (points.length < 2) return;
    setChainedPositions(this.aimLine.geometry, points);
  }

  private publishHud(): void {
    const accuracy = Math.round(accuracyOf(this.score) * 100);
    updateHud({
      score: this.score.score,
      arrowsShot: this.score.arrowsShot,
      arrowsPerRound: this.score.arrowsPerRound,
      arrowsLeft: Math.max(
        0,
        this.score.arrowsPerRound - this.score.arrowsShot,
      ),
      hits: this.score.hits,
      accuracy,
      best: this.score.best,
      lastPoints: this.score.lastPoints,
      lastEvent: this.score.lastEvent,
      lastImpactDistance:
        this.score.lastImpactDistance === undefined
          ? undefined
          : Math.round(this.score.lastImpactDistance * 1000),
      aimYawDegrees: Math.round((this.effectiveAimYaw() * 180) / Math.PI),
      aimPitchDegrees: Math.round((this.effectiveAimPitch() * 180) / Math.PI),
      drawing: this.drawing,
      drawPower: this.drawPower,
      mode: this.mode,
      targetsRemaining: this.targets.length - this.hitTargetIds.size,
      targetsTotal: this.targets.length,
      fps: this.fps,
      playerName: PLAYER_NAME,
      final: this.mode === "finished",
      matchNumber: this.matchNumber,
      canShoot: this.canShoot,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.deleteInput();
    this.viewport.renderer.setAnimationLoop(null);
    this.archer.dispose();
    this.arrows.dispose();
    this.targetView.dispose();
    this.courseView.dispose();
    this.sfx.dispose();
    this.audio.dispose();
    this.viewport.dispose();
  }
}

/** Hold-to-draw power: 12%…100% over ~950 ms, clamped. */
export const MIN_DRAW_POWER = 0.12;
export const FULL_CHARGE_MS = 950;

export const drawPowerFor = (heldMs: number): number => {
  if (!Number.isFinite(heldMs) || heldMs <= 0) return MIN_DRAW_POWER;
  const charge = clamp(heldMs / FULL_CHARGE_MS, 0, 1);
  return MIN_DRAW_POWER + (1 - MIN_DRAW_POWER) * charge;
};

/** Linearly interpolate the 60 Hz trace at `elapsed` seconds. */
const sampleTrace = (
  trace: readonly TracePoint[],
  index: number,
  elapsed: number,
): Vec3 => {
  const a = trace[Math.max(0, Math.min(index, trace.length - 1))]!;
  if (index + 1 >= trace.length) return { x: a.x, y: a.y, z: a.z };
  const b = trace[index + 1]!;
  const span = b.t - a.t;
  const f = span > 1e-6 ? clamp((elapsed - a.t) / span, 0, 1) : 1;
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
  };
};

const lastTraceDirection = (outcome: ArrowOutcome): Vec3 => {
  const trace = outcome.trace;
  for (let i = trace.length - 1; i > 0; i--) {
    const a = trace[i - 1]!;
    const b = trace[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-6) return { x: dx / len, y: dy / len, z: dz / len };
  }
  return { x: 0, y: 0, z: -1 };
};

const setChainedPositions = (
  geometry: LineGeometry,
  points: readonly Vec3[],
): void => {
  const arr: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    arr.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  geometry.setPositions(arr);
  void Vector3;
};

export const createWorld = (
  canvas: HTMLCanvasElement,
  level: BakedLevel,
): ArcheryWorld => new ArcheryWorld(canvas, level);
