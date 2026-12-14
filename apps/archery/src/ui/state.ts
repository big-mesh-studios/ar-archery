/**
 * The HUD's one window into the game. The world publishes at ~10 Hz, not every
 * frame; Solid reads a single signal. Solid 2 rules: setters are called from
 * event handlers, worker callbacks and the animation loop, never from a
 * component body or a memo.
 */

import { createSignal } from "solid-js";
import type {
  CameraSource,
  TrackerStats,
  VisionStatus,
} from "@ar-archery/vision";

export type ToastTone = "info" | "warn" | "good";

export interface ToastMessage {
  readonly id: number;
  readonly text: string;
  readonly tone: ToastTone;
}

export type LastEvent =
  "none" | "rest" | "target" | "tree" | "water" | "ob" | "arrowOnArrow";
export type GameMode = "aim" | "flying" | "settle" | "moving" | "finished";

/** One row of the live scorecard. */
export interface HudPlayer {
  readonly id: string;
  readonly name: string;
  readonly colour: string;
  readonly score: number;
  readonly hits: number;
  readonly arrows: number;
  readonly best: number;
  readonly lastPoints: number;
}

export interface HudState {
  readonly loading: boolean;
  readonly ready: boolean;
  readonly loadingPhase: string;
  readonly loadingDetail: string;
  readonly loadingProgress: number;

  readonly playerName: string;
  readonly playerColour: string;
  readonly currentPlayerId: string;
  readonly roundNumber: number;
  readonly roundCount: number;
  readonly targetDistance: number;
  readonly players: readonly HudPlayer[];
  readonly matchNumber: number;

  readonly score: number;
  readonly arrowsShot: number;
  readonly arrowsPerRound: number;
  readonly arrowsLeft: number;
  readonly hits: number;
  readonly accuracy: number;
  readonly best: number;
  readonly lastPoints: number;
  readonly lastEvent: LastEvent;
  readonly lastPlayerName: string;
  readonly lastImpactDistance?: number; // mm from target centre

  readonly aimYawDegrees: number;
  readonly aimPitchDegrees: number;
  readonly drawing: boolean;
  readonly drawPower: number; // 0…1
  readonly poseDraw: number; // 0…1 from pose
  readonly canShoot: boolean;

  readonly targetsRemaining: number;
  readonly targetsTotal: number;

  readonly mode: GameMode;
  readonly final: boolean;

  readonly visionStatus: VisionStatus;
  readonly visionSource: CameraSource;
  readonly visionRate: number;
  readonly visionLatency: number;
  readonly visionMessage: string;

  readonly audioMuted: boolean;
  readonly toast: ToastMessage | null;
  readonly fps: number;
  readonly fineAim: boolean;
}

const initialHud = (): HudState => ({
  loading: true,
  ready: false,
  loadingPhase: "Raising the range",
  loadingDetail: "Preparing the level worker",
  loadingProgress: 0,

  playerName: "Player 1",
  playerColour: "#7dd3fc",
  currentPlayerId: "p1",
  roundNumber: 1,
  roundCount: 7,
  targetDistance: 26,
  players: [],
  matchNumber: 1,

  score: 0,
  arrowsPerRound: 7,
  arrowsShot: 0,
  arrowsLeft: 7,
  hits: 0,
  accuracy: 0,
  best: 0,
  lastPoints: 0,
  lastEvent: "none",
  lastPlayerName: "",
  lastImpactDistance: undefined,

  aimYawDegrees: 0,
  aimPitchDegrees: 0,
  drawing: false,
  drawPower: 0,
  poseDraw: 0,
  canShoot: false,

  targetsRemaining: 12,
  targetsTotal: 12,

  mode: "aim",
  final: false,

  visionStatus: "off",
  visionSource: "none",
  visionRate: 0,
  visionLatency: 0,
  visionMessage: "Connect a webcam, or use keyboard + touch.",

  audioMuted: false,
  toast: null,
  fps: 0,
  fineAim: false,
});

const [hudSignal, setHudSignal] = createSignal<HudState>(initialHud());

/** Read the HUD snapshot. Call it inside JSX so the read is tracked. */
export const hud = hudSignal;

export const updateHud = (patch: Partial<HudState>): void => {
  setHudSignal((previous) => ({ ...previous, ...patch }));
};

let toastId = 0;

export const showToast = (text: string, tone: ToastTone = "info"): void => {
  toastId += 1;
  const id = toastId;
  updateHud({ toast: { id, text, tone } });
  if (typeof window !== "undefined") {
    window.setTimeout(() => {
      if (hudSignal().toast?.id === id) updateHud({ toast: null });
    }, 4200);
  }
};

export const clearToast = (): void => updateHud({ toast: null });

export type { TrackerStats };
