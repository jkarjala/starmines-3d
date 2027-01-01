# Plan: Vector-font neon-tube logo with landing settle (face highlight + thump)

## Goal

Replace the Audiowide `TextGeometry` logo (`src/render/logo.ts`) with the hand-authored
stroke font used for the score display (`src/render/vectorFont.ts`, consumed by
`src/render/coreHud.ts`), rendered as thick 3D glowing red neon tubes, in all caps
`"STARMINES 3D"`. Add a settling effect on animated landings only: a render-only
`CorePosZ` (+Z core face) emissive pulse, a brief tube-halo brightness spike, and a
one-shot low "thump". Fly-in motion is unchanged.

## Decisions (resolved with user)

1. **Font source**: `GLYPHS`/`buildTextSegments` in `src/render/vectorFont.ts`.
   Add missing glyphs **T, M, N, I, D** (all in the same 0–1 unit-cell stroke style;
   `3` already exists). Drop `FontLoader`/`TextGeometry` from `logo.ts`.
2. **Tubes, no bloom**: `scene.ts` has no post-processing, so glow is faked with two
   `TubeGeometry` layers per stroke — bright core + larger transparent additive halo —
   plus a joint sphere at every polyline vertex (both layers). Built once at creation;
   zero per-frame geometry. No `scene.ts` changes.
3. **Landing highlight is render-only**: the sim does not step while unlocked (exactly
   when the logo flies in), so `SimState.faces[CorePosZ].flash` would never decay
   (`game.ts` decays it only in `stepSim`). Instead `logo` tracks a decaying pulse and
   `main.ts` passes it to `arenaRenderer.sync()`, which boosts only the `CorePosZ`
   material. Fires on **every** animated landing (including screen-centred fallback),
   never on the static pause pose (`animate=false`).
4. **Thump**: new testable `logoThumpParams()` in `src/audio/soundMath.ts` + public
   `playLogoThump()` in `src/audio/sound.ts`, non-positional, once per animated
   landing, silent when no `AudioContext` exists (so the very first start-screen
   landing is silent; game-over landings after `ensure()` thump).
5. **Settling = feedback only**: `easeOutCubic`, `letterFlyY`, `letterFlyDepth`,
   depth-only magnification, and the preserved fly-start offset stay untouched. No
   overshoot/squash. Settling is the face pulse + halo spike + thump.
6. **Layout**: keep `computeLogoLayout` (spread gaps when narrower than target,
   uniform scale-down when wider). One tube `THREE.Group` per character in
   font-native units (`GLYPH_HEIGHT = 2.2`, width `0.7 × height`, centred on y = 0),
   fed one uniform `GLYPH_ADVANCE` per character. Space = blank advance, no tubes.

## Batches

### Batch 1 — independent foundations (3 parallel subagents, no shared files)

**1A — glyphs** (2 files)
- `src/render/vectorFont.ts` (lines 17–241, `GLYPHS`; append export after line 241):
  add `T`, `M`, `N`, `I`, `D` strokes in the existing style, e.g. T = top bar + centre
  stem; M = single stroke `[0,0]→[0,1]→[0.5,0.35]→[1,1]→[1,0]`; N = single stroke
  `[0,0]→[0,1]→[1,0]→[1,1]`; I = stem + top/bottom serifs; D = left stem + octagonal
  bowl like `C`/`O`. Export `glyphStrokes(ch: string): Glyph | undefined` returning
  `GLYPHS[ch]` (undefined for space/unknown).
- `src/render/vectorFont.test.ts` (extend `CHARSET` line 10 / add describe): every char
  of `STARMINES 3D` yields segments; `buildTextSegments('STARMINES 3D', …)` non-empty
  and finite; `glyphStrokes('T')` defined, `glyphStrokes(' ')`/`'?'` undefined; the 5
  new glyphs distinct from existing ones.

**1B — thump params** (2 files)
- `src/audio/soundMath.ts` (after `bounceParams`, ~line 157): add
  `LogoThumpParams` interface + `logoThumpParams()`: sine sub drop 95 → 38 Hz,
  duration 0.28 s, sub gain 0.5, plus filtered-noise transient 300 → 60 Hz, gain 0.35.
  Fixed values (no speed scaling — distinct from wall-bounce FM).
- `src/audio/soundMath.test.ts` (after `bounceParams` describe): `subEndFreq < subStartFreq`,
  duration/gains positive and ≤ 1, noise end < noise start.

**1C — settle math** (2 files)
- `src/render/logoMath.ts` (append after `letterProgress`, ~line 40): add
  `LOGO_SETTLE_DURATION = 0.45` and `settlePulse(age: number): number`:
  `age < 0 → 0`, else `exp(-3 * age / LOGO_SETTLE_DURATION)` (1 at age 0, ~0.05 at
  duration, monotonic, clamped ≥ 0).
- `src/render/logoMath.test.ts` (new describe): endpoints, monotonic decrease,
  negative-age → 0, value at duration ≈ 0.05.

### Batch 2 — dependent on Batch 1 (2 parallel subagents)

**2A — logo rewrite** (1 file)
- `src/render/logo.ts` (whole file, lines 1–240): remove `FontLoader`, `TextGeometry`,
  `Font` imports, `onLoad`/`onError`, async font load, `advances100`/`capTop100`/
  `LetterEntry.mesh`. `TEXT = 'STARMINES 3D'`. Build synchronously in `createLogo`:
  per character, one `THREE.Group` of tube meshes from `glyphStrokes(ch)`, coordinates
  `(x − 0.5) * GLYPH_HEIGHT * GLYPH_WIDTH_FACTOR`, `(y − 0.5) * GLYPH_HEIGHT`, z = 0.
  Each stroke → one `TubeGeometry` over a `CurvePath` of `LineCurve3` segments
  (preserves sharp corners; `tubularSegments = 6 * (points − 1)`, core radial 10 /
  halo radial 8), plus shared-sphere joint caps at every vertex. Core:
  `MeshBasicMaterial({ color: 0xff2244 })`, radius `0.09 * GLYPH_HEIGHT`, renderOrder 20;
  halo: `MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0.35,
  blending: THREE.AdditiveBlending, depthWrite: false })`, radius `0.22 * GLYPH_HEIGHT`,
  renderOrder 19. One shared halo material for all letters (one opacity write/frame).
  `advances[i] = GLYPH_ADVANCE * unitScale` with `unitScale = letterHeight / GLYPH_HEIGHT`;
  keep `computeLogoLanding`/`pausedLogoLanding`/`computeLogoLayout` calls verbatim.
  Positioning: `meshScale = unitScale * layout.scale`; group x =
  `layout.positions[i] + landing.centerX + 0.5 * glyphWidth * meshScale`; landY =
  `landing.centerY` (geometry already centred — no `capTop` offset); keep
  `letterFlyY`/`letterFlyDepth`/`apparentToLogoLocal` and `logoTextTopFraction(landY, …)`.
  Landing detection: in `sync`, when `animate` and previous progress < 1 and new
  progress ≥ 1, set `settleAge = 0` and `landingPending = true`. Each `sync` with
  `dt > 0` and landed state advances `settleAge`. `Logo` interface gains
  `settlePulse(): number` (shared-material halo opacity =
  `0.35 + 0.65 * settlePulse(settleAge)` while landed, else base 0.35) and
  `takeLanding(): boolean` (returns `landingPending` once, then clears it).
  `animate=false` (pause) forces progress 1 but must never set `landingPending`.
  Remove the `built` gate — logo is usable on the first frame. Keep
  `scene.add(camera)` and `group.position.z = -LOGO_PLANE_DISTANCE`.

**2B — thump playback** (1 file)
- `src/audio/sound.ts`: add `playLogoThump()` mirroring `playBounce` (lines 412–443)
  using `logoThumpParams()`: sine sub oscillator with exponential freq ramp +
  `noiseBuffer` source through a lowpass with exponential sweep, both → `master`,
  `onended` disconnects; guard `!ctx || !master || muted`. Expose it on the returned
  `SoundEngine` (interface lines 45–58) so `main.ts` can call it on a render event
  (not from `step()`/`sync()` — landing is not a sim flag).

### Batch 3 — dependent on Batch 2 (1 subagent)

**3 — wiring** (2 files)
- `src/render/arena.ts` (lines 200–272, esp. 269–272): change
  `sync(state: SimState)` → `sync(state: SimState, landingPulse = 0)`. For core faces
  only, add `+ (face.id === WallFaceId.CorePosZ ? landingPulse * 3.0 : 0)` to the
  existing `0.15 + proximity * 1.5 + flash * 2.5` intensity (existing cap 4 kept).
- `src/main.ts` (lines 601–622): move the logo block before `arenaRenderer.sync`:
  `const pauseTextTopFraction = logo.sync(logoVisible, frameDt, logoAnimated);`
  then `if (logo.takeLanding()) sound.playLogoThump();`
  `arenaRenderer.sync(state, logo.settlePulse());` — keep `hud.sync` after, using the
  returned fraction as before. No other callers of `arenaRenderer.sync` exist.

### Batch 4 — dependent on Batches 1–3 (1 subagent)

**4 — docs + asset cleanup** (3+ files)
- `ARCHITECTURE.md` (lines 465–504): rewrite the logo paragraph — vector-font tubes
  (core + halo, joint spheres, `vectorFont.ts` glyphs incl. T/M/N/I/D), per-letter
  groups + uniform advance, landing settle (render-only `CorePosZ` pulse via
  `arenaRenderer.sync(state, pulse)`, halo spike, `playLogoThump`), no font asset;
  pause pose unchanged (0.75 width, static, no settle).
- `README.md` (~line 56): "StarMines 3D" logo note — drop the `public/fonts/`
  font-asset claim.
- Delete `public/fonts/audiowide.typeface.json` and
  `tools/convert-audiowide-font.mjs` **only after** `grep -ri 'audiowide|FontLoader|TextGeometry' src/`
  returns no hits. Also remove now-unused `LOGO_EXTRUDE_DEPTH_FRACTION` from
  `logoMath.ts` and its test assertion if nothing else references it.

## Validation

1. `npm run typecheck`, `npm test`, `npm run build` (all must pass).
2. Manual (`npm run dev`): start screen — logo flies in as red tubes, `CorePosZ`
   flashes and halo spikes on landing (thump silent pre-click, expected); click to
   lock, die → game-over landing thumps; Esc pause — logo appears statically with
   **no** pulse/thump; resize narrow/wide — row still spreads/scales to target width;
   inspect tube corners/joints for gaps (joint spheres should close them);
   confirm `SCORE`/`WAVE` core-HUD glyphs unchanged.

## Risks / notes

- `TubeGeometry` Frenet frames can twist on sharp `CurvePath` corners; joint spheres
  and 6 segments/edge mitigate. If corner artifacts remain, fall back to per-edge
  tubes + joint spheres (still built once).
- Halo is additive and depth-write-off: over bright orange core faces it will wash
  red — intended neon look; tune halo opacity/radius constants in `logo.ts` if needed.
- `takeLanding()` must be called exactly once per frame from `main.ts` after
  `logo.sync()`; a missed call would defer (not lose) the thump to the next frame.
