# Circular wall flash: bounce r=5 + laser impact r=1 (100% → 20% falloff)

## Goal

When an object (ship or mine) bounces off an **outer** wall, flash only a
circle of radius **5 world units** centered on the impact point, with flash
intensity falling **linearly from 100% at the center to 20% at r=5** and
**0 beyond r=5**. The grid keeps its existing slight proximity highlight
everywhere else. Core faces keep their existing whole-face emissive flash.

Additionally, when a **laser** hits an **outer** wall, flash a smaller
circle of radius **1 world unit** at the exact ray-plane impact point, with
the same linear 100% → 20% falloff. Laser hits on the core produce no
flash (as today). Laser life expiry produces no flash.

## Current state (verified)

- `src/sim/arena.ts:52-109` `collideArenaSphere()` sets only `face.flash = 1`
  on bounce — no impact position is recorded. Called by ship
  (`src/sim/game.ts:170`) and mines (`src/sim/mines.ts:161`).
- `src/sim/game.ts:193-197` decays `flash *= exp(-6·dt)`; `computeProximity`
  is per-face smoothstep over `warningRange = 12`.
- `src/render/arena.ts:38-48,116-138` outer grids are one `LineSegments`
  with a single `LineBasicMaterial.opacity = 0.08 + proximity*0.55 + flash*0.37`
  for the whole face; outer wall planes stay black (`emissiveIntensity = 0`).
  Core faces use whole-plane emissive `0.15 + proximity*1.5 + flash*2.5`.
- `createArenaRenderer(scene)` (`src/render/arena.ts:66`) takes no config;
  called at `src/main.ts:31`.
- Lasers despawn on `laserHitsArena()` (`src/sim/lasers.ts:47-50`), a
  boolean-only check (`src/sim/arena.ts:111-127`) — no face, no impact
  point, no flash. Lasers move 1.5 u/tick (90 u/s ÷ 60), so the post-move
  position overshoots the wall plane. Grid spacing is 4 u, so a radius-1
  circle usually contains no grid vertex — the per-vertex bounce mechanism
  cannot render it.

## Decisions (confirmed with user)

1. **Scope:** ship + mines, outer 6 faces only. Core unchanged.
2. **Radius:** 5 world units (diameter 10 on an 80 u face).
3. **Falloff:** linear `1 - 0.8·(d/5)` for `d ≤ 5`, `0` for `d > 5`
   (hard 20% → 0 rim, accepted).
4. **Rendering:** per-vertex grid colors (not a flash disc, not a shader).
   Outer planes stay black; only grid lines brighten.
5. **Proximity preserved exactly:** per-vertex intensity
   `clamp(0.08 + 0.55·proximity + flash·falloff·0.37, 0, 1)`.
   At contact + full flash: center 1.0, rim 0.704, outside circle 0.63.
6. **Impact state:** preallocated world-space `flashPoint: Vec3` on
   `WallFaceState`; `flashRadius` / `flashEdgeFactor` in `ArenaConfig`;
   pure `flashFalloff()` helper in `src/sim/arena.ts`.
7. **Laser scope:** outer 6 faces only; core laser hits flash nothing.
8. **Laser rendering:** one additive `CircleGeometry` disc (r=1) per outer
   face with a shared procedural radial-gradient texture (alpha 1.0 →
   0.2), `opacity = laserFlash`. Separate from the vertex-color bounce
   flash because grid vertices (spacing 4 u) cannot resolve r=1.
9. **Laser falloff/peak:** same linear 100% → 20% (baked into the texture),
   peak opacity 1.0, decayed `exp(-6·dt)` like bounce flash.
10. **Laser impact point:** exact ray-plane intersection from the pre-move
    position (not the overshot post-move position); corner/edge hits
    record each penetrated outer face.
11. **Laser state:** separate preallocated `laserFlash` + `laserFlashPoint`
    on `WallFaceState` (never clobbers bounce flash); config
    `laserFlashRadius = 1`, reusing `flashEdgeFactor = 0.2`.

## Implementation tasks

### 1. Sim — config (`src/sim/config.ts`)

- Add `flashRadius: number`, `flashEdgeFactor: number`, and
  `laserFlashRadius: number` to `ArenaConfig`.
- `DEFAULT_CONFIG.arena`: `flashRadius: 5`, `flashEdgeFactor: 0.2`,
  `laserFlashRadius: 1`.

### 2. Sim — impact point + falloff (`src/sim/arena.ts`)

- Add `flashPoint: Vec3` to `WallFaceState`; initialize `{x:0,y:0,z:0}` in
  `createWallFaces()` (no allocation after creation).
- Add internal helper `recordFlash(face, position)` that sets `flash = 1`
  and copies `position` into `face.flashPoint`. Use it at all three bounce
  sites (outer ±, core). Last hit wins; corner hits set each face's own
  point. Core points are recorded but ignored by the renderer.
- Export pure helper:
  ```ts
  export function flashFalloff(distance: number, radius: number, edgeFactor: number): number
  ```
  `distance <= 0 → 1`; `distance >= radius → 0` (also `radius <= 0 → 0`);
  otherwise `1 - (1 - edgeFactor) * (distance / radius)`.
- Add `laserFlash: number` and `laserFlashPoint: Vec3` to `WallFaceState`;
  initialize `0` / `{x:0,y:0,z:0}` in `createWallFaces()`.
- Export `recordLaserImpact(prevPosition, nextPosition, arena, faces): void`:
  for each axis where `|nextPosition| >= outerHalf`, compute the segment
  fraction `t = (sign*outerHalf - prev) / (next - prev)` clamped to
  `[0, 1]`, set `impact = prev + (next - prev) * t`, then
  `laserFlash = 1` and copy `impact` into `laserFlashPoint` for that face.
  Outer axes only (core ignored); no allocation. Guard `next === prev`
  on an axis (skip that axis).
- No change to bounce math, `computeProximity`, or flash decay.

### 3. Sim — reset (`src/sim/game.ts`)

- In `resetSim()` face loop, also zero `flashPoint`, `laserFlash`, and
  `laserFlashPoint` (stale points are harmless while flash is 0, but reset
  keeps state deterministic).
- In the decay loop, also apply `laserFlash *= decay` alongside `flash`.
  The `dying` early-return path is unchanged.

### 4. Sim — laser impact recording (`src/sim/lasers.ts`)

- In the move loop, copy the pre-move position into `state.scratch.tmpVec`
  before integrating.
- Split the despawn condition: on `laserHitsArena()` (arena hit only, not
  life expiry), call `recordLaserImpact(prev, laser.position, config.arena,
  state.faces)` before deactivating. Life expiry alone records nothing.
- No change to firing, velocity, or mine-collision handling.

### 5. Render — per-vertex grid flash + laser discs (`src/render/arena.ts`)

- Change signature to `createArenaRenderer(scene, config: SimConfig)` (or
  `ArenaConfig`); update the call in `src/main.ts:31`. Use
  `config.arena.flashRadius` / `flashEdgeFactor` — no duplicated constants.
- `buildGrid()`: add a preallocated `color` attribute initialized to
  `faceColor × 0.08`; material becomes
  `LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1 })`
  (material `color` stays white so vertex colors carry the face color).
  Remove the old `opacity: 0.35` / post-build `opacity = 0.08` assignments.
- Per outer face, store at build time: the `LineSegments`, its position
  array, its color array, base RGB from `def.color` (via `THREE.Color`),
  face position, and the inverse of the face rotation quaternion.
  Preallocate one scratch `THREE.Vector3` in the renderer closure.
- `sync()` outer branch (replace the `gridMaterial.opacity` logic):
  1. Convert impact point to grid-local coords:
     `scratch.subVectors(face.flashPoint, facePos).applyQuaternion(invQuat)`
     → `(lx, ly)`.
  2. For each vertex, read `(x, y)` from the position array, compute
     `d = hypot(x - lx, y - ly)`, `falloff = flashFalloff(d, radius, edge)`,
     `intensity = clamp(0.08 + proximity*0.55 + flash*falloff*0.37, 0, 1)`,
     write `color = baseRGB * intensity`.
  3. Set `colorAttr.needsUpdate = true`.
  - Zero allocations in `sync()` (reuse arrays/scratch only).
  - Keep `material.emissiveIntensity = 0` for outer planes.
- Laser discs (outer faces only): build one shared 64×64 `CanvasTexture`
  radial gradient (alpha 1.0 at center → 0.2 at rim, hard edge) once.
  Per outer face, one `CircleGeometry(config.arena.laserFlashRadius)`
  with `MeshBasicMaterial({ map, color: def.color, transparent: true,
  blending: THREE.AdditiveBlending, depthWrite: false, side:
  THREE.DoubleSide })`, same position/rotation as the face, offset
  +0.02 along the outward normal (into the corridor) to avoid z-fighting
  with the plane/grid. Store per face: disc mesh, its material, face
  position, inverse rotation quaternion (reuse the grid's stored values).
- `sync()` outer branch, after the vertex-color update: convert
  `face.laserFlashPoint` to grid-local coords with the same
  `subVectors`/`applyQuaternion` scratch, then set the disc's world
  position to `facePos + R·(lx, ly, 0) + outward·0.02` (preallocated
  scratch vectors; `R` is the face rotation), and set
  `discMaterial.opacity = face.laserFlash` (hide via opacity 0 when
  decayed; no visibility toggling needed).
- Core branch unchanged.

### 6. Tests (`src/sim/arena.test.ts`, `src/sim/lasers.test.ts`)

- `flashFalloff`: `d=0 → 1`, `d=2.5 → 0.6`, `d=5 → 0`, `d=6 → 0`,
  custom `edgeFactor` (e.g. `0.5` at `d=2.5 → 0.75`), `radius <= 0 → 0`.
- Outer bounce cases: `flashPoint` equals the clamped position
  (e.g. PosX hit at `y=3, z=-2` → `flashPoint ≈ (38.8, 3, -2)`).
- Core corner case: both faces get their own `flashPoint`.
- `recordLaserImpact` / `updateLasers`: head-on hit at `x=39.9 → 41.4`
  sets `OuterPosX.laserFlash = 1` and `laserFlashPoint ≈ (40, y, z)`
  (exact plane, not the overshot 41.4); diagonal hit records the exact
  tangential coords; corner hit sets both faces; core hit and life
  expiry set no `laserFlash`; bounce `flash`/`flashPoint` untouched.
- Existing `flash` assertions must still pass. No render/WebGL tests
  (per AGENTS.md); the falloff math is covered via the sim helper.

### 7. Docs

- `ARCHITECTURE.md`: Arena section — record `flashPoint` on bounce and
  `laserFlashPoint` on laser impact, local circular flashes; Rendering
  section — per-vertex grid colors (bounce, r=5) plus additive r=1 laser
  discs, falloff formula, proximity formula preserved, core unchanged.
- `README.md` (controls/features line ~62-63): mention the localized
  circular wall flash and the small laser-impact flash.

## Validation

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

Manual check (dev server): bounce ship and a mine off an outer wall —
bright spot at the contact point fading to 20% at 5 u, no glow outside
the circle except the slight proximity brightening as the ship approaches;
core bounces still flash the whole core face; corner hits flash both faces.
Fire lasers at an outer wall — a small r=1 disc flashes at the exact hit
point and fades; firing into the core or letting a laser expire shows no
flash; a laser hit does not disturb a bounce flash on the same face.

## Risks / notes

- Grid spacing is 4 u vs radius 5 u, so only ~2–3 vertices span the circle;
  falloff is interpolated linearly along line segments. Acceptable for a
  1 px line effect; a shader was rejected for this.
- `LineBasicMaterial` vertex colors multiply `material.color` — it must
  remain white, and `opacity` must stay 1 (brightness lives in the colors).
- Flash during the `dying` early-return in `stepSim` is not decayed until
  normal stepping resumes — pre-existing behavior, out of scope.
- Laser discs are solid additive markers (unlike the grid-only bounce
  flash); the +0.02 normal offset and `depthWrite: false` keep them from
  z-fighting the coplanar plane/grid.

## Out of scope

Core-face circular flash (bounce or laser), changing flash decay or
proximity formula, laser sub-stepping, flash discs/shaders for the bounce
flash, multi-impact accumulation (last hit wins per face, per flash kind).
