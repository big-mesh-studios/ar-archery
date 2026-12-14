/**
 * AR Archery tournament world.
 *
 * One baked procedural landscape, one shooting pad at the origin, a medieval
 * horseshoe stadium around it, and a single target that is carried further
 * down the lane after every player has shot. Each player takes one arrow per
 * round; arrows stay in the board (and are carried with it) so a later shot
 * can still split an earlier one.
 *
 * Shots are real Rapier arrow bodies, pre-simulated into a 60 Hz trace and
 * played back with a flight camera; scoring follows the terminal event. The
 * pure `ArcheryMatch` in the engine owns turn order and the scorecard.
 */

import {
  AmbientLight,
  DirectionalLight,
  Line2,
  LineGeometry,
  Line2NodeMaterial,
  Vector3,
  type Mesh,
} from "@random-mesh/rmsl/scene";
import {
  heightAt,
  type BakedCourse,
  type BakedLevel,
} from "@ar-archery/course";
import {
  aimDirection3D,
  ArcheryMatch,
  BOW_HEIGHT,
  BOW_REACH,
  clamp,
  createRoundPlayers,
  simulateArrow,
  wrapAngle,
  zonesFor,
  type ArcheryTarget,
  type ArrowEventKind,
  type ArrowOutcome,
  type ArrowShot,
  type RoundPlayer,
  type TracePoint,
  type Vec3,
} from "@ar-archery/engine";
import { createViewport, type Viewport } from "../render/viewport";
import { ArcheryCamera } from "./camera";
import { createCourseView, type CourseView } from "./course-view";
import { createTargetView, type TargetView } from "./target-view";
import { createVenueView, type VenueView } from "./venue-view";
import { createArrowRenderer, type ArrowRenderer } from "./arrow-render";
import { createArcherView, type ArcherView } from "./shooter-view";
import { createInput } from "./input";
import { simulateArrowRapier } from "./arrow-physics";
import { TournamentAudio } from "./audio";
import { ArrowSfx } from "./sfx";
import { scoreCue } from "./commentary";
import { showToast, updateHud } from "../ui/state";
import { ARENA, PLAYER, TARGET_MARK } from "./venue-layout";

type Mode = "aim" | "flying" | "settle" | "moving" | "finished";

interface ActiveFlight {
  readonly outcome: ArrowOutcome;
  readonly startedAt: number;
  readonly shotOrigin: Vec3;
  /** Current shaft direction; refreshed each frame for the camera heading. */
  lastDirection: Vec3;
  /** Id of the resting arrow this shot became, once it lands. */
  restId?: number;
  index: number;
}

interface TargetMove {
  readonly fromDistance: number;
  readonly toDistance: number;
  readonly startedAt: number;
  readonly duration: number;
}

export const PAD_RADIUS = 14;
const PLAYER_X = PLAYER.x;
const PLAYER_Z = PLAYER.z;

/** The centre of the target face, above the arena ground. */
const TARGET_FACE_HEIGHT = 1.65;
/** Nominal power used to solve the starting aim and preview trajectory. */
const NOMINAL_POWER = 0.9;
/** Seconds the target takes to be wheeled to its next mark. */
const TARGET_MOVE_SECONDS = 1.7;
/** Seconds to hold on the landing before the next archer steps up. */
const SETTLE_SECONDS = 0.85;

const WIND: Vec3 = { x: 0.4, y: 0, z: 0.2 };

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
  private readonly venueView: VenueView;
  private readonly targetView: TargetView;
  private readonly cameraRig: ArcheryCamera;
  private readonly archer: ArcherView;
  private readonly arrows: ArrowRenderer;
  private readonly aimLine: Line2;
  private readonly deleteInput: () => void;
  private readonly audio: TournamentAudio;
  private readonly sfx: ArrowSfx;

  private readonly match: ArcheryMatch;
  private target: ArcheryTarget;
  private targetGroundY: number;

  private mode: Mode = "aim";
  private aimYaw = 0;
  private aimPitch = 0.12;
  private readonly shooter: Vec3;
  private drawPower = NOMINAL_POWER;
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
  private targetMove: TargetMove | undefined;
  private clock = 0;
  private lastFrame = 0;
  private lastHud = 0;
  private frames = 0;
  private fpsClock = 0;
  private fps = 0;
  private disposed = false;

  /** Resting arrows stuck in the board, carried with the target. */
  private readonly embeddedArrows = new Set<number>();
  /** CSG halves of knocked-out embedded arrows, carried with the board too. */
  private readonly embeddedSplits: Mesh[] = [];

  private lastPoints = 0;
  private lastEvent: ArrowEventKind | "none" = "none";
  private lastImpactDistance: number | undefined;
  private lastPlayerName = "";

  constructor(
    canvas: HTMLCanvasElement,
    level: BakedLevel,
    players: readonly RoundPlayer[],
  ) {
    this.level = level;
    this.course = level.course;
    const roster =
      players.length === 0 ? createRoundPlayers(["Player 1"]) : players;
    this.match = new ArcheryMatch(roster);

    this.viewport = createViewport(canvas);
    this.viewport.setBackground(0xa9cbe0);

    const scene = this.viewport.scene;
    const sun = new DirectionalLight(0xfff1d0, 1.35);
    sun.position.set(90, 150, 70);
    scene.add(sun);
    scene.add(new AmbientLight(0xbdd7e6, 0.85));

    this.courseView = createCourseView(scene, level);
    this.venueView = createVenueView(scene, this.course, this.courseView.water);
    this.targetView = createTargetView(scene);
    this.cameraRig = new ArcheryCamera(this.viewport.camera, this.course);
    this.arrows = createArrowRenderer(scene);

    // Shooter pad + low-poly archer.
    const shooterGround = heightAt(this.course, PLAYER_X, PLAYER_Z);
    this.shooter = { x: PLAYER_X, y: shooterGround + BOW_HEIGHT, z: PLAYER_Z };

    this.archer = createArcherView(scene);
    this.archer.root.position.set(PLAYER_X, shooterGround, PLAYER_Z);
    this.archer.setDraw(0);
    this.archer.setPlayerColour(this.match.currentPlayer.colour);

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

    const placed = this.targetForDistance(this.match.targetDistance);
    this.target = placed.target;
    this.targetGroundY = placed.groundY;
    this.targetView.setTarget(this.target, this.targetGroundY);
    this.aimAtTarget(NOMINAL_POWER);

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
    this.audio.commentary("matchStart", {
      player: this.match.currentPlayer.name,
      match: 1,
    });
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
    this.match.beginShot();

    const aimYaw = this.effectiveAimYaw();
    const aimPitch = this.effectiveAimPitch();
    const forward = aimDirection3D(aimYaw, aimPitch);
    const origin: Vec3 = {
      x: this.shooter.x + forward.x * BOW_REACH,
      y: this.shooter.y + forward.y * BOW_REACH,
      z: this.shooter.z + forward.z * BOW_REACH,
    };

    const shot: ArrowShot = {
      power: drawPower,
      aimYaw,
      aimPitch,
      wind: WIND,
    };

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
        [this.target],
        restingBodies,
      );
    } catch (error) {
      console.warn("Rapier unavailable; using preview simulator.", error);
      outcome = simulateArrow(this.course, origin, shot, [this.target]);
    }

    const lastDirection = lastTraceDirection(outcome);
    const player = this.match.currentPlayer;
    const arrowNumber =
      (this.match.snapshot().players[this.match.active]?.arrows ?? 0) + 1;

    this.mode = "flying";
    this.flight = {
      outcome,
      startedAt: this.clock,
      shotOrigin: origin,
      lastDirection,
      index: 0,
    };
    this.aimLine.visible = false;
    this.audio.commentary("release", {
      player: player.name,
      arrowNumber,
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

  /** Restart the whole tournament with the same roster. */
  resetRound(): void {
    this.match.reset();
    this.flight = undefined;
    this.targetMove = undefined;
    this.mode = "aim";
    this.drawing = false;
    this.drawPower = NOMINAL_POWER;
    this.lastEvent = "none";
    this.lastPoints = 0;
    this.lastImpactDistance = undefined;
    this.lastPlayerName = "";
    this.embeddedArrows.clear();
    this.clearEmbeddedSplits();
    this.arrows.clear();
    this.sfx.stopFlight();

    const placed = this.targetForDistance(this.match.targetDistance);
    this.target = placed.target;
    this.targetGroundY = placed.groundY;
    this.targetView.setTarget(this.target, this.targetGroundY);

    showToast("The tournament is reset.", "info");
    this.beginAim(this.clock);
    this.audio.commentary("matchStart", {
      player: this.match.currentPlayer.name,
      match: 1,
    });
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

  /** Build the single tournament target at a mark down the lane. */
  private targetForDistance(distance: number): {
    readonly target: ArcheryTarget;
    readonly groundY: number;
  } {
    const z = PLAYER_Z - distance;
    const groundY = heightAt(this.course, PLAYER_X, z);
    const radius = TARGET_MARK.radius;
    return {
      groundY,
      target: {
        id: 1,
        position: {
          x: PLAYER_X,
          y: groundY + TARGET_FACE_HEIGHT,
          z,
        },
        normal: { x: 0, y: 0, z: 1 },
        radius,
        zones: zonesFor(radius),
        label: "Tournament target",
      },
    };
  }

  /**
   * Place the target at a new distance and carry every arrow (and split piece)
   * stuck in the board by the same translation.
   */
  private setTargetDistance(distance: number): void {
    const previous = this.target;
    const placed = this.targetForDistance(distance);
    this.target = placed.target;
    this.targetGroundY = placed.groundY;
    this.targetView.setTarget(this.target, this.targetGroundY);

    const delta: Vec3 = {
      x: this.target.position.x - previous.position.x,
      y: this.target.position.y - previous.position.y,
      z: this.target.position.z - previous.position.z,
    };
    if (Math.abs(delta.x) + Math.abs(delta.y) + Math.abs(delta.z) < 1e-6) {
      return;
    }
    for (const id of this.embeddedArrows) {
      this.arrows.translate(id, delta);
    }
    for (const piece of this.embeddedSplits) {
      piece.position.set(
        piece.position.x + delta.x,
        piece.position.y + delta.y,
        piece.position.z + delta.z,
      );
    }
  }

  /**
   * Point the bow at the target centre for a nominal-power shot. The pitch is
   * found by simulating: higher angles lift the arrow at the target plane, so
   * a short binary search lands the aim on the middle of the face.
   */
  private aimAtTarget(power = NOMINAL_POWER): void {
    const target = this.target;
    const dx = target.position.x - this.shooter.x;
    const dz = target.position.z - this.shooter.z;
    this.aimYaw = wrapAngle(Math.atan2(dx, -dz));
    this.aimPitch = this.solvePitch(power);
  }

  private solvePitch(power: number): number {
    const target = this.target;
    const origin: Vec3 = {
      x: this.shooter.x,
      y: this.shooter.y,
      z: this.shooter.z,
    };
    const yaw = this.aimYaw;
    const errorAt = (pitch: number): number => {
      const shot: ArrowShot = {
        power,
        aimYaw: yaw,
        aimPitch: pitch,
        wind: WIND,
      };
      let outcome: ArrowOutcome;
      try {
        outcome = simulateArrow(this.course, origin, shot, []);
      } catch {
        return 0;
      }
      const trace = outcome.trace;
      const planeZ = target.position.z;
      let yAtPlane: number | undefined;
      for (let i = 1; i < trace.length; i++) {
        const a = trace[i - 1]!;
        const b = trace[i]!;
        if (
          (a.z - planeZ) * (b.z - planeZ) <= 0 &&
          Math.abs(b.z - a.z) > 1e-9
        ) {
          const f = (planeZ - a.z) / (b.z - a.z);
          yAtPlane = a.y + (b.y - a.y) * f;
          break;
        }
      }
      if (yAtPlane === undefined) {
        // The shot fell short of the mark: bias the search upwards.
        return outcome.final.y - target.position.y - 10;
      }
      return yAtPlane - target.position.y;
    };

    let lo = PITCH_MIN;
    let hi = PITCH_MAX;
    const lowError = errorAt(lo);
    const highError = errorAt(hi);
    if (lowError > 0) return lo;
    if (highError < 0) return hi;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (errorAt(mid) < 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  private frame(timeMs: number): void {
    if (this.disposed) return;
    const time = timeMs / 1000;
    const dt =
      this.lastFrame === 0 ? 1 / 60 : Math.min(0.05, time - this.lastFrame);
    this.lastFrame = time;
    this.clock = time;

    this.updateFlight(time);
    if (this.mode === "moving") this.updateTargetMove(time);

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
    this.venueView.update(time);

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

  private updateTargetMove(time: number): void {
    const move = this.targetMove;
    if (move === undefined) return;
    const t = clamp((time - move.startedAt) / move.duration, 0, 1);
    const eased = t * t * (3 - 2 * t);
    this.setTargetDistance(
      move.fromDistance + (move.toDistance - move.fromDistance) * eased,
    );
    if (t < 1) return;

    this.targetMove = undefined;
    this.match.startAiming();
    this.beginAim(time);
    const player = this.match.currentPlayer;
    showToast(
      `Round ${this.match.roundNumber}: ${player.name} to shoot at ${Math.round(
        this.match.targetDistance,
      )} m.`,
      "info",
    );
    this.audio.commentary("archerReady", {
      player: player.name,
      arrowNumber: 1,
      arrowsLeft: this.match.roundCountValue,
    });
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
    const terminal = outcome.events[outcome.events.length - 1];
    const result = outcome.result;
    const points = outcome.targetHit?.points ?? 0;
    const player = this.match.currentPlayer;
    const previousDistance = this.match.targetDistance;

    this.match.record(points, result === "target" && points > 0);

    this.lastPoints = points;
    this.lastEvent = result;
    this.lastImpactDistance = outcome.targetHit?.impactDistance;
    this.lastPlayerName = player.name;

    this.sfx.stopFlight();
    this.sfx.impact(result);

    // Resting arrows for arrow-on-arrow knockout.
    let struckEmbedded = false;
    if (result === "arrowOnArrow") {
      const struckId = terminal?.arrowId;
      if (struckId !== undefined) {
        const pieces = this.arrows.knockOut(
          struckId,
          terminal?.position ?? outcome.final,
        );
        if (pieces !== undefined && this.embeddedArrows.delete(struckId)) {
          // The struck arrow was in the board, so its halves travel with it.
          struckEmbedded = true;
          this.embeddedSplits.push(...pieces);
        }
      }
    }

    if (
      result === "rest" ||
      result === "target" ||
      result === "tree" ||
      result === "arrowOnArrow"
    ) {
      const placed = this.arrows.restFlight(outcome.final, lastDirection);
      if (
        result === "target" ||
        (result === "arrowOnArrow" && struckEmbedded)
      ) {
        this.embeddedArrows.add(placed.id);
      }
    } else {
      this.arrows.hideFlight();
    }

    // Commentary + toast for the shot just taken.
    if (result === "target") {
      const message =
        points >= 10
          ? `Gold, gold, gold! Perfect ${points}.`
          : `${points} point${points === 1 ? "" : "s"}!`;
      showToast(`${player.name}: ${message}`, points >= 7 ? "good" : "info");
    } else if (result === "arrowOnArrow") {
      showToast(`${player.name} split an arrow!`, "good");
    } else if (result === "tree") {
      showToast(`${player.name}: into the trees — no score.`, "warn");
    } else if (result === "water") {
      showToast(`${player.name}: into the water — no score.`, "warn");
    } else if (result === "ob") {
      showToast(`${player.name}: out of bounds — no score.`, "warn");
    } else {
      showToast(`${player.name}: missed the target.`, "info");
    }

    this.audio.commentary(
      result === "arrowOnArrow" ? "arrowOnArrow" : scoreCue(points),
      {
        player: player.name,
        points,
        score: this.match.snapshot().players[this.match.active]?.score ?? 0,
        arrowNumber:
          this.match.snapshot().players[this.match.active]?.arrows ?? 0,
        arrowsLeft: Math.max(
          0,
          this.match.roundCountValue -
            (this.match.snapshot().players[this.match.active]?.arrows ?? 0),
        ),
        impactDistance:
          outcome.targetHit !== undefined
            ? Math.round(outcome.targetHit.impactDistance * 1000)
            : undefined,
        impactMm:
          outcome.targetHit !== undefined
            ? Math.round(outcome.targetHit.impactDistance * 1000)
            : undefined,
      },
    );

    const advance = this.match.advance();
    if (advance === "nextPlayer") {
      this.mode = "settle";
      this.settleAt = time + SETTLE_SECONDS;
    } else if (advance === "nextRound") {
      this.mode = "moving";
      this.targetMove = {
        fromDistance: previousDistance,
        toDistance: this.match.targetDistance,
        startedAt: time,
        duration: TARGET_MOVE_SECONDS,
      };
      showToast("The target is carried further down the range…", "info");
    } else {
      this.mode = "finished";
      const snapshot = this.match.snapshot();
      const leader = [...snapshot.players].sort((a, b) => b.score - a.score)[0];
      // Free the mouse so the tournament-complete card is clickable.
      window.dispatchEvent(new CustomEvent("archery:releasepointer"));
      showToast(
        leader === undefined
          ? "Tournament complete!"
          : `${leader.name} wins the tournament with ${leader.score} points!`,
        "good",
      );
      this.audio.commentary("matchOver", {
        player: leader?.name ?? player.name,
        score: leader?.score ?? 0,
        best: leader?.best ?? 0,
        accuracy:
          leader === undefined || leader.arrows === 0
            ? 0
            : Math.round((leader.hits / leader.arrows) * 100),
      });
    }

    this.publishHud();
  }

  private runSettle(time: number): void {
    this.beginAim(time);
    const player = this.match.currentPlayer;
    const tally = this.match.snapshot().players[this.match.active];
    this.audio.commentary("archerReady", {
      player: player.name,
      arrowNumber: (tally?.arrows ?? 0) + 1,
      arrowsLeft: Math.max(
        0,
        this.match.roundCountValue - (tally?.arrows ?? 0),
      ),
      score: tally?.score ?? 0,
    });
  }

  private beginAim(time: number): void {
    this.mode = this.match.finished ? "finished" : "aim";
    this.flight = undefined;
    this.sfx.stopFlight();
    this.aimLine.visible = this.mode === "aim";
    this.drawing = false;
    this.drawPower = NOMINAL_POWER;
    if (this.mode === "aim") {
      this.archer.setPlayerColour(this.match.currentPlayer.colour);
      this.aimAtTarget(NOMINAL_POWER);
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
    const shot: ArrowShot = {
      power: this.drawing ? this.drawPower : NOMINAL_POWER,
      aimYaw,
      aimPitch,
      wind: WIND,
    };
    let outcome: ArrowOutcome;
    try {
      outcome = simulateArrow(this.course, origin, shot, [this.target]);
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
    const snapshot = this.match.snapshot();
    const active = snapshot.players[snapshot.active];
    const arrows = active?.arrows ?? 0;
    const accuracy =
      active === undefined || active.arrows === 0
        ? 0
        : Math.round((active.hits / active.arrows) * 100);
    updateHud({
      playerName: snapshot.currentPlayer.name,
      playerColour: snapshot.currentPlayer.colour,
      roundNumber: snapshot.roundNumber,
      roundCount: snapshot.roundCount,
      targetDistance: Math.round(snapshot.targetDistance),
      players: snapshot.players,
      currentPlayerId: snapshot.currentPlayer.id,
      score: active?.score ?? 0,
      arrowsShot: arrows,
      arrowsPerRound: snapshot.roundCount,
      arrowsLeft: Math.max(0, snapshot.roundCount - arrows),
      hits: active?.hits ?? 0,
      accuracy,
      best: active?.best ?? 0,
      lastPoints: this.lastPoints,
      lastEvent: this.lastEvent,
      lastImpactDistance:
        this.lastImpactDistance === undefined
          ? undefined
          : Math.round(this.lastImpactDistance * 1000),
      lastPlayerName: this.lastPlayerName,
      aimYawDegrees: Math.round((this.effectiveAimYaw() * 180) / Math.PI),
      aimPitchDegrees: Math.round((this.effectiveAimPitch() * 180) / Math.PI),
      drawing: this.drawing,
      drawPower: this.drawPower,
      mode: this.mode,
      targetsRemaining: 1,
      targetsTotal: 1,
      fps: this.fps,
      final: this.mode === "finished",
      matchNumber: 1,
      canShoot: this.canShoot,
    });
  }

  private clearEmbeddedSplits(): void {
    for (const piece of this.embeddedSplits) {
      this.viewport.scene.remove(piece);
      piece.geometry.dispose();
    }
    this.embeddedSplits.length = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.deleteInput();
    this.viewport.renderer.setAnimationLoop(null);
    this.archer.dispose();
    this.arrows.dispose();
    this.clearEmbeddedSplits();
    this.targetView.dispose();
    this.venueView.dispose();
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
  players: readonly RoundPlayer[],
): ArcheryWorld => new ArcheryWorld(canvas, level, players);
