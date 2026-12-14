import { createSignal, onSettled, Show } from "solid-js";
import type { BakedLevel, LevelProgress } from "@ar-archery/course";
import type { RoundPlayer } from "@ar-archery/engine";
import type { PoseAimReading } from "@ar-archery/vision";
import { PoseAimCalibrator } from "@ar-archery/vision";
import { createWorld, type ArcheryWorld } from "./game/world";
import type { LevelRequest, LevelResponse } from "./game/level-protocol";
import { ArcheryTracker } from "./vision/archery-tracker";
import { hud, showToast, updateHud } from "./ui/state";
import { Hud } from "./ui/Hud";
import { LoadingScreen } from "./ui/LoadingScreen";
import { SetupScreen } from "./ui/SetupScreen";
import appStyles from "./ui/app.module.css";

/** Maps a worker phase onto the single 0…1 loading bar. */
const progressFor = (
  progress: LevelProgress,
): { readonly value: number; readonly detail: string } => {
  const fraction =
    progress.total <= 0 ? 0 : Math.min(1, progress.done / progress.total);

  if (progress.phase === "Baking height field") {
    return {
      value: fraction * 0.7,
      detail: `${progress.done.toLocaleString()} / ${progress.total.toLocaleString()} samples`,
    };
  }
  if (progress.phase === "Planting trees") {
    return { value: 0.72, detail: "Scattering trees over the wooded shelves" };
  }
  if (progress.phase === "Raising the tournament ground") {
    return {
      value: 0.74,
      detail: "Levelling the arena, lane and castle clearing",
    };
  }
  if (progress.phase === "Meshing chunks") {
    return {
      value: 0.75 + fraction * 0.25,
      detail: `${progress.done} / ${progress.total} chunk LODs`,
    };
  }
  return { value: fraction, detail: `${progress.done} / ${progress.total}` };
};

export default function App() {
  let canvas: HTMLCanvasElement | undefined;
  let world: ArcheryWorld | undefined;
  let worker: Worker | undefined;
  let tracker: ArcheryTracker | undefined;
  let pendingLevel: BakedLevel | undefined;
  let disposed = false;
  let poseAim: PoseAimCalibrator | undefined;

  const [bootError, setBootError] = createSignal<string | null>(null);
  const [setupComplete, setSetupComplete] = createSignal(false);
  let sessionPlayers: readonly RoundPlayer[] = [];

  const enterSetup = (players: readonly RoundPlayer[]): void => {
    sessionPlayers = players;
    setSetupComplete(true);
    updateHud({
      loadingPhase: "Raising the tournament ground",
      loadingDetail:
        players.length === 1
          ? "One archer, seven rounds, one moving target."
          : `${players.length} archers, seven rounds, one moving target.`,
    });
  };

  const startDraw = (): void => {
    world?.dispatchDrawStart();
  };
  const releaseDraw = (): void => {
    world?.dispatchDrawRelease();
  };
  const cancelDraw = (): void => {
    world?.dispatchDrawCancel();
  };

  const startWorld = (): void => {
    if (disposed || pendingLevel === undefined || world !== undefined) return;
    if (canvas === undefined) {
      setBootError("The WebGL canvas was not mounted.");
      return;
    }
    if (sessionPlayers.length === 0) {
      setBootError("No archers were entered for the tournament.");
      return;
    }
    try {
      world = createWorld(canvas, pendingLevel, sessionPlayers);
      world.startAudio(); // inside the Start button's gesture
      updateHud({
        loading: false,
        ready: false,
        loadingProgress: 1,
        loadingPhase: "Ready",
        loadingDetail:
          sessionPlayers.length === 1
            ? "One archer, seven rounds, one moving target."
            : `${sessionPlayers.length} archers, seven rounds, one moving target.`,
      });
      showToast(
        "Drag or move the mouse to aim. Hold Draw (or Space), release to shoot.",
        "info",
      );
    } catch (error) {
      setBootError(
        `Could not create the WebGL world: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  onSettled(() => {
    poseAim = new PoseAimCalibrator();

    tracker = new ArcheryTracker({
      onStats: (stats) => {
        if (disposed) return;
        updateHud({
          visionStatus: stats.status,
          visionSource: stats.source,
          visionRate: stats.rate,
          visionLatency: stats.latencyMs,
          visionMessage:
            stats.message ?? "Connect a webcam, or use keyboard + touch.",
        });
      },
      onSample: (draw) => {
        if (disposed) return;
        updateHud({ poseDraw: draw });
      },
      onFrame: (frame) => {
        if (disposed || world === undefined) return;
        const landmarks = frame.detection.landmarks;
        if (landmarks.length < 33) {
          world.setPoseAim(undefined, 0.08);
          return;
        }
        const reading: PoseAimReading | undefined = poseAim?.read(landmarks);
        world.setPoseAim(reading, 0.08);
      },
      onRelease: (power) => {
        if (disposed || world === undefined) return;
        // MediaPipe draw-and-release, with keyboard + touch still available.
        world.shootFromPose(power);
      },
    });
    tracker.useSimulated();

    // Keyboard + touch drawing is wired in the world; keep app events aligned.
    const onArcheryDrawStart = (): void => startDraw();
    const onArcheryDrawRelease = (): void => releaseDraw();
    const onArcheryDrawCancel = (): void => cancelDraw();
    window.addEventListener("archery:drawstart", onArcheryDrawStart);
    window.addEventListener("archery:drawrelease", onArcheryDrawRelease);
    window.addEventListener("archery:drawcancel", onArcheryDrawCancel);

    try {
      worker = new Worker(new URL("./game/level-worker.ts", import.meta.url), {
        type: "module",
      });
    } catch (error) {
      setBootError(
        `Could not start the level worker: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return () => {
        window.removeEventListener("archery:drawstart", onArcheryDrawStart);
        window.removeEventListener("archery:drawrelease", onArcheryDrawRelease);
        window.removeEventListener("archery:drawcancel", onArcheryDrawCancel);
      };
    }

    worker.onmessage = (event: MessageEvent<LevelResponse>) => {
      const message = event.data;
      if (message.type === "progress") {
        const { value, detail } = progressFor(message);
        updateHud({
          loading: true,
          loadingPhase: message.phase,
          loadingDetail: detail,
          loadingProgress: value,
        });
        return;
      }
      if (message.type === "done") {
        worker?.terminate();
        worker = undefined;
        pendingLevel = message.level;
        updateHud({
          loading: true,
          ready: true,
          loadingPhase: "World baked",
          loadingDetail: "Arrowfield is ready to play.",
          loadingProgress: 1,
        });
        return;
      }
      setBootError(message.message);
      updateHud({
        loadingPhase: "Level failed",
        loadingDetail: message.message,
      });
    };

    worker.onerror = (event) => {
      setBootError(event.message || "The level worker crashed.");
    };

    worker.postMessage({ type: "bake" } satisfies LevelRequest);

    return () => {
      disposed = true;
      window.removeEventListener("archery:drawstart", onArcheryDrawStart);
      window.removeEventListener("archery:drawrelease", onArcheryDrawRelease);
      window.removeEventListener("archery:drawcancel", onArcheryDrawCancel);
      worker?.terminate();
      worker = undefined;
      tracker?.dispose();
      tracker = undefined;
      pendingLevel = undefined;
      world?.dispose();
      world = undefined;
    };
  });

  return (
    <div class={appStyles.app}>
      <canvas class={appStyles.canvas} ref={(element) => (canvas = element)} />
      <div class={appStyles.shade} />

      <Show when={!setupComplete()}>
        <SetupScreen onStart={enterSetup} />
      </Show>

      <Show when={setupComplete() && !hud().loading}>
        <Hud
          tracker={tracker}
          onDrawStart={startDraw}
          onDrawRelease={releaseDraw}
          onDrawCancel={cancelDraw}
          onReset={() => world?.resetRound()}
          onToggleAudio={() => world?.toggleAudio()}
          onReplay={() => window.location.reload()}
          onFineAim={(enabled) =>
            window.dispatchEvent(
              new CustomEvent("archery:fineaim", { detail: enabled }),
            )
          }
          onConnectPhone={(url, transport) =>
            void tracker?.enablePhone(url, transport)
          }
          onLocalCamera={() => void tracker?.enable()}
          onSimulated={() => tracker?.useSimulated()}
          onSimulatedRelease={() => tracker?.simulateRelease(0.82)}
          onRecalibratePose={() => {
            poseAim?.reset();
            world?.clearPoseAim();
          }}
          onVoice={(name) => world?.setPreferredVoice(name)}
          onVoiceLang={(lang) => world?.setPreferredVoiceLang(lang)}
        />
      </Show>

      <Show when={setupComplete() && hud().loading}>
        <LoadingScreen onStart={startWorld} />
      </Show>

      <Show when={bootError()}>
        {(error) => (
          <div class={appStyles.bootError}>
            <pre>{error()}</pre>
          </div>
        )}
      </Show>
    </div>
  );
}
