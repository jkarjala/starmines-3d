# Fullscreen Button Plan

## Goal

Add a fixed top-right, icon-only button that requests fullscreen for the
whole page and switches to an exit/minimize icon while fullscreen is
active. No sim, physics, or `InputState` changes.

## Decisions (resolved with user)

1. **Icon only.** Inline SVG arrows: outward corner arrows when
   windowed, inward corner arrows when fullscreen. `aria-label`/`title`
   carry the meaning ("Enter fullscreen" / "Exit fullscreen").
2. **Fullscreen only.** Clicking the button never requests pointer
   lock or starts/resets the sim. The user still clicks the canvas to
   lock the pointer, as today.
3. **Always visible, hidden if unsupported.** Fixed top-right at all
   times (pause, game over, touch, desktop). While pointer-locked the
   cursor is hidden, so the button is naturally unreachable — Esc
   exits pointer lock first, then fullscreen. Hidden entirely when
   `document.documentElement.requestFullscreen` is unavailable
   (e.g. iPhone Safari), so it never shows a dead button.

## Implementation decisions (from codebase inspection)

- **Target is `document.documentElement`, not `#app` or the canvas.**
  `#app` and `#hud` are siblings in `index.html:10-11`; fullscreening
  `#app`/canvas would hide the HUD (reticle, overlays, controls hint,
  touch stick). Fullscreening the document keeps both visible.
- **State is synced only from `fullscreenchange`.** Never flip the
  icon optimistically on click. The handler reads
  `document.fullscreenElement !== null` and toggles the icon,
  `aria-label`, `title`, and `aria-pressed`. This correctly handles
  Esc, browser-UI exits, and external changes.
- **Button is a static sibling after `#hud`** in `index.html`, not a
  child of `#hud` (`#hud` has `pointer-events: none` at
  `src/style.css:5`). A plain `<button>` outside `#hud` is clickable
  by default and cannot trigger the canvas `click` (pointer lock /
  game-over reset) or `TouchInput` (canvas-only `pointerdown`).
- **Wiring inline in `src/main.ts`** next to the existing `window`
  `resize`/`keydown` listeners — no new module, no DOM tests (per
  AGENTS.md, DOM-only like `PointerLockInput`/`TouchInput`).
- **Resize needs no extra wiring:** entering/exiting fullscreen fires
  `window` `resize`, which already calls `resize(window.innerWidth,
  window.innerHeight)` (`src/main.ts:98-100`).
- **Failures are swallowed, icon self-corrects:** `requestFullscreen()`
  and `document.exitFullscreen()` return promises — catch rejections
  (and listen for `fullscreenerror` if desired) and leave the icon
  alone; `fullscreenchange` will correct it if the state did change.
- **"Minimize" means exit fullscreen only.** A web page cannot
  minimize the OS window; the inward-arrows icon + "Exit fullscreen"
  label make that clear.

## Tasks

### 1. Markup — `index.html`

Add after the `#hud` div, before the `<script>` tag:

```html
<button id="fullscreen-button" type="button" aria-label="Enter fullscreen"
        aria-pressed="false" title="Enter fullscreen">
  <svg class="icon-expand" viewBox="0 0 24 24" aria-hidden="true">…</svg>
  <svg class="icon-compress" viewBox="0 0 24 24" aria-hidden="true">…</svg>
</button>
```

- Expand icon: four outward corner arrows (e.g. paths at the four
  corners pointing out). Compress icon: same corners pointing in.
  Stroke-based, `fill="none"`, `stroke="currentColor"`,
  `stroke-width="2"`, `stroke-linecap="round"`.
- Both SVGs present in markup; CSS shows only the one matching state
  (see task 2). No JS icon swapping.

### 2. Styles — `src/style.css`

```css
#fullscreen-button {
  position: fixed; top: 16px; right: 16px; z-index: 10;
  width: 44px; height: 44px; padding: 0;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.55); color: #0ff;
  border: 2px solid #0ff; border-radius: 8px; cursor: pointer;
  box-shadow: 0 0 8px #0ff, inset 0 0 8px rgba(0, 255, 255, 0.35);
}
#fullscreen-button:hover { background: rgba(0, 255, 255, 0.15); }
#fullscreen-button svg { width: 24px; height: 24px; }
#fullscreen-button .icon-compress { display: none; }
#fullscreen-button.is-fullscreen .icon-expand { display: none; }
#fullscreen-button.is-fullscreen .icon-compress { display: block; }
```

- 44×44 px touch target; cyan neon to match `#aim-reticle`.
- `z-index: 10` keeps it above the pause/game-over overlays.
- Reuse the existing `.hidden` class for the unsupported-API case.

### 3. Wiring — `src/main.ts`

Near the `window` `resize` listener:

```ts
const fullscreenButton = document.getElementById('fullscreen-button');
if (fullscreenButton && typeof document.documentElement.requestFullscreen !== 'function') {
  fullscreenButton.classList.add('hidden');
} else if (fullscreenButton) {
  fullscreenButton.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => { /* fullscreenchange resyncs */ });
    } else {
      document.documentElement.requestFullscreen().catch(() => { /* fullscreenchange resyncs */ });
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const isFullscreen = document.fullscreenElement !== null;
    fullscreenButton.classList.toggle('is-fullscreen', isFullscreen);
    fullscreenButton.setAttribute('aria-pressed', String(isFullscreen));
    fullscreenButton.setAttribute('aria-label', isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen');
    fullscreenButton.title = isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen';
  });
}
```

- Guard against a missing element (throw-free, like `hud.ts`'s
  `?? document.body` fallback style — here a no-op is fine).
- Do not call `sound.ensure()`, `requestPointerLock()`, or any sim
  reset from this handler.

### 4. Docs

- `README.md`: one line under Controls (or Run) noting the top-right
  button toggles fullscreen.
- `ARCHITECTURE.md`: one sentence in the `src/main.ts` layering bullet
  mentioning the fullscreen toggle. No sim/render system changes.

## Edge cases

- **Esc while pointer-locked:** exits pointer lock first (existing
  behavior); a second Esc exits fullscreen and `fullscreenchange`
  flips the icon back. No code needed.
- **Request rejected** (iframe without `allowfullscreen`, rapid
  double-click): promise rejection caught; icon unchanged until
  `fullscreenchange` fires.
- **Touch:** button is outside the canvas, so `TouchInput` never
  sees its `pointerdown`; a tap toggles fullscreen normally.
- **Fullscreen while paused/game over:** allowed; overlays remain
  visible because the document (not `#app`) is fullscreened.
- **Unsupported API:** button hidden at startup; no listener attached.

## Out of scope

- Keyboard shortcut for fullscreen (F is already down-thrust).
- Double-click canvas to toggle fullscreen.
- Persisting a fullscreen preference across reloads.
- Minimizing the OS window (not possible from a web page).

## Validation

- `npm run typecheck`, `npm test`, `npm run build` (per AGENTS.md).
  No new tests: the feature is DOM-only with no pure logic.
- Manual (desktop): click button → fullscreen, icon flips to inward
  arrows, canvas/HUD resize correctly; click again → exits, icon
  flips back; Esc exits and icon flips back; click canvas after
  entering fullscreen → pointer lock still works; game-over overlay
  still visible in fullscreen.
- Manual (touch / DevTools device emulation): tap button toggles
  fullscreen; left/right touch controls unaffected.
- Code review: unsupported-API guard hides the button (iPhone Safari
  cannot be exercised in desktop DevTools).
