import { createSignal, For, onSettled, Show } from "solid-js";
import { hud } from "./state";
import { TrackerPip } from "./TrackerPip";
import { Toast } from "./Toast";
import { FullscreenButton } from "./FullscreenButton";
import type { ArcheryTracker } from "../vision/archery-tracker";
import type { PhoneTransport } from "../camera/phone-camera";
import styles from "./hud.module.css";

export interface HudProps {
  readonly tracker: ArcheryTracker | undefined;
  readonly onDrawStart: () => void;
  readonly onDrawRelease: () => void;
  readonly onDrawCancel: () => void;
  readonly onReset: () => void;
  readonly onToggleAudio: () => void;
  readonly onReplay: () => void;
  readonly onFineAim: (enabled: boolean) => void;
  readonly onConnectPhone: (url: string, transport: PhoneTransport) => void;
  readonly onLocalCamera: () => void;
  readonly onSimulated: () => void;
  readonly onSimulatedRelease?: () => void;
  readonly onRecalibratePose?: () => void;
  readonly onVoice?: (name: string | undefined) => void;
  readonly onVoiceLang?: (lang: string | undefined) => void;
}

const eventLabel = (event: string): string => {
  switch (event) {
    case "target":
      return "on target";
    case "rest":
      return "missed target";
    case "tree":
      return "hit a tree";
    case "water":
      return "water";
    case "ob":
      return "out of bounds";
    case "arrowOnArrow":
      return "arrow knocked out";
    default:
      return "ready";
  }
};

const drawPercent = (): number =>
  Math.round((hud().drawing ? hud().drawPower : 0) * 100);

export function Hud(props: HudProps) {
  const [panelOpen, setPanelOpen] = createSignal(false);
  const [phoneUrl, setPhoneUrl] = createSignal("");
  const [fineAim, setFineAim] = createSignal(false);
  const [pointerLocked, setPointerLocked] = createSignal(false);
  const [voices, setVoices] = createSignal<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = createSignal("");
  const [voiceLang, setVoiceLang] = createSignal("en-GB");

  const readStored = (key: string): string => {
    try {
      return window.localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  };

  onSettled(() => {
    const onPointerLock = (event: Event): void => {
      setPointerLocked((event as CustomEvent<boolean>).detail === true);
    };
    window.addEventListener("archery:pointerlock", onPointerLock);

    const cleanupVoice = (): void => {
      window.removeEventListener("archery:pointerlock", onPointerLock);
    };

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return cleanupVoice;
    }
    const stored = readStored("ar-archery:voice");
    if (stored !== "") setVoiceName(stored);
    const storedLang = readStored("ar-archery:voice-lang");
    if (storedLang !== "") setVoiceLang(storedLang);
    const loadVoices = (): void => {
      setVoices(window.speechSynthesis.getVoices());
    };
    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => {
      cleanupVoice();
      window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
    };
  });

  const sortedVoices = (): SpeechSynthesisVoice[] => {
    const rank = (voice: SpeechSynthesisVoice): number => {
      const lang = (voice.lang || "").replace(/_/g, "-").toLowerCase();
      if (lang === "en-gb") return 0;
      if (lang.startsWith("en")) return 1;
      return 2;
    };
    return [...voices()].sort(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
    );
  };

  const toggleFineAim = (enabled: boolean): void => {
    setFineAim(enabled);
    props.onFineAim(enabled);
  };

  const powerRingStyle = (): { background: string } => {
    const percent = drawPercent();
    return {
      background: `conic-gradient(#e9b949 0% ${percent}%, rgba(255, 255, 255, 0.12) ${percent}% 100%)`,
    };
  };

  const sortedPlayers = () =>
    [...hud().players].sort(
      (a, b) =>
        b.score - a.score || b.best - a.best || a.name.localeCompare(b.name),
    );

  const winner = () => sortedPlayers()[0];

  return (
    <div class={styles.hud}>
      <div class={styles.topStack}>
        <header class={styles.topBar}>
          <div class={styles.brand}>
            <span class={styles.brandMark} aria-hidden="true">
              🏹
            </span>
            <span class={styles.brandName}>AR Archery</span>
          </div>

          <div class={styles.stats} aria-label="Tournament score">
            <span class={styles.stat}>
              <strong>{hud().score}</strong>
              <small>pts</small>
            </span>
            <span class={styles.stat}>
              <strong>
                {hud().roundNumber}/{hud().roundCount}
              </strong>
              <small>round</small>
            </span>
            <span class={[styles.stat, styles.statOptional].join(" ")}>
              <strong>{hud().targetDistance}</strong>
              <small>m</small>
            </span>
          </div>

          <div class={styles.topActions}>
            <span
              class={styles.trackerDot}
              data-status={hud().visionStatus}
              title={hud().visionMessage}
              aria-label={`Pose camera: ${hud().visionStatus}`}
            />
            <button
              type="button"
              class={styles.iconButton}
              onClick={() => props.onToggleAudio()}
              title="Toggle commentary"
              aria-label="Toggle commentary"
            >
              {hud().audioMuted ? "🔇" : "🔊"}
            </button>
            <FullscreenButton />
            <button
              type="button"
              class={styles.iconButton}
              onClick={() => setPanelOpen(!panelOpen())}
              aria-expanded={panelOpen() ? "true" : "false"}
              title="Controls and settings"
              aria-label="Controls and settings"
            >
              ☰
            </button>
          </div>
        </header>

        <Show when={hud().players.length > 0}>
          <div class={styles.playerStrip} aria-label="Players and scores">
            <For each={hud().players}>
              {(player) => (
                <span
                  class={[
                    styles.playerChip,
                    player.id === hud().currentPlayerId
                      ? styles.playerChipActive
                      : "",
                  ].join(" ")}
                >
                  <span
                    class={styles.playerDot}
                    style={{ "background-color": player.colour }}
                    aria-hidden="true"
                  />
                  <span class={styles.playerChipName}>{player.name}</span>
                  <strong class={styles.playerChipScore}>{player.score}</strong>
                </span>
              )}
            </For>
          </div>
        </Show>
      </div>

      <Show when={pointerLocked()}>
        <div class={styles.lockHint}>
          Mouse aim on · <kbd>Esc</kbd> for buttons · hold <kbd>Space</kbd> to
          draw
        </div>
      </Show>

      <Show
        when={
          hud().mode === "flying" ||
          hud().mode === "settle" ||
          hud().mode === "moving"
        }
      >
        <div class={styles.phasePill}>
          {hud().mode === "moving"
            ? "The target is carried down the range…"
            : "Arrow in flight…"}
        </div>
      </Show>

      <div class={styles.bottomBar}>
        <div class={styles.lastShot} aria-live="polite">
          <Show
            when={hud().lastEvent !== "none"}
            fallback={
              <span class={styles.readyHint}>
                <strong style={{ color: hud().playerColour }}>
                  {hud().playerName}
                </strong>{" "}
                to shoot · round {hud().roundNumber} of {hud().roundCount}
              </span>
            }
          >
            <div class={styles.lastTop}>
              <Show when={hud().lastPlayerName !== ""}>
                <span class={styles.shotPlayer}>{hud().lastPlayerName}</span>
              </Show>
              <strong
                class={hud().lastPoints > 0 ? styles.pointsGood : styles.points}
              >
                +{hud().lastPoints}
              </strong>
              <span class={styles.eventLabel}>
                {eventLabel(hud().lastEvent)}
              </span>
            </div>
            <Show when={hud().lastImpactDistance !== undefined}>
              <span class={styles.muted}>
                {hud().lastImpactDistance} mm from centre
              </span>
            </Show>
          </Show>
        </div>

        <div class={styles.drawWrap}>
          <Show when={hud().drawing}>
            <div
              class={styles.powerGauge}
              role="progressbar"
              aria-label="Shot power"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={drawPercent()}
            >
              <span class={styles.powerTitle}>Power</span>
              <div class={styles.powerTrack}>
                <div
                  class={styles.powerFill}
                  style={{
                    height: `${drawPercent()}%`,
                    "background-color": `hsl(${Math.round(
                      120 * (1 - hud().drawPower),
                    )} 85% 55%)`,
                  }}
                />
              </div>
              <span class={styles.powerValue}>{drawPercent()}%</span>
              <span class={styles.powerHint}>Release</span>
            </div>
          </Show>

          <div class={styles.drawCluster} style={powerRingStyle()}>
            <button
              type="button"
              class={[
                styles.drawButton,
                hud().drawing ? styles.drawing : "",
              ].join(" ")}
              disabled={!hud().canShoot}
              onPointerDown={(event) => {
                event.preventDefault();
                if (!hud().canShoot) return;
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  // Pointer capture is best-effort.
                }
                props.onDrawStart();
              }}
              onPointerUp={(event) => {
                event.preventDefault();
                props.onDrawRelease();
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerCancel={() => props.onDrawCancel()}
              onLostPointerCapture={() => props.onDrawCancel()}
              onContextMenu={(event) => event.preventDefault()}
              aria-label="Hold to draw, release to shoot"
            >
              <span class={styles.drawMain}>
                {hud().drawing ? "Release" : "Draw"}
              </span>
              <small>{hud().drawing ? `${drawPercent()}%` : "hold"}</small>
            </button>
          </div>
        </div>
      </div>

      <Show when={hud().final}>
        <div class={styles.finalScrim}>
          <div
            class={styles.finalCard}
            role="dialog"
            aria-label="Match complete"
          >
            <span class={styles.finalKicker}>Tournament complete</span>
            <strong class={styles.finalWinner}>{winner()?.name ?? "—"}</strong>
            <span class={styles.finalMeta}>
              wins with {winner()?.score ?? 0} points · {winner()?.hits ?? 0}{" "}
              scoring arrow
              {(winner()?.hits ?? 0) === 1 ? "" : "s"} · best{" "}
              {winner()?.best ?? 0}
            </span>

            <ul class={styles.standings}>
              <For each={sortedPlayers()}>
                {(player, index) => (
                  <li class={styles.standingRow}>
                    <span class={styles.standingPlace}>{index() + 1}</span>
                    <span
                      class={styles.playerDot}
                      style={{ "background-color": player.colour }}
                      aria-hidden="true"
                    />
                    <span class={styles.standingName}>{player.name}</span>
                    <span class={styles.standingMeta}>
                      {player.hits}/{player.arrows} · best {player.best}
                    </span>
                    <strong class={styles.standingScore}>{player.score}</strong>
                  </li>
                )}
              </For>
            </ul>

            <div class={styles.finalActions}>
              <button type="button" onClick={() => props.onReplay()}>
                Play again
              </button>
              <button
                type="button"
                class={styles.ghostButton}
                onClick={() => props.onReset()}
              >
                Reset tournament
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={panelOpen()}>
        <div
          class={styles.panelScrim}
          onClick={() => setPanelOpen(false)}
          aria-hidden="true"
        />
        <aside
          class={styles.panel}
          role="dialog"
          aria-modal="true"
          aria-label="Controls and settings"
        >
          <div class={styles.panelHead}>
            <h2>Controls & settings</h2>
            <button
              type="button"
              class={styles.closeButton}
              aria-label="Close settings"
              onClick={() => setPanelOpen(false)}
            >
              ✕
            </button>
          </div>

          <div class={styles.panelBody}>
            <section class={styles.panelSection}>
              <h3>Shoot</h3>
              <p>
                <b>Mouse:</b> click the view to capture the pointer, then move
                to aim. Hold <kbd>Space</kbd> or the left button to draw;
                release to shoot. <kbd>Esc</kbd> frees the cursor for buttons.
              </p>
              <p>
                <b>Touch:</b> drag anywhere on the view to aim. Hold the round{" "}
                <b>Draw</b> button with another finger and release.
              </p>
              <p>
                <b>Keys:</b> <kbd>WASD</kbd>/arrows aim · <kbd>Shift</kbd> fine
                ·<kbd>R</kbd> reset · wheel zooms.
              </p>
              <label class={styles.checkRow}>
                <input
                  type="checkbox"
                  checked={fineAim()}
                  onChange={(event) =>
                    toggleFineAim(event.currentTarget.checked)
                  }
                />
                <span>Fine aim (quarter sensitivity)</span>
              </label>
              <div class={styles.aimMeta}>
                Aim {hud().aimYawDegrees}° yaw · {hud().aimPitchDegrees}° pitch
              </div>
              <button
                type="button"
                class={styles.panelButton}
                onClick={() => props.onReset()}
              >
                Reset tournament
              </button>
            </section>

            <section class={styles.panelSection}>
              <h3>Pose camera</h3>
              <p>
                Keyboard + touch always work. Add Google MediaPipe pose with a
                webcam, or reuse <code>AR Golf Phone Cam</code> from
                <code> ../ar-golf/apps/phone-cam</code> on the same Wi-Fi.
              </p>
              <TrackerPip tracker={props.tracker} status={hud().visionStatus} />
              <div class={styles.buttonRow}>
                <button
                  type="button"
                  onClick={() => void props.onLocalCamera()}
                >
                  This PC's webcam
                </button>
                <button type="button" onClick={() => props.onSimulated()}>
                  Simulated
                </button>
                <button
                  type="button"
                  onClick={() => props.onSimulatedRelease?.()}
                >
                  Simulated release
                </button>
                <button
                  type="button"
                  onClick={() => props.onRecalibratePose?.()}
                >
                  Recalibrate pose aim
                </button>
              </div>
              <div class={styles.buttonRow}>
                <input
                  type="text"
                  placeholder="http://<phone-ip>:8765"
                  value={phoneUrl()}
                  onInput={(event) => setPhoneUrl(event.currentTarget.value)}
                />
                <button
                  type="button"
                  onClick={() => props.onConnectPhone(phoneUrl(), "webrtc")}
                >
                  WebRTC
                </button>
                <button
                  type="button"
                  onClick={() => props.onConnectPhone(phoneUrl(), "jpeg")}
                >
                  JPEG
                </button>
              </div>
              <p class={styles.cameraStatus}>{hud().visionMessage}</p>
              <p class={styles.cameraStatus}>
                {hud().visionRate.toFixed(1)}/s ·{" "}
                {Math.round(hud().visionLatency)} ms latency ·{" "}
                {hud().visionSource}
              </p>
            </section>

            <section class={styles.panelSection}>
              <h3>Commentary voice</h3>
              <p>
                Prefer an English (England) male voice when available; otherwise
                your platform's configured voices are used. Per-line annotations
                like <code>[[voice=Daniel lang=en-GB]]</code> can override.
              </p>
              <div class={styles.buttonRow}>
                <select
                  value={voiceName()}
                  onChange={(event) => {
                    const name = event.currentTarget.value;
                    setVoiceName(name);
                    props.onVoice?.(name === "" ? undefined : name);
                  }}
                >
                  <option value="">Prefer English (England) male</option>
                  {sortedVoices().map((voice) => (
                    <option value={voice.name}>
                      {voice.name} ({voice.lang || "?"})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setVoiceName("");
                    props.onVoice?.(undefined);
                  }}
                >
                  Reset
                </button>
              </div>
              <div class={styles.buttonRow}>
                <select
                  value={voiceLang()}
                  onChange={(event) => {
                    const lang = event.currentTarget.value;
                    setVoiceLang(lang);
                    props.onVoiceLang?.(lang === "" ? undefined : lang);
                  }}
                >
                  <option value="en-GB">English (England) · en-GB</option>
                  <option value="en-US">English (US) · en-US</option>
                  <option value="en">English · en</option>
                  <option value="">System default</option>
                </select>
              </div>
            </section>
          </div>
        </aside>
      </Show>

      <Toast />
    </div>
  );
}
