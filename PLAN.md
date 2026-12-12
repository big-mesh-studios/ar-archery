# AR Archery — implementation plan

A finite open-world archery game sharing Fairway Mirage's (`../ar-golf`) tech
stack and level pipeline, with real Rapier arrow physics, classic ten-ring
scoring targets, keyboard + touch + Google MediaPipe pose input, and
tournament speech commentary.

---

## 1. Product shape

- **Genre:** single-player open-world archery round. 12 arrows, 12 scoring
  targets; classic ten-ring score (10 innermost … 1; gold, red, blue, black,
  white). Tournament commentary.
- **World:** finite procedural hills + flats, ponds, trees; 640 × 640 m;
  shooting pad at origin; targets across varied range/direction/height.
- **Loop:** nock + aim → draw (keyboard / touch / pose) → release → watch
  arrow fly + land → score → next arrow → match complete.
- **Aiming:** keyboard nudges, canvas drag, pointer lock, touch drag, Fine
  aim; pose aim offsets (novelty); pose draw-release. Keyboard + touch +
  MediaPipe are co-equal; pose aim need not be perfect.
- **Non-goals first slice:** multiplayer, networking, moving targets,
  tournament brackets, level editor, photoreal assets, remaking ar-golf's
  phone-cam app, perfect pose aim.

## 2. Hard constraints

| Constraint                             | Consequence                                                                                                    |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Rendering **RMSL** `@random-mesh/rmsl` | `NodeMaterial` terrain + water; no raw GLSL; chunks + water + trees + targets + arrows.                        |
| HUD **Solid 2.0**                      | `solid-js@2.0.0-beta` + `@solidjs/web`; `vite-plugin-solid`; Solid 2 forms only.                               |
| **Rapier** physics                     | `@dimforge/rapier3d-deterministic`; arrow dynamic body + CCD; fixed steps; gravity; drag; wind; custom events. |
| **rmsl-bvh-csg**                       | arrow-on-arrow `INTERSECTION` ×2 + slight local rotation about hit point; rendered knockout helper.            |
| pnpm monorepo                          | `apps/*`, `packages/*`, shared catalog; pure packages no DOM/Solid/RMSL.                                       |
| Same level design as ar-golf           | seeded `TerrainSampler`, flats, ponds, trees, 40 m chunks, LOD 2/4/8 + skirts, pad, finite bounds.             |
| Level baked once in worker             | `bakeCourse` + `flattenPad` + `buildChunkMesh` all chunks + LODs; progress bar; no runtime meshing.            |
| MediaPipe Pose Landmarker              | `@mediapipe/tasks-vision`, worker GPU→CPU, 33 landmarks ~10–12 Hz, single in-flight; lite `.task`.             |
| Keyboard + touch + pose alternatives   | no exclusive control path; simulated always available; match playable without camera/model.                    |
| Reuse ar-golf phone-cam                | `../ar-golf/apps/phone-cam`, WebRTC + JPEG, `connectPhoneCamera`; no rebuild.                                  |

## 3. Units + axes

- 1 world unit = 1 m; `y` up; forward at aim 0 is `−z`; `+x` right.
- Shooter at `(0, heightAt(0,0) + BOW_HEIGHT, 0)`, `BOW_HEIGHT=1.45`,
  `BOW_REACH=0.35`. `aimYaw` + `aimPitch`; pose offsets add; clamped pitch.
- `MAX_ARROW_SPEED=58`; draw `0.12…1`; `FULL_CHARGE_MS=950`;
  `MIN_DRAW_POWER=0.12`. `launchVelocity` `power` → speed
  `MAX * (0.32 + 0.68 * power)`. `GRAVITY=9.81`. `ARROW_DRAG`. Light wind
  `{x:0.4,y:0,z:0.2}`.
- Arrow shaft `ARROW_LENGTH=0.72`, `ARROW_RADIUS=0.006`.

## 4. World

`DEFAULT_WORLD` (`@ar-archery/course`):

- bounds `xMin=-320 xMax=320 zMin=-320 zMax=320`; `resolution=1`;
- `height`: base 9, amplitude 15, freq 0.0075, octaves 4, design*, `flats`
  (cell 54, threshold −0.05, edge 0.2, plateau*); `seed`;
- `holes: []`; `ponds` scattered; `bunkers: []`; `chunkSize=40`;
  `lodSteps=[2,4,8]`; `treeSeed`; `maxTrees=1400`.
- `Surface` rough/fairway/green/tee/sand/water retained; fairway/tee used on
  clear pad; ponds water.
- `flattenPad(course, 0,0,14,12,Surface.Tee)`; blend; clear trees inside;
  pad `PAD_RADIUS=14`; targets created after pad + LODs **after** pad
  flattening in level worker.

## 5. Targets + scoring

```ts
ArcheryTarget { id; position; normal; radius; zones; label }
TargetZone { radius; points; color? }   // innermost first
```

`zonesFor(R)`: ten rings radius `R*k/10`, points `11-k`, colours
gold/gold/red/red/blue/blue/black/black/white/white.
`createTargets`: seeded; varied distance `DISTANCE_PATTERN`; angle spread;
`inBounds`; no water/pond; slope ≤ 0.35; clear trees; no crowding; terrain +
tree LOS (centre and both face edges); dry open areas; `normal` toward
shooter; `radius` scaled; fallback guarantee.
`checkTargetHit`: segment crossing face plane; in-plane `impactDistance`;
innermost zone; `points`; `zoneRadius`; `t`.
`checkTreeHit`: spatial-hash broad phase; analytic trunk cylinder + canopy
cone fine phase; earliest entry point along the step.
`ArrowOutcome`: `trace` 60 Hz; `events`; `result`
`rest|target|tree|water|ob|arrowOnArrow`; `final`; `duration`; `apex`; `total`;
`targetHit { targetId; points; impactDistance; zoneRadius }`.
`recordArrow`: score; arrows; hits; best; accuracy; perTarget; hitTargetIds;
`arrowsPerRound=12`; `finished`; last*.
Hitting a target removes it from `hitTargetIds` complement; no respawn;
misses don't reset; remaining = total - hit. Rendered resting arrows persist.

## 6. Rapier physics (`simulateArrowRapier`)

- Fresh `RAPIER.World` per shot for deterministic rendering + scoring; fixed
  `FIXED_DT=1/240`; `world.timestep`; `numPoses` n/a.
- Body `dynamic`, translation=origin(tip), `linvel`, CCD, mass `0.025`,
  `linearDamping=0` + explicit `ARROW_DRAG*speed`, `wind`, gravity `-9.81`.
- Per step `p0→p1`: `checkTargetHit`; `checkArrowOnArrow`; pond; inBounds;
  terrain `heightAt + ARROW_RADIUS`; `velocity.y<0`. First terminal event.
- Terminal `target` `position` intersection; `rest` terrain contact; `water`
  pond; `ob`; `arrowOnArrow`. `p0`/`p1` are arrow **tip**; rendered shaft
  trails `−ARROW_LENGTH/2` along direction.
- `trace` checkpoints + exact terminal; monotonic; `lastDirection`.
- Fallback pure `simulateArrow` only if Rapier unavailable (logged).
- `checkArrowOnArrow`: incoming + resting shaft axes `alignment>0.94`; closest
  points; tip sweep + current pose; inside shaft; travel toward contact;
  returns `arrowId`, `position`, `shaftFraction`, `alignment`.
- `RestingArrowBody`; renderer `PlacedArrow`.

### Arrow-on-arrow + CSG (`splitArrowWithCsg` / `splitRenderedArrow`)

- Source `CylinderGeometry(ARROW_RADIUS,…ARROW_LENGTH)`, centred, axis +y.
- CSG `Evaluator`, `Brush`, `INTERSECTION`; half-space `BoxGeometry` cutters
  **on either side of `cutPoint`**; `margin`; clamped `cutFraction`.
- `pieceA` + `pieceB`; `rotateXAroundPivot` ±`angle=0.12` about `cutPoint`
  hit point on shaft axis; positions + normals.
- `splitRenderedArrow(scene, mesh, cutFraction, angle)`; pieces share
  material; original transform; remove original; add two. `knockOut(arrowId,
hitPoint)`; `cutFraction` projection; renderer remove + replacement.
- World `finishArrow` on `result==='arrowOnArrow'` `knockOut`, `restFlight`,
  commentary `arrowOnArrow`.

## 7. Rendering

- Viewport `createViewport`, resize, DPR clamp; background `0xa9cbe0`; sun +
  ambient; `TerrainMaterial` + `WaterMaterial`; distance haze; sky.
- Course chunks; ponds; trees (`InstancedMesh`); frustum; LOD
  `135/280`; `updateLod`; `water.time`.
- Shooting pad; low-poly archer avatar (torso, head, legs, bow arm, drawing
  arm posed by the hold, quiver, nocked arrow); target face painted concentric
  WA rings + centre X; stands; two-leg; flight + resting arrows; trajectory
  **Line2** preview (`simulateArrow`, stops at terrain); aim readout.
- Camera `address` + `flight`; `shooter`; `aimYaw/Pitch`; smoothing; terrain
  floor; orbit/zoom. The flight camera is **locked onto the arrow**: it rides
  behind the arrow's XZ course, looks slightly above the shaft, and rebases
  from the arrow every frame so a 58 m/s arrow cannot leave the frame.
- Modes `aim|flying|settle|finished`; playback + scoring at terminal; toasts;
  `settleAt`; match commentary; reset. HUD ~10 Hz; FPS.

## 8. Input

**Keyboard:** arrows + WASD aim; Space/Enter/F hold-release; Shift fine;
R reset; wheel zoom; `fineAim` custom event. **Mouse:** click the canvas to
capture the pointer; `movementX/Y` aim; left button hold-release while
captured; Esc frees the cursor; click-drag fallback if capture is refused.
**Touch:** one-finger drag on the canvas aims; multi-pointer tracking lets the
HUD Draw button be held by a second finger; `pointercapture`; `pointercancel`;
`blur`; `fineAim` toggle in the settings sheet; `touch-action:none`;
`preventDefault`. No on-screen aim pad. **Pose + touch + keyboard all call
`dispatchDrawStart`, `dispatchDrawRelease`, `dispatchDrawCancel`, `shoot`.**

## 9. MediaPipe + pose (`@ar-archery/vision`, `ArcheryTracker`)

- Copied/renamed pose protocol + worker + client; `PoseLandmarker` `VIDEO`,
  `numPoses=1`, confidence `0.5`, `modelAssetBuffer`, GPU→CPU; strictly
  increasing timestamps; `fetchWithProgress`; `MODEL_FILE`; `pose:assets`.
- `CAPTURE_WIDTH=256`, `CAPTURE_HEIGHT=192`, `SAMPLE_INTERVAL_MS=80`;
  `OffscreenCanvas` + `createImageBitmap`; one in-flight; drop frames;
  failure → simulated; `simulateRelease`.
- `drawAmountFromLandmarks`: `LEFT_SHOULDER=11`, `RIGHT_SHOULDER=12`,
  `LEFT_WRIST=15`, `RIGHT_WRIST=16`; shoulder-normalised; visibility;
  drawing hand; mirror handled by PiP.
- `DrawReleaseRecorder`: idle→drawing; `DRAW_START`; `MIN_RELEASE_DRAW`;
  `RELEASE_DROP`; `RELEASE_LOW`; max draw; `power`; no event on undefined;
  reset.
- `PoseAimCalibrator` + `rawPoseAimSignals` + `poseAimFromLandmarks`; nose +
  shoulders + bow arm; `headOffset`, `shoulderRoll`, `bowArmElevation`,
  `shoulderSpan`, confidence; auto/recalibrate; `mirrorX`.
- `ArcheryTracker` source `local|phone|simulated`; `enable`, `enablePhone`
  (`webrtc`/`jpeg`/`auto`), `useSimulated`, `simulateRelease`, `dispose`;
  `onStats`, `onSample`, `onFrame`, `onRelease`.
- World `setPoseAim(reading,dt)`; `POSE_MAX_YAW_OFFSET=π/4`;
  `POSE_MAX_PITCH_OFFSET=π/6`; `effectiveAimYaw/Pitch`; `poseAimEnabled`;
  smoothing; `clearPoseAim`. **Explicitly best-effort novelty.**

## 10. Phone camera

Reuse `../ar-golf/apps/phone-cam`; copy `phone-camera`, `phone-address`;
rename `@ar-golf`→`@ar-archery`; `connectPhoneCamera`, `PhoneCameraError`,
`PhoneCameraConnection`, `PhoneTransport`. WebRTC signalling `POST /offer`,
non-trickle; JPEG websocket `ws://...:8766/camera`, `ws://` derived from
`http://...:8765`; canvas capture; 640×480@30; foreground. HUD `Camera`:
WebRTC / JPEG / local / simulated / URL. HTTP local recommended; HTTPS mixed
content note. No Android copy in ar-archery.

## 11. Commentary (`game/commentary.ts`, `game/audio.ts`)

- `SpeechSegment { text,pitch,rate,volume,pause,voice?,lang? }`; `[[key=value
…]]`; `|`; numeric clamp; `voice="Google UK English Male"`; `lang=en-GB`;
  unknown annotations ignored; `formatCommentary`; `chooseCommentaryLine`
  (avoid repeat); `scoreCue`.
- `LINES`: `matchStart`, `archerReady`, `nock`, `draw`, `release`, `score0…
score10`, `arrowOnArrow`, `matchOver`, `newBest`. Tournament flavour; no SSML
  reliance; no generated sound files.
- `TournamentAudio`; `unlock` in Start + one-shot listeners; `speechSynthesis`
  utterance chain; cancel; `speechToken`; `onend` + `pause`; `onerror`;
  pick voice; `voiceschanged`; `muted` + persistence. `dispose`.
- **Voice preference**: `TournamentAudioOptions { preferredVoice?: string |
RegExp; lang?: string }`; `setPreferredVoice`, `setPreferredLang`,
  `listVoices`, `preferredVoiceName`, `preferredVoiceLang`.
  `chooseVoice(voices, preference)` pure scoring:
  explicit preferred > en-GB + male > en-GB > en + male > en > default > any;
  `MALE_HINTS`, `FEMALE_HINTS`, `EN_GB_MALE_NAMES` incl `Google UK English
Male`, `Microsoft George`, `Daniel`, `Arthur`, `Oliver`, `Gordon`,
  `Malcolm`, `en-gb`, mobile `en-gb-x-*`; `voiceURI`; name matching; `lang`
  normalisation; no browser `gender`; fallbacks. Default `lang="en-GB"`.
  Persist `ar-archery:voice`, `ar-archery:voice-lang`. HUD picker + reset +
  language + annotation. World `setPreferredVoice`, `setPreferredVoiceLang`.
- **Effects** (`game/sfx.ts`, `scripts/generate-sfx.py`,
  `public/sounds/*.ogg`): original CC0 procedural Ogg Vorbis; Howler `Howl`
  per effect; `release`, seamless looping `flight`, `target`, `ground`, `tree`,
  `water`; preload + `onloaderror`; mute shared with `TournamentAudio`;
  `unlock` resumes `Howler.ctx`; flight loop starts on release and stops at
  the terminal event; `dispose` unloads. `python3 scripts/generate-sfx.py`
  regenerates the files (numpy + ffmpeg).
- App routing `audioMuted`, `onVoice`, `onVoiceLang`, `onToggleAudio`.

## 12. HUD (Solid 2)

Mobile-first overlay: compact top status pill (score, arrows, targets, pose
dot, mute, fullscreen, settings); floating last-shot card and thumb-sized
round Draw button with a power ring at the bottom; a vertical power gauge above
it while charging; pose PIP, camera, voice, Fine aim, reset and full control
hints live in a dismissible settings sheet/side panel. Portrait FOV widens so
the world stays readable. No `backdrop-filter` (expensive on phone GPUs), just
translucent fills. Loading; match `final` card; toasts.
`createSignal`, `Show`, `onSettled`, `createEffect(compute, apply)` where
needed; no Solid 1.x; setters only event/worker/loop.

## 13. Milestones

0 scaffold + checks
1 pure world + pad + mesh + tests
2 level worker + terrain + ponds + trees + LOD + pad + sky
3 Rapier arrow + targets + scoring + match
4 keyboard + mouse pointer lock + touch + draw + aim
5 MediaPipe pose + phone reuse + pose aim + draw/release
6 arrow-on-arrow + CSG knockout
7 tournament commentary + voice preference
8 docs + format + checks + build

## 14. Acceptance

- `pnpm check-types`, `pnpm test`, `pnpm build`; no model/webcam required.
- Open world ready; targets; 12 arrows; accurate ten-ring scoring; score0…10
  - arrowOnArrow + match commentary; voice selection; pose + keyboard + touch.
- **NOT verified in a real browser/webcam here**; pose accuracy, rendering
  visuals, actual voice lists + audible output, phone pairing, pointer-lock
  feel need manual testing. Rapier + CSG + pure logic tested in Node; Vite
  build verified.
