/**
 * Pre-match setup: any number of named archers. Empty names fall back to
 * "Player N" and duplicates are allowed, because ids and colours are assigned
 * by row order. Drafts live in a Solid store so each row edits in place; a
 * fresh-object signal would remount the row on every keystroke and steal focus
 * from the input.
 */

import { createStore, For } from "solid-js";
import {
  PLAYER_COLOURS,
  createRoundPlayers,
  type RoundPlayer,
} from "@ar-archery/engine";
import styles from "./hud.module.css";

export interface SetupScreenProps {
  readonly onStart: (players: readonly RoundPlayer[]) => void;
}

interface PlayerDraft {
  name: string;
}

const QUICK_ADD = ["Robin", "Marian", "Little John", "Will Scarlet", "Guest"];

const colourFor = (index: number): string =>
  PLAYER_COLOURS[index % PLAYER_COLOURS.length]!;

export function SetupScreen(props: SetupScreenProps) {
  const [drafts, setDrafts] = createStore<PlayerDraft[]>([
    { name: "Player 1" },
    { name: "Player 2" },
  ]);

  const updateName = (index: number, name: string): void => {
    setDrafts((list) => {
      const draft = list[index];
      if (draft !== undefined) draft.name = name;
    });
  };

  const addPlayer = (name?: string): void => {
    setDrafts((list) => {
      list.push({ name: name ?? `Player ${list.length + 1}` });
    });
  };

  const removePlayer = (index: number): void => {
    setDrafts((list) =>
      list.length <= 1 ? list : list.filter((_, i) => i !== index),
    );
  };

  const movePlayer = (index: number, direction: -1 | 1): void => {
    setDrafts((list) => {
      const target = index + direction;
      if (target < 0 || target >= list.length) return;
      const [entry] = list.splice(index, 1);
      if (entry !== undefined) list.splice(target, 0, entry);
    });
  };

  const start = (event: Event): void => {
    event.preventDefault();
    props.onStart(createRoundPlayers(drafts.map((draft) => draft.name)));
  };

  return (
    <div class={styles.setup}>
      <form class={styles.setupCard} onSubmit={start}>
        <header class={styles.setupHeader}>
          <span class={styles.loadingBadge}>
            <span class={styles.spinner} />
            AR Archery
          </span>
          <h1 class={styles.setupTitle}>Who rides for the tournament?</h1>
          <p class={styles.setupSub}>
            Add any number of archers. Each takes one arrow per round at the
            same target, and after everyone has shot the target is carried
            further down the range. Empty names fall back to “Player N”.
          </p>
        </header>

        <div class={styles.playerList}>
          <For each={drafts}>
            {(draft, index) => (
              <div class={styles.playerRow}>
                <span
                  class={styles.playerOrdinal}
                  style={{ "background-color": colourFor(index()) }}
                  aria-hidden="true"
                >
                  {index() + 1}
                </span>
                <label class={styles.playerNameField}>
                  <span class={styles.srOnly}>Player {index() + 1} name</span>
                  <input
                    type="text"
                    value={draft.name}
                    maxlength="40"
                    placeholder={`Player ${index() + 1}`}
                    autocomplete="off"
                    onInput={(event) =>
                      updateName(index(), event.currentTarget.value)
                    }
                  />
                </label>
                <span class={styles.rowActions}>
                  <button
                    type="button"
                    class={styles.setupIconButton}
                    title="Move up"
                    aria-label={`Move player ${index() + 1} up`}
                    disabled={index() === 0}
                    onClick={() => movePlayer(index(), -1)}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    class={styles.setupIconButton}
                    title="Move down"
                    aria-label={`Move player ${index() + 1} down`}
                    disabled={index() === drafts.length - 1}
                    onClick={() => movePlayer(index(), 1)}
                  >
                    ▼
                  </button>
                  <button
                    type="button"
                    class={`${styles.setupIconButton} ${styles.setupIconButtonDanger}`}
                    title="Remove player"
                    aria-label={`Remove player ${index() + 1}`}
                    disabled={drafts.length <= 1}
                    onClick={() => removePlayer(index())}
                  >
                    ✕
                  </button>
                </span>
              </div>
            )}
          </For>
        </div>

        <div class={styles.setupAddRow}>
          <button
            type="button"
            class={styles.setupGhostButton}
            onClick={() => addPlayer()}
          >
            + Add player
          </button>
          <For each={QUICK_ADD}>
            {(label) => (
              <button
                type="button"
                class={`${styles.setupGhostButton} ${styles.setupGhostChip}`}
                onClick={() => addPlayer(label)}
              >
                + {label}
              </button>
            )}
          </For>
        </div>

        <footer class={styles.setupFooter}>
          <p class={styles.controlsHint}>
            Hold <strong>Space</strong> or <strong>Draw</strong> to charge,
            release to shoot · drag to aim · each round the target moves back ·
            webcam optional
          </p>
          <button type="submit" class={styles.setupStart}>
            Enter the lists
            <span class={styles.startCount}>
              {drafts.length} archer{drafts.length === 1 ? "" : "s"}
            </span>
          </button>
        </footer>
      </form>
    </div>
  );
}
