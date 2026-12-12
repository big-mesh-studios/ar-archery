import { Show } from "solid-js";
import { hud } from "./state";
import styles from "./hud.module.css";

/** One transient message, keyed by id so a new toast restarts. */
export function Toast() {
  return (
    <Show when={hud().toast}>
      {(toast) => (
        <div
          class={[
            styles.toast,
            toast().tone === "warn"
              ? styles.toastWarn
              : toast().tone === "good"
                ? styles.toastGood
                : styles.toastInfo,
          ].join(" ")}
        >
          {toast().text}
        </div>
      )}
    </Show>
  );
}
