# AR Archery

An open-world **AR Archery** game with a finite, hilly, procedurally generated
world, scattered scoring targets, **Rapier** arrow physics, a Solid 2 HUD,
keyboard + touch aiming, **Google MediaPipe** pose tracking, and tournament
commentary with a preferred English (England) male voice.

Built on the same tech stack and level design as `../ar-golf` ("Fairway
Mirage"): pnpm monorepo, Vite, Solid 2.0, `@random-mesh/rmsl`, precomputed
chunk LODs, seeded Perlin terrain, ponds, trees, MediaPipe Pose Landmarker,
optional phone camera. The pure `@ar-archery/course`, `@ar-archery/engine`,
and `@ar-archery/vision` packages hold testable logic; rendering, physics wiring
and HUD live in `apps/archery`.

The full design notes are in [`PLAN.md`](./PLAN.md).

## Requirements

- Node.js 24 or newer
- pnpm 11

## Run

```bash
pnpm install
pnpm dev
```

Open the game, press **Start match**. Twelve arrows, twelve scoring targets
across the open world; classic ten-ring targets (innermost 10, outer 1; gold,
red, blue, black, white). Shoot at higher score rings; extra arrows are not
added, so choose each shot.

### Controls

**Keyboard**

| Input                                   | Action                         |
| --------------------------------------- | ------------------------------ |
| `ArrowLeft/Right`, `A` / `D`            | Aim left / right (yaw)         |
| `ArrowUp/Down`, `W` / `S`               | Aim up / down (pitch)          |
| `Shift`                                 | Fine aim (quarter sensitivity) |
| `Space`, `Enter`, or `F` (hold/release) | Draw + release                 |
| `R`                                     | Reset round                    |
| `Esc`                                   | Release pointer lock           |

**Mouse + touch**

- **Mouse:** click the view once to capture the pointer; raw `movementX/Y`
  aim with no screen-edge limits. **Esc** frees the cursor so the HUD can be
  used; click again to re-capture. If capture is refused, click-drag aims.
  The wheel zooms.
- **Touch:** one-finger drag anywhere on the view aims. Hold the round **Draw**
  button with another finger and release; there are no on-screen aim buttons
  covering the world. A small settings sheet (☰) holds camera, voice, reset and
  Fine aim; the main HUD is just a status pill, a last-shot card and Draw.
- **Hold to draw:** `Space` / `Enter` / `F` on the keyboard, the left mouse
  button while captured, or the HUD Draw button. Draw power ramps up over
  ~950 ms; release to shoot — hold longer for more power.
- **Pointer + touch are precise-aiming options, not a replacement** for
  keyboard or MediaPipe.
- **Fullscreen:** the ⛶ button in the top bar toggles fullscreen (a landscape
  orientation lock is requested on phones; browsers may ignore it). Escape or
  the same button leaves it.

**Shooting model.** Hold to draw; release to shoot. Draw power ramps 12%…100%
over ~950 ms; aim elevation + yaw set arrow launch; light wind is applied.
Arrows are real Rapier dynamic bodies; gravity, drag, terrain, ponds, bounds,
scoring targets and other resting arrows are tested per fixed step. Hitting a
centred ring scores; classic WA ten-ring scoring (10 innermost … 1 outermost;
gold/red/blue/black/white).

**Bonus.** When an incoming arrow lands straight onto another resting arrow, an
`arrowOnArrow` event fires; `@random-mesh/rmsl-bvh-csg` **splits the struck
arrow into two pieces with two CSG intersections either side of the hit point
plus a slight rotation about it**. Tournament commentary also calls it.

### Google MediaPipe pose tracking (alternative input)

1. `pnpm pose:assets` — downloads the MediaPipe **Pose Landmarker Lite** model
   into `apps/archery/public/mediapipe/`. Not committed; without it the game
   runs in simulated mode.
2. Open **Camera** in the HUD, choose **Use this PC's webcam**, or connect a
   phone. The game starts keyboard + touch + simulated; pose never blocks.

**Pose gesture.** A right-handed archer holds the bow in the left hand and
draws with the right. MediaPipe wrist separation (normalised draw) drives
**draw + release**: `DrawReleaseRecorder` arms on draw, tracks maximum draw,
fires `onRelease` when a genuinely drawn bow snaps back. Power comes from draw
depth. Low-confidence frames are ignored; casual waves don't shoot; keyboard +
touch + **Simulated release** + **Draw** remain.

**Pose aim (novelty, not perfect).** `PoseAimCalibrator` reads head + shoulder

- bow-arm signals and offers `yawOffset` / `pitchOffset`; world `setPoseAim`
  adds smoothed pose offsets to keyboard + touch aim. **Recalibrate pose aim**
  resets neutral. Accuracy is best-effort; webcam pose aim is tricky.

### Phone camera (reuse ar-golf)

PCs without a webcam can reuse Fairway Mirage's Android app:
`../ar-golf/apps/phone-cam` (**AR Golf Phone Cam**), not rebuilt here.

1. Build + install `apps/phone-cam` in `../ar-golf`, or install `phone-cam-latest`
   from `https://github.com/clinuxrulz/ar-golf/releases/tag/phone-cam-latest`.
2. Phone + PC on the same Wi-Fi/hotspot; grant camera permission.
3. **WebRTC:** phone _Start WebRTC_, game _Connect WebRTC_ with
   `http://<phone-ip>:8765`.
4. **JPEG fallback:** phone _Start JPEG fallback_, game _JPEG fallback_ with
   `http://<phone-ip>:8765` (websocket `ws://<phone-ip>:8766/camera` derived).
   If WebRTC stays _connecting_, stop + restart in JPEG mode + JPEG button.
5. Local HTTP pages recommended; HTTPS pages can't use `http://`/`ws://` phone
   URLs (mixed content). Foreground app. Local webcam still available.

### Commentary

Browser **`speechSynthesis`** tournament commentary. Cues: match start, archer
ready, nock, draw, release, per-arrow score `score0`…`score10`, `arrowOnArrow`,
`matchOver`, `newBest`. Lines carry ar-golf-style tone annotations:

```text
[[pitch=1.18 rate=1.06]]Gold, gold, gold!|[[pause=150]]That's a perfect ten.
[[voice="Google UK English Male" lang=en-GB]]Hello.
```

**Preferred voice.** Browsers don't expose voice _gender_; we prefer an
English/England **`en-GB`** **male-named** voice when offered, otherwise
fall back: `Google UK English Male`, `Microsoft George`, `Daniel`, `Arthur`,
`Oliver`, `Gordon`, `Malcolm`, `en-GB`, English, system default, anything.
Candidates depend on voices installed on your PC/phone; **no voice is
downloaded**. It is _not_ merely "whatever voice the PC uses" if a preferred
`en-GB` male voice exists; it picks it. A **Commentary voice** picker + language
(`en-GB`, `en-US`, `en`, system) in **Camera**; or:

```ts
world.setPreferredVoice("Google UK English Male"); // name / voiceURI / match
world.setPreferredVoice(/daniel/i);
world.setPreferredVoiceLang("en-GB");
```

`TournamentAudio({ preferredVoice, lang })`; per-line `[[voice=… lang=…]]`.
Stored in `localStorage` (`ar-archery:voice`, `ar-archery:voice-lang`);
muted state `ar-archery:muted`. Per-line annotations override. Recommend
installing an English (United Kingdom) male voice on your OS/browser for best
match; some platforms only expose `en-GB` without gender metadata.

**Mute** with the speaker button; remembered for next visit.

### Sound effects

Howler plays six original, procedural Ogg Vorbis files from
`public/sounds/`: bow release, a seamless flight-rush loop, and impacts on
target, ground, tree and water. The mute button silences speech and effects
together. The files are CC0 and can be regenerated (numpy + ffmpeg) with:

```sh
python3 apps/archery/scripts/generate-sfx.py
```

See `public/sounds/ATTRIBUTION.txt` for details.

## Architecture

```text
apps/archery/
  src/game/world.ts            # scene, shot, targets, scoring, commentary
  src/game/arrow-physics.ts    # **Rapier** arrow world + event checks
  src/game/course-view.ts      # terrain chunks + ponds + trees + LODs
  src/game/target-view.ts      # painted targets + stands
  src/game/arrow-render.ts     # flight + resting arrows
  src/game/arrow-split.ts      # rmsl-bvh-csg arrow knockout
  src/game/level-worker.ts     # bake + pad + all chunks + all LODs
  src/game/camera.ts           # address + arrow lock-on flight camera
  src/game/shooter-view.ts     # low-poly archer, bow, quiver, draw pose
  src/game/input.ts            # keyboard + mouse capture + touch drag + draw
  src/game/audio.ts            # tournament speech + voice preference
  src/game/sfx.ts              # Howler arrow effects, flight loop + mute
  src/game/commentary.ts       # script + tone/voice annotation language
  src/vision/archery-tracker.ts# MediaPipe + phone + simulated pose source
  src/vision/pose-worker.ts    # Google Pose Landmarker worker (GPU→CPU)
  src/camera/phone-camera.ts   # WebRTC + JPEG phone (reuse ar-golf app)
  src/render/                  # RMSL viewport + terrain + water + haze
  src/ui/                      # Solid 2 HUD + loading + PiP + toasts
  scripts/generate-sfx.py      # CC0 procedural release/flight/impact sounds
  public/sounds/               # generated Ogg files + ATTRIBUTION.txt

packages/course/    # pure seeded world, baking, pads, sampling, mesh, LODs, trees
packages/engine/    # pure arrow shot vocab, checks, Rapier-independent preview,
                    # targets, scoring, tree hits, arrow-on-arrow
packages/vision/    # pose vocabulary + draw-release + pose-aim + simulated
```

## Level design

Finite square world, `DEFAULT_WORLD`, `x/z ∈ [-320, 320]` (640 × 640 m),
1 m baked grid; hilly seeded fBm + flat patches; ponds; deterministic trees;
40 m chunks; **three LODs** at 2 / 4 / 8 m vertex spacing, skirts; all chunks
and LODs baked once in a worker; no runtime meshing. `flattenPad` carves a
clear 14 m shooting pad at the origin; `createTargets` scatters deterministic
targets across rough, fairway, clearings and shoreline shelves at varied
distances (24–140 m+), heights, sizes, with line-of-sight checks that reject
hills and tree trunks/canopies, tree avoidance and slope filtering. Open world + horizon; boundary apron is intentionally
lightweight. Pure `@ar-archery/course` has no Solid / RMSL / DOM imports.

## Deploying to GitHub Pages

Pushes to `main` deploy the web game to GitHub Pages through
`.github/workflows/pages.yml` (or run it by hand from **Actions → Deploy web
game to GitHub Pages → Run workflow**). The workflow installs dependencies with
corepack, runs the type checks and tests, tries to download the MediaPipe pose
model, builds `apps/archery/dist`, and pushes it to the `gh-pages` branch with
`peaceiris/actions-gh-pages`.

Enable it once in **Settings → Pages → Build and deployment → Deploy from a
branch → `gh-pages`**. The first successful workflow run creates the branch; if
Pages is still set to “GitHub Actions”, switch it to the `gh-pages` branch.
If the pose-model download fails, the game still deploys and runs in simulated
mode.

## Checks

```bash
pnpm check-types
pnpm test
pnpm build
```

## Pose model + phone assets

```bash
pnpm pose:assets   # download pose_landmarker_lite.task
```

Reuse `../ar-golf/apps/phone-cam`; no Android app is rebuilt in this repo.

## License

[MIT](./LICENSE).
