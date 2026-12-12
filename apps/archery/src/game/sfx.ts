/**
 * Arrow sound effects on Howler, following the ar-golf audio pattern.
 *
 * The Ogg files in `public/sounds/` are synthesised by
 * `scripts/generate-sfx.py` (CC0). Howler decodes them in the background while
 * the level bakes; playback still waits for a real gesture because browsers
 * block audio until then. Muting is owned by `TournamentAudio`, so the world
 * forwards its state here and the two always agree.
 */

import { Howl, Howler } from "howler";
import type { ArrowEventKind } from "@ar-archery/engine";

type SfxName = "release" | "flight" | "target" | "ground" | "tree" | "water";

export interface ArrowSfxOptions {
  /** Start muted, mirroring the stored commentary mute. */
  readonly muted?: boolean;
}

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

export class ArrowSfx {
  private readonly sounds: Record<SfxName, Howl>;
  private muted: boolean;
  private unlocked = false;
  /** Playback id of the looping flight rush, if one is running. */
  private flightId: number | undefined;
  /** Target volume of the current flight loop, used when fading it out. */
  private flightVolume = 0;

  /**
   * Resumes the Howler audio context. Must be called from a user gesture;
   * `ArcheryWorld.startAudio()` does this from the Start button, and one-shot
   * listeners cover players who arrive through another path.
   */
  readonly unlock = (): void => {
    if (this.unlocked) return;
    this.unlocked = true;
    const context = Howler.ctx as AudioContext | undefined;
    if (context?.state === "suspended") void context.resume();
  };

  constructor(options: ArrowSfxOptions = {}) {
    this.muted = options.muted ?? false;
    this.sounds = {
      release: this.createSound("release"),
      flight: this.createSound("flight", { loop: true, volume: 0 }),
      target: this.createSound("target"),
      ground: this.createSound("ground"),
      tree: this.createSound("tree"),
      water: this.createSound("water"),
    };

    if (typeof window !== "undefined") {
      window.addEventListener("pointerdown", this.unlock, {
        capture: true,
        once: true,
      });
      window.addEventListener("keydown", this.unlock, {
        capture: true,
        once: true,
      });
      window.addEventListener("touchstart", this.unlock, {
        capture: true,
        once: true,
      });
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (muted) {
      this.stopFlight();
      for (const sound of Object.values(this.sounds)) sound.stop();
    }
  }

  /** Bow release: a little brighter and louder at full draw. */
  release(power: number): void {
    const strength = clamp(power, 0, 1);
    this.play("release", 0.94 + strength * 0.12, 0.42 + strength * 0.24);
  }

  /** Start the seamless air-rush loop; safe to call more than once. */
  startFlight(power = 1): void {
    if (this.muted || this.flightId !== undefined) return;
    const strength = clamp(power, 0, 1);
    const sound = this.sounds.flight;
    const id = sound.play();
    if (typeof id !== "number") return;
    this.flightId = id;
    this.flightVolume = 0.09 + strength * 0.07;
    sound.rate(0.94 + strength * 0.12, id);
    sound.volume(0, id);
    sound.fade(0, this.flightVolume, 160, id);
  }

  stopFlight(): void {
    const id = this.flightId;
    this.flightId = undefined;
    if (id === undefined) {
      this.sounds.flight.stop();
      return;
    }
    const sound = this.sounds.flight;
    const current = sound.volume(id);
    const from = typeof current === "number" ? current : this.flightVolume;
    sound.once(
      "fade",
      (fadeId) => {
        if (fadeId === id) sound.stop(id);
      },
      id,
    );
    sound.fade(from, 0, 100, id);
  }

  /** Terminal impact. Targets and arrow-on-arrow share the sharp knock. */
  impact(result: ArrowEventKind): void {
    switch (result) {
      case "target":
        this.play("target", 1, 0.72);
        break;
      case "tree":
        this.play("tree", 1, 0.68);
        break;
      case "water":
        this.play("water", 1, 0.62);
        break;
      case "arrowOnArrow":
        this.play("target", 1.18, 0.78);
        break;
      case "ob":
        this.play("ground", 0.94, 0.45);
        break;
      default:
        this.play("ground", 1, 0.6);
        break;
    }
  }

  dispose(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", this.unlock, {
        capture: true,
      });
      window.removeEventListener("keydown", this.unlock, { capture: true });
      window.removeEventListener("touchstart", this.unlock, {
        capture: true,
      });
    }
    this.stopFlight();
    for (const sound of Object.values(this.sounds)) {
      sound.stop();
      sound.unload();
    }
  }

  private createSound(
    name: SfxName,
    options: Partial<ConstructorParameters<typeof Howl>[0]> = {},
  ): Howl {
    return new Howl({
      src: [`./sounds/${name}.ogg`],
      preload: true,
      ...options,
      onloaderror: (_id, error) =>
        console.warn(`Could not load sounds/${name}.ogg`, error),
    });
  }

  private play(name: SfxName, rate: number, volume: number): void {
    if (this.muted) return;
    const sound = this.sounds[name];
    const id = sound.play();
    if (typeof id !== "number") return;
    sound.rate(rate, id);
    sound.volume(volume, id);
  }
}
