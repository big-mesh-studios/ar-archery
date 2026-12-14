import { Show } from "solid-js";
import { hud } from "./state";
import styles from "./hud.module.css";

/** Full-screen bake progress; the button also unlocks browser audio. */
export function LoadingScreen(props: { onStart: () => void }) {
  const percent = () => Math.round(hud().loadingProgress * 100);

  return (
    <div class={styles.loading}>
      <div class={styles.loadingInner}>
        <span class={styles.loadingBadge}>
          <span class={styles.spinner} />
          AR Archery
        </span>
        <h1 class={styles.loadingTitle}>The King's Tournament</h1>
        <p class={styles.loadingSub}>
          A medieval horseshoe stadium rises around the range, with a royal box,
          a cheering crowd, and a castle beyond the moat. One target, one arrow
          each — and the target retreats after every round.
        </p>

        <div
          class={styles.loadingBar}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent()}
        >
          <div
            class={styles.loadingFill}
            style={{ width: `${hud().loadingProgress * 100}%` }}
          />
        </div>
        <div class={styles.loadingMeta}>
          <span>{hud().loadingPhase}</span>
          <span class={styles.loadingPercent}>{percent()}%</span>
        </div>
        <div class={styles.loadingMeta}>
          <span>{hud().loadingDetail}</span>
        </div>

        <Show when={hud().ready}>
          <div class={styles.loadingActions}>
            <button
              type="button"
              class={styles.startButton}
              onClick={props.onStart}
            >
              Enter the tournament
            </button>
            <span class={styles.startHint}>
              Hold Draw (or Space) to charge, release to shoot. Take turns, then
              watch the target move further back.
            </span>
          </div>
        </Show>

        <p class={styles.loadingHint}>
          The stadium, crowd, castle and every terrain chunk are baked once, off
          the main thread. There is no runtime meshing: the loading bar is the
          entire world being built.
        </p>
      </div>
    </div>
  );
}
