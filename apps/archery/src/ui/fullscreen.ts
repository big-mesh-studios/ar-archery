/**
 * Fullscreen toggling, with an optional screen-orientation lock.
 *
 * The browser will only leave fullscreen through `document.exitFullscreen`,
 * and an orientation lock is refused outside fullscreen, so both are wrapped in
 * feature detection and reported rather than thrown. Shared by the HUD button
 * so its pressed state and the browser's own Escape gesture stay in agreement.
 */

export type ScreenOrientation = "landscape" | "portrait";

interface Orientable {
  lock?(orientation: ScreenOrientation): Promise<void>;
  unlock?(): void;
}

const screenOrientation = (): Orientable | undefined =>
  (screen as Screen & { orientation?: Orientable }).orientation;

const lockOrientation = async (wanted: ScreenOrientation): Promise<boolean> => {
  const api = screenOrientation();
  if (api === undefined || api.lock === undefined) return false;
  try {
    await api.lock(wanted);
    return true;
  } catch {
    return false;
  }
};

export interface FullscreenControl {
  /** Whether the document is currently fullscreen. */
  readonly active: boolean;
  enter(orientation?: ScreenOrientation): Promise<boolean>;
  exit(): Promise<boolean>;
}

export const createFullscreenControl = (): FullscreenControl => ({
  get active() {
    return (
      typeof document !== "undefined" && document.fullscreenElement !== null
    );
  },
  async enter(orientation = "landscape") {
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      return false;
    }
    await lockOrientation(orientation);
    return true;
  },
  async exit() {
    screenOrientation()?.unlock?.();
    try {
      await document.exitFullscreen();
      return true;
    } catch {
      return false;
    }
  },
});

/** The control shared by the HUD's toggle button. */
export const fullscreen: FullscreenControl = createFullscreenControl();
