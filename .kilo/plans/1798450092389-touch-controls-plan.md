# Touch Controls Plan

## Goal

Add simplified touch controls alongside the existing pointer-lock mouse/keyboard
controls, reusing the existing boolean `InputState` (`src/sim/input.ts:19-50`)
and gimbal cursor (`aimX`/`aimY`) so `src/sim/ship.ts`, `src/sim/lasers.ts`,
`src/main.ts` aim convergence, HUD, and sound need no physics changes.

## Decisions (resolved with user)

1. **Left half — anchor at touch-down, digital.** Displacement from the
   finger-down point; beyond a deadzone sets the corresponding boolean(s).
   Both axes independent, so diagonals (e.g. up+right) work. Up = `forward`,
   down = `back`, left = `strafeLeft`, right = `strafeRight`.
2. **Brake on release.** Left `pointerup`/`pointercancel` clears all four
   stick booleans and sets `brake = true` (same `exp(-4·dt)` damping as
   Space, `src/sim/ship.ts:141-146`). `brake` stays on until the next left
   `pointerdown`. Right-half touches never affect `brake`.
3. **Right half — relative delta aim, fire on tap-up.** Drag deltas feed the
   existing `applyAimDelta` (`src/sim/input.ts:105-114`) with a touch
   sensitivity. A tap (duration < 250 ms and max displacement from anchor
   < 12 px) on `pointerup` pulses `firing` for ~50 ms (the 0.125 s
   `fireInterval` in `src/sim/lasers.ts:65` prevents duplicates). Dragging
   never fires; `pointerdown` never fires.
4. **Activation — first touch reuses `locked`.** First touch sets
   `input.locked = true` (no pointer-lock request), so the sim loop
   (`src/main.ts:238`), `updateAim` (`src/main.ts:140`), HUD visibility
   (`src/render/hud.ts:56`), and pause overlay all work unchanged.
   Multi-touch tracked per `pointerId`; left and right simultaneously.
   A tap while `gameOver` resets the sim (mirrors the click handler,
   `src/main.ts:47-59`).
5. **Scope.** No touch equivalents for up/down (R/F), roll (Q/E),
   auto-level (T), sightline (L), or mute (M). Minimal feedback only:
   a left-stick origin/offset indicator while dragging, plus a
   touch-specific controls hint. No persistent zone overlays.

## Constants (new, in `src/sim/input.ts` next to `CURSOR_SENSITIVITY`)

- `TOUCH_STICK_DEADZONE_PX = 12`
- `TOUCH_AIM_SENSITIVITY = 0.004` (cursor units per px; ~1.6× mouse, tune by feel)
- `TAP_MAX_DURATION_MS = 250`
- `TAP_MAX_MOVEMENT_PX = 12`
- `TAP_FIRE_PULSE_MS = 50`

## Tasks

### 1. Pure mapping helpers — `src/sim/input.ts`

- `applyTouchStick(input, dx, dy, deadzone = TOUCH_STICK_DEADZONE_PX): void`
  — sets `forward = dy < -deadzone`, `back = dy > deadzone`,
  `strafeLeft = dx < -deadzone`, `strafeRight = dx > deadzone`
  (screen coords: `dy` negative = finger up). Pure, no allocation.
- `isTap(durationMs, maxDisplacementPx, maxDurationMs = TAP_MAX_DURATION_MS, maxMovementPx = TAP_MAX_MOVEMENT_PX): boolean`
  — strict `<` on both bounds.
- Add `touchMode: boolean` to `InputState` (default `false` in
  `createInputState`, cleared in `resetInputState`). Set by the touch
  handler on first touch; used only for the hint text swap.

### 2. DOM handler — new `src/input/touchInput.ts`

Mirror `PointerLockInput` shape: `class TouchInput { attach(canvas, input, options); detach(); }`.
Options: `{ onActivate?: () => void; isGameOver?: () => boolean }`.

- Listen for `pointerdown` on the canvas; `pointermove`/`pointerup`/
  `pointercancel` on `window` (finger may leave the canvas). Only handle
  `event.pointerType === 'touch'` (or `'pen'`); ignore mouse/pen-mouse
  so desktop behavior is untouched. Call `event.preventDefault()` on
  handled events.
- Half split at `pointerdown`: `clientX < window.innerWidth / 2` → left,
  else right. Track in a `Map<pointerId, TrackedPointer>`:
  `{ half, anchorX, anchorY, lastX, lastY, downTime, maxDisplacement, gameOverAtDown }`.
  A second pointer on an already-occupied half is ignored (first wins).
  If `isGameOver?.()` at `pointerdown`, do not track the pointer at all
  (main.ts resets on its own pointerdown listener).
- First tracked `pointerdown`: set `input.locked = true`,
  `input.touchMode = true`, invoke `onActivate` once.
- Left `pointerdown`: `input.brake = false`; clear the four stick
  booleans; show stick indicator at the anchor.
- Left `pointermove`: `applyTouchStick(input, clientX - anchorX, clientY - anchorY)`;
  move the knob indicator (clamped to a 48 px radius for display only).
- Left `pointerup`/`pointercancel`: clear the four stick booleans,
  `input.brake = true`, hide indicator, delete tracking entry.
- Right `pointermove`: `applyAimDelta(input, clientX - lastX, clientY - lastY, TOUCH_AIM_SENSITIVITY)`;
  update `lastX/lastY`; update `maxDisplacement` (distance from anchor).
- Right `pointerup`: if `!gameOverAtDown && isTap(now - downTime, maxDisplacement)`,
  pulse firing: clear any pending timer, `input.firing = true`, then
  `setTimeout(() => { input.firing = false; }, TAP_FIRE_PULSE_MS)`.
  `pointercancel` on the right never fires.
- Stick indicator: two `div`s (`#touch-stick-base`, `#touch-stick-knob`)
  created in `attach`, appended to `#hud`, removed in `detach`; styled in
  `src/style.css` (cyan ring + dot, `pointer-events: none`, hidden by
  default). Position via `style.left/top` with `transform: translate(-50%, -50%)`.
- `detach()`: remove all listeners, clear pending fire timer, hide/remove
  indicator DOM, clear tracking map.

### 3. Wiring — `src/main.ts`

- Instantiate `TouchInput` after `PointerLockInput`, attach with
  `onActivate: () => { sound.ensure(); swap hint text to touch instructions; }`
  and `isGameOver: () => state.gameOver`.
- Add a `window` `pointerdown` listener (touch only): if `state.gameOver`,
  `resetSim(state, config)`, zero `aimX`/`aimY`, `input.firing = false`,
  `input.locked = true`. (The existing click handler already no-ops the
  pointer-lock request when `locked` is true, so no change there.)
- Touch hint text: `Left drag: thrust/strafe · release: brake · Right drag: aim · Tap: fire`.
  Set it in `onActivate` via `document.getElementById('controls-hint')`.
  Desktop hint in `index.html` stays the default.

### 4. Prevent browser gestures — `index.html`, `src/style.css`

- `index.html`: viewport → `width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no`.
- `src/style.css`: `#app canvas { touch-action: none; }` plus the two
  stick-indicator rules from task 2.

### 5. Tests — `src/sim/input.test.ts`

Pure-logic only (no DOM/WebGL, per AGENTS.md). Cover:

- `applyTouchStick`: inside deadzone → all false; `dy = -13` → `forward`
  only; `dy = +13` → `back`; `dx = ±13` → strafe; diagonal `(-13, -13)`
  → `forward && strafeLeft`; boundary `dy = -12` → no thrust (strict).
- `isTap`: 249 ms / 11 px → true; 250 ms → false; 12 px → false.
- `touchMode` defaults `false` and is cleared by `resetInputState`.

`TouchInput` itself is DOM-only like `PointerLockInput` (no existing
tests for it) — verify manually on a touch device / DevTools device
emulation instead.

### 6. Docs

- `README.md`: add a Touch controls row/section (left drag / release
  brake / right drag aim / tap fire; note up/down, roll, T, L, M are
  keyboard-only).
- `ARCHITECTURE.md`: add a Touch input paragraph under the input layering
  (first-touch `locked` reuse, per-`pointerId` halves, brake-until-next-
  touch, tap pulse) and note the pure helpers in `src/sim/input.ts`.

## Edge cases

- `pointercancel` (browser interrupts, e.g. scroll gesture) behaves like
  `pointerup` for the left half (brake on) and never fires on the right.
- Rapid successive taps: pending fire timer is cleared before re-arming,
  so a stale timer cannot cut a newer tap short.
- Left release while a right drag is active (and vice versa): halves are
  independent entries in the tracking map; releasing one never clears
  the other's state.
- Desktop mouse: `pointerType !== 'touch'` events are ignored, so
  `PointerLockInput` remains the sole mouse path.
- `gameOver` tap: pointer is untracked, so no aim/stick state leaks into
  the reset sim; main.ts resets on `pointerdown`.

## Validation

- `npm run typecheck`, `npm test`, `npm run build` (per AGENTS.md).
- Manual: touch device or DevTools device emulation — left drag up/down/
  left/right thrusts and strafes, release brakes until next touch,
  right drag moves the reticle, quick right tap fires one laser, drag
  does not fire, simultaneous left+right works, tap on game-over restarts,
  desktop pointer-lock play unchanged.
