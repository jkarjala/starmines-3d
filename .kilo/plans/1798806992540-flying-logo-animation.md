# Flying "StarMines 3D" Logo on Game Start & Game Over

## Context

- Start/game-over UI today is DOM only: `#pause-overlay` ("PAUSED" + "Click or
  touch the canvas to resume") and `#game-over-overlay` ("GAME OVER" + "Press
  Enter to restart") in `index.html:16-23`, toggled in `src/render/hud.ts:71-72`.
  Restart paths already wired in `src/main.ts:77-121` (touch tap, click, Enter)
  even though the game-over text only mentions Enter.
- No font is bundled or loaded. `three@0.170` ships `FontLoader` /
  `TextGeometry` (`node_modules/three/examples/jsm/...`), and Audiowide
  (OFL, Google Fonts `ofl/audiowide/Audiowide-Regular.ttf`) is the chosen
  face. FontLoader needs a `typeface.json`, not a TTF, so the font is
  converted once (dev-only) and the JSON vendored — no runtime CDN fetch.
- The chase camera rolls with the ship (`src/render/camera.ts:72-80`), so a
  world-anchored logo would tilt. Parenting the logo to the camera makes it
  always screen-centred and screen-upright. `scene.add(camera)` is required
  once for camera children to render.
- `frame()` in `src/main.ts:524-592` runs every rAF regardless of
  `input.locked`, and `chaseCamera.update()` runs unconditionally, so a
  camera-child logo can animate while unlocked/paused/game-over. No
  `src/sim/` change is needed — this is presentation only.

## Decisions (resolved with user)

1. **Font:** Audiowide, vendored as `public/fonts/audiowide.typeface.json`,
   converted once from the OFL TTF via an `opentype.js` dev-only script.
   Loaded with `FontLoader`; one `TextGeometry` per character.
2. **Prompt:** Logo replaces the PAUSED/GAME OVER titles. One prompt line
   below the logo: start = existing "Click or touch the canvas to resume";
   game over = "Click, touch, or press Enter to restart". Mid-game Esc pause
   keeps the existing `#pause-overlay` unchanged, with no logo.
3. **Motion:** Letters fly up individually, staggered left-to-right,
   easeOutCubic, then static. Starting input during the fly-in hides the
   logo immediately — animation never blocks play.
4. **Layout:** Letter height capped at 20% of viewport height at the logo
   plane. If the naturally spaced string is narrower than 90% of the
   visible width, letter origins are spread evenly so the string spans
   exactly 90% of the visible width. If wider (narrow/portrait viewports),
   the whole string scales down uniformly to 90% of the visible width.
   Layout is recomputed every frame from the current aspect, so resize
   during the animation does not restart it.
5. **Materials:** Face = translucent red `MeshBasicMaterial` (`0xff2244`,
   opacity 0.45, `DoubleSide`, `depthWrite: false`, `depthTest: false`).
   Wireframe = white `EdgesGeometry(geometry, 1)` `LineSegments`
   (opacity 0.95, `depthTest: false`). Render orders face 10, wire 11,
   `frustumCulled = false` on both. Extrude depth = 12% of letter height,
   `bevelEnabled: false` (bevel would pollute the edge set).
6. **Trigger:** Logo shows on (a) first load before the first lock, and
   (b) each transition into `state.gameOver`. Animation restarts only on a
   false→true visibility transition. Hidden when locked (started) or on
   mid-game pause.

## Batches

### Batch 1 — Font asset (independent of Batch 2; Batch 3 depends on it)

1. `package.json` — add devDependency `opentype.js` (+ `@types/opentype.js`
   if available; otherwise a local `tools/*.d.mts` shim). No runtime dep.
2. `tools/convert-audiowide-font.mjs` (new) — one-off, not run by Vite:
   - Download `https://raw.githubusercontent.com/google/fonts/main/ofl/audiowide/Audiowide-Regular.ttf`
     into `tools/` (gitignored scratch, or fetch to a temp path) and parse
     with `opentype.js`.
   - Emit `public/fonts/audiowide.typeface.json` in FontLoader format:
     `{ familyName: 'Audiowide', style: 'normal', resolution: font.unitsPerEm,
        boundingBox: { xMin: 0, xMax: unitsPerEm, yMin: font.descender, yMax: font.ascender },
        glyphs: { ... } }`.
   - Emit only the needed charset `S t a r M i n e 3 D` plus space and `?`
     (FontLoader falls back to `?`). For each glyph:
     `ha = glyph.advanceWidth`, `x_min`/`x_max` from `glyph.getBoundingBox()`,
     `o` = outline string from `glyph.getPath(1)` commands: `M`→`m`,
     `L`→`l`, `Q`→`q` (control, end), `C`→`b` (cp1, cp2, end), `Z`→ explicit
     `l` back to the contour's first point (FontLoader has no `z` case).
     Space: `o: ''` (no outline, advance only).
   - Verify by loading the emitted JSON through `FontLoader.parse()` in the
     script and asserting `generateShapes('StarMines 3D', 100)` returns
     ≥11 shapes (space contributes none; `i`'s dot counts as an extra shape).
3. Commit `public/fonts/audiowide.typeface.json`; do not commit the TTF or
   `node_modules`. Note in the script header: Audiowide is OFL (Astigmatic),
   regenerate by running `node tools/convert-audiowide-font.mjs`.

### Batch 2 — Pure layout/animation math (independent; Batch 3 depends on it)

4. `src/render/logoMath.ts` (new, THREE-free):
   - `easeOutCubic(t: number): number` — `1 - (1 - clamp01(t))^3`.
   - `letterProgress(elapsed: number, index: number, duration: number, stagger: number): number`
     — `clamp01((elapsed - index * stagger) / duration)`.
   - `computeLogoLayout(input: { aspect: number; visibleHeight: number;
     advances: readonly number[]; letterHeight: number; targetWidthFraction?: number }):
     { scale: number; positions: number[] }` — `advances` are per-character
     advance widths (font units scaled to `letterHeight`, space included).
     `visibleWidth = visibleHeight * aspect`, `targetWidth = targetWidthFraction
     * visibleWidth` (default 0.9). Natural total = Σ advances.
     - If total > target: `scale = target / total`, positions = cumulative
       origins of scaled advances, first origin `-target / 2`.
     - Else: `scale = 1`, `extra = target - total` distributed as
       `extra / (advances.length - 1)` added to every advance except the
       last; positions = cumulative origins, first origin `-target / 2`
       (so the last letter's right edge lands at `+target / 2`).
   - `letterFlyY(progress: number, visibleHeight: number, letterHeight: number): number`
     — `-(visibleHeight / 2 + letterHeight) * (1 - easeOutCubic(progress))`.
     At progress 0 the letter centre is a full letter-height below the
     viewport bottom edge; at 1 it is centred.
   - Constants: `LOGO_LETTER_HEIGHT_FRACTION = 0.20`,
     `LOGO_TARGET_WIDTH_FRACTION = 0.90`, `LOGO_FLY_DURATION = 0.85`,
     `LOGO_FLY_STAGGER = 0.07`, `LOGO_PLANE_DISTANCE = 12`,
     `LOGO_EXTRUDE_DEPTH_FRACTION = 0.12`.
5. `src/render/logoMath.test.ts` (new, pure Vitest):
   - `easeOutCubic`: 0→0, 1→1, monotonic, mid value `1 - 0.5^3 = 0.875`.
   - `letterProgress`: before its stagger it is 0; at `index*stagger +
     duration` it is 1; later letters start later.
   - `computeLogoLayout` wide: first origin = `-target/2`, last right edge
     = `+target/2`, inter-letter gaps equal (extra evenly distributed);
     narrow: `scale < 1`, total spans exactly target, internal proportions
     preserved; exact-fit: `scale = 1`, no extra spacing.
   - `letterFlyY`: 0 → `-(visibleHeight/2 + letterHeight)`, 1 → 0.

### Batch 3 — Logo renderer (depends on Batches 1–2)

6. `src/render/logo.ts` (new): `createLogo(camera: THREE.PerspectiveCamera):
   { sync: (visible: boolean, dt: number) => void }`.
   - `scene.add(camera)` is the caller's responsibility only via a
     `scene` parameter — signature: `createLogo(scene, camera)` (main.ts
     already holds both).
   - On creation: `FontLoader().load(\`${import.meta.env.BASE_URL}fonts/audiowide.typeface.json\`, onLoad, undefined, onError)`
     (`base: './'` in `vite.config.ts`, so this resolves under the
     GitHub Pages subpath). On error: `console.error` and stay hidden
     forever (prompt still works). Do not retry.
   - `onLoad`: build one entry per character of `'StarMines 3D'`
     (space = layout slot only, no mesh). Geometry built at size 100,
     `depth: 100 * LOGO_EXTRUDE_DEPTH_FRACTION`, `curveSegments: 8`,
     `bevelEnabled: false`; centre each geometry on its own origin with
     `geometry.center()` **only in x/y** — instead translate by
     `-(boundingBox.min.x + boundingBox.max.x) / 2` in x and
     `-(boundingBox.min.y + boundingBox.max.y) / 2` in y so the letter's
     visual centre, not its baseline origin, is the fly target (advance
     spacing still comes from `ha`, computed from
     `font.data.glyphs[ch].ha * (100 / font.data.resolution)`).
     Shared face/wire materials as in Decision 5; group parented to
     `camera` at `z = -LOGO_PLANE_DISTANCE`. Preallocate the positions
     array (12) for layout — no per-frame allocation.
   - `sync(visible, dt)`: edge-detect `visible`; on false→true reset
     `elapsed = 0` (also reset on font load if already visible); while
     visible advance `elapsed += dt` and set each letter's
     `position.y = letterFlyY(letterProgress(...), visibleHeight,
     letterHeight)` and `position.x` / `scale` from `computeLogoLayout`
     recomputed from `camera.aspect` and `camera.fov`
     (`visibleHeight = 2 * LOGO_PLANE_DISTANCE * tan(fov/2 in rad)`,
     `letterHeight = LOGO_LETTER_HEIGHT_FRACTION * visibleHeight`).
     When hidden or not yet built: `group.visible = false`. Zero
     allocations in the steady-state `sync`.

### Batch 4 — Wiring: HUD prompt, overlays, main loop (depends on Batch 3)

7. `index.html:16-23` — delete both `.overlay-title` divs and
   `#game-over-overlay`; add `<div id="logo-prompt" class="hidden"></div>`
   inside `#hud`. Keep `#pause-overlay` (its text stays) for mid-game pause.
8. `src/render/hud.ts` — `sync(state, input, hasStarted: boolean)`:
   - `logoVisible = (!hasStarted && !input.locked && !state.gameOver) || state.gameOver`
     (main passes `hasStarted`; hud computes the flag and uses it for both
     prompt and pause-overlay gating). `pauseOverlay` hidden iff
     `input.locked || state.gameOver || logoVisible`.
   - `#logo-prompt`: hidden iff `!logoVisible`; text (cache last value,
     existing pattern) = `state.gameOver ? 'Click, touch, or press Enter to restart' : 'Click or touch the canvas to resume'`.
   - Return nothing; main owns the logo. (Alternatively export a
     `computeLogoVisible` helper from hud.ts and have main use it — pick
     one, keep a single source of truth for the flag.)
9. `src/style.css:11-17` — drop `#game-over-overlay` from the overlay rule
   (keep `#pause-overlay`); add `#logo-prompt`: absolute, `left: 50%`,
   `top: calc(50% + 11vh)`, `transform: translateX(-50%)`, cyan neon style
   matching `.overlay-text`. The `11vh` sits just below a 20%-of-height
   letter row (half-height 10vh + gap).
10. `src/main.ts` — create `const logo = createLogo(scene, camera)` next to
    the other renderers (lines 46-58). Track `let hasStarted = false;`
    set true in `frame()` when `input.locked` is first observed. Call
    `logo.sync(logoVisible, frameDt)` and pass `hasStarted` to
    `hud.sync(state, input, hasStarted)` in `frame()` (lines 586-591).
    No changes to the restart handlers (77-121) — hiding on lock/gameOver
    clear is automatic via the visibility flag.

### Batch 5 — Docs (independent of Batches 1–4; do last)

11. `ARCHITECTURE.md` Rendering section — add a paragraph: camera-parented
    extruded Audiowide logo (`src/render/logo.ts`, pure math in
    `logoMath.ts`), shown before first lock and on game over, staggered
    ease-out fly-in from below, width-spread/fit layout, translucent-red
    faces + white `EdgesGeometry` wireframe, prompt in DOM via `hud.ts`.
    Font vendored at `public/fonts/audiowide.typeface.json`, regenerated
    by `tools/convert-audiowide-font.mjs`.
12. `README.md` — one line under Run/controls noting the flying 3D logo
    on start/game-over (no build-step change; font is committed).

## Validation

- `npm run typecheck`, `npm test`, `npm run build` (per AGENTS.md).
- Manual (`npm run dev`): first load — letters fly in staggered from below,
  spread across wide viewports, prompt under the word; click locks pointer
  and hides logo instantly (also mid-animation); Esc → PAUSED overlay, no
  logo; die → logo replays, "Click, touch, or press Enter to restart";
  restart via each of click/touch/Enter; resize to a narrow/portrait
  window — word shrinks, stays centred, prompt still below it; font
  missing (temporarily rename `public/fonts/`) — prompt still appears,
  no crash.
- Confirm no WebGL/Three imports in `logoMath.ts`/`logoMath.test.ts`, and
  `git status` shows only the planned files (font JSON committed, TTF not).

## Risks / notes

- `EdgesGeometry` threshold 1° keeps cap triangulation diagonals out of
  the wireframe; if a letter looks over-wired, raise the threshold —
  do not switch to `wireframe: true`.
- `geometry.center()` centres in z too (extrude depth) — acceptable and
  desirable; only x/y centring matters for layout, z-centring keeps the
  depth symmetric on the plane.
- `import.meta.env.BASE_URL` is `./` under the current Vite config; if the
  font 404s on the Pages subpath, fall back to a plain relative
  `'fonts/audiowide.typeface.json'` URL (page-relative, already correct
  under subpaths) — do not use an absolute `/fonts/...` path.
