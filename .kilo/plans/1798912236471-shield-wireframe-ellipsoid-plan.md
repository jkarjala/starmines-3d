# Spawn Shield: Wireframe Ellipsoid (Less View Blocking) — Implementation Plan

## Context

The spawn shield added in the previous plan renders as a solid additive sphere
(`src/render/shield.ts:15-27`, radius 2.2 u in all axes, opacity 0.12–0.28).
In chase view it fills the screen with a tinted disc and blocks the view of the
ship, arena, and HUD-adjacent area. The fix is purely visual — the shield is a
timer-based protection in `src/sim/` (`spawnShieldTimer` / `shieldActive` in
`stepSim`), not a spatial collision test, so nothing in `src/sim/` behaviour
changes except one new config field.

## Decisions (resolved with user)

- **Axis — ship-local Y.** The ellipsoid flattens along the ship's local up
  axis, not world Y, so the bubble stays attached to the hull when pitching
  or rolling. This requires passing the interpolated `renderQuat` into
  `shield.sync`, mirroring `shipRenderer.sync` (`src/main.ts:616-617`).
- **Hybrid render — wireframe + faint fill.** A `WireframeGeometry`
  `LineSegments` layer (like `src/render/boss.ts:27-29`) over a very faint
  additive fill, so the shield still reads as a bubble and can flash on an
  absorbed hit, without the solid tint that blocked the view.
- **Flatten amount — `spawnShieldYScale: 0.6` in config.** X/Z stay at
  `spawnShieldRadius` 2.2 u; Y semi-axis becomes 1.32 u (40% shorter, still
  0.47 u above the dorsal fin at y = 0.85, `src/render/ship.ts:83-84`).
  Bake it into the geometry with `geometry.scale(1, yScale, 1)` at creation
  (before deriving `WireframeGeometry`), so `sync` keeps uniform
  pulse/flash scaling.
- **Opacities.** Wireframe: idle `0.35 + 0.25 * (sin(state.time * 6) * 0.5 + 0.5)`
  (0.35–0.60), flash `max(…, 0.5 + 0.45 * flashFactor)` → up to 0.95.
  Fill: idle `0.03 + 0.03 * (…)` (0.03–0.06), flash `max(…, 0.12 + 0.18 * flashFactor)`
  → up to 0.30. Both multiplied by the existing `fadeOutFactor` (min 0.35 in
  the last `spawnShieldFadeDuration`); flash terms are 0 when
  `shieldFlashTimer <= 0` (do not let the flash floor force idle opacity up).
  Existing shimmer phase, pulse `1 + 0.03 * sin(…)`, and flash scale
  `× (1 + 0.12 * flashFactor)` are unchanged.
- **Density — 16 × 12.** `SphereGeometry(radius, 16, 12)` feeding
  `WireframeGeometry` — sparse enough that diagonals don't recreate a
  mesh-like veil (the current 24 × 18 would).
- **Out of scope:** sim timers, arming sites, `damageShip` `shielded`
  semantics, collision checks, `spawnShieldRadius` meaning (visual XZ
  radius only), and any pickup-grant extension point. No new tests: rendering
  is not unit-tested per `AGENTS.md` (no WebGL/Three.js tests); the only
  sim-side change is a config field.

## Batches

### Batch 1 — Config field (1 file) — FIRST, Batch 2 depends on it

- `src/sim/config.ts:84-87` — add `spawnShieldYScale: number` to `SimConfig`
  after `spawnShieldFadeDuration`.
- `src/sim/config.ts:178-181` — add `spawnShieldYScale: 0.6` to
  `DEFAULT_CONFIG` after `spawnShieldFadeDuration: 0.5`.

### Batch 2 — Wireframe ellipsoid renderer (2 files) — DEPENDS on Batch 1

- `src/render/shield.ts` (whole file, ~60 lines) — rewrite creation and `sync`:
  - `SphereGeometry(config.spawnShieldRadius, 16, 12)`, then
    `geometry.scale(1, config.spawnShieldYScale, 1)` before any use.
  - Fill: `THREE.Mesh` on the scaled geometry, `MeshBasicMaterial`
    (0x88ffff, `transparent`, `AdditiveBlending`, `depthWrite: false`,
    `DoubleSide`) — as today, but opacity driven by the faint-fill formula.
  - Wire: `THREE.LineSegments(new THREE.WireframeGeometry(geometry),
    new THREE.LineBasicMaterial({ color: 0x88ffff, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false }))`.
  - Both: `frustumCulled = false`, `renderOrder = 9`, initially hidden,
    added to the scene.
  - `sync(position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState)`:
    hide **both** objects when `state.dying || state.gameOver ||
    state.ship.spawnShieldTimer <= 0`. Else `position.copy` /
    `quaternion.copy(orientation)`, compute shimmer/pulse/fade/flashFactor
    exactly as today, set both opacities per the formulas above, and set
    `scale.set(s, s, s)` (uniform `pulse * (1 + 0.12 * flashFactor)`) on both.
    No allocations in `sync`. Update the header comment: wireframe
    ellipsoid, ship-local Y flatten, faint fill.
- `src/main.ts:617` — change `shield.sync(renderPos, state)` to
  `shield.sync(renderPos, renderQuat, state)` (the `renderQuat` used at
  line 616). No import or creation-site change (`:20`, `:52` unchanged).

### Batch 3 — Docs (1 file) — DEPENDS on Batch 2

- `ARCHITECTURE.md` render section (~lines 536-547, shield paragraph) —
  replace the solid-sphere description with: wireframe ellipsoid (16×12
  `WireframeGeometry` + faint fill), `spawnShieldYScale` 0.6 flattening
  along ship-local Y (geometry-baked, `sync` takes `renderQuat`), line
  opacity 0.35–0.60 / fill 0.03–0.06, flash up to 0.95 / 0.30, same
  shimmer/fade/renderOrder 9/hide conditions. Also add
  `spawnShieldYScale` to the config-field list in the shield paragraph
  (~lines 170-174) if it enumerates all four fields.

## Risks / edge cases

- `WireframeGeometry` must be built from the **already Y-scaled** geometry;
  building it first would produce spherical lines on an ellipsoid fill.
- `MeshBasicMaterial`/`LineBasicMaterial` are unlit, so `geometry.scale`
  skewing normals is irrelevant.
- Additive wireframe lines on a bright arena wall may still be hard to read
  at idle 0.35 — acceptable; flash to 0.95 covers hit feedback. Do not
  raise idle opacity without re-checking view-through in the screenshot
  scenario (wave 1, chase view, shield active).
- `LineBasicMaterial` ignores `linewidth` in WebGL — lines stay 1 px; that
  is the intent (thin, see-through).
- No `sync` allocation regression: only scalar math and `copy` calls, as before.

## Validation

- `npm run typecheck`, `npm test` (546 tests, unchanged — config field only),
  `npm run build`.
- Manual: start the game (wave 1) — shield appears as a flattened wireframe
  ellipsoid hugging the ship, view through it is clear, no large tinted disc;
  pitch/roll — ellipsoid follows ship orientation, fin stays inside it.
  Take a hit during the 2 s (e.g. `#debug=11`, advance a wave) — wireframe
  flashes bright and fill briefly tints, no hull loss; shield fades in the
  last 0.5 s and disappears on expiry. `#debug=god` behaviour unchanged.
