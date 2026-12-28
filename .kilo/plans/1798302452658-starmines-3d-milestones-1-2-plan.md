# StarMines 3D — Milestones 1 & 2 Plan

Status: planning only. No application code written. Implement in order; verify each milestone with `npm run typecheck`, `npm test`, `npm run build`.

## 1. Goal and scope

Full 3D 6DoF Omega Race-style arena shooter: Vite + TypeScript + Three.js, neon vector-3D aesthetic. This plan covers **only Milestones 1–2** (playtestable 6DoF flight, drift, wall-bouncing, then mines/target loop).

Out of scope for M1–M2: enemy AI/ships, power-ups, sound, particles beyond wall flash, persistence/high scores, multiplayer, swept/raycast collision, mine–mine collision, camera wall-collision, passive drag.

## 2. Resolved decisions (locked)

| Area | Decision |
|---|---|
| Arena | Outer half-extents `±40` on all axes; inner solid core half-extents `±10`; ship radius `1.2`; spawn `(0, 0, 28)`, identity orientation, forward = local `-Z` (toward core). Corridor width 30 per side. |
| Fixed step | `dt = 1/60`; frame delta clamped to `0.05s`; accumulator in `main.ts` only. |
| Thrust | Forward/reverse `30 u/s²`; strafe/up/down `22 u/s²`; no passive drag (pure inertia/drift). |
| Rotation | Pitch/yaw `2.2 rad/s`; roll `3.0 rad/s`; mouse sensitivity `0.0023 rad/px`. |
| Brake | Space: velocity `*= exp(-4.0 * dt)` while held (smooth exponential, no position snap). |
| Bounce | Restitution `1.0` (elastic). Single-step: clamp position to face, reflect velocity component on **every** penetrated axis in one step, set that face `flash = 1`. Max ship travel `0.5 u/step < radius`, so no ship tunneling. |
| Proximity glow | Warning range `12 u` from ship surface to face plane; `proximity = smoothstep(1 - gap/12)` clamped to `[0,1]`; `0` beyond 12, `1` at contact. |
| Flash decay | `flash *= exp(-6.0 * dt)` per step, after collision so hit frame shows `1.0`. Render combines `proximity + flash` (clamped). |
| Auto-level | Toggle key `T`, off by default. When on, damps roll only (not pitch/yaw) toward world-up at `2.0 rad/s`. |
| Fire | Left-click, `8/s` (`fireInterval = 0.125s`); laser speed `90 u/s`, life `1.2s`, spawn at nose `position + forward * 2.0`. Laser pool `32`. |
| Chase camera | `7 u` behind, `2.2 u` up (ship-local), smooth-damped `1 - exp(-8 * frameDt)`, no wall collision in M1. |
| Pointer lock | Click canvas to lock; sim pauses while unlocked (mouse ignored). `Enter` restarts after game over (`R` is strafe-up, never restart). |
| Mines (M2) | Wave `N`: `min(4 + N, 12)` mines, radius `1.6`, slow drift + bob, spawn `≥15 u` from ship and outside core expanded by `2 u`. Laser hit: `+100` score. Ship hit: `hull - 1` + respawn at spawn (velocity zeroed, orientation identity). Start hull `3`; hull `0` → game over. Mine pool `16`. Seeded RNG (mulberry32) for deterministic tests. Mines bounce elastically off outer/core faces like the ship. |
| Collisions (M2) | Laser–mine and ship–mine: sphere–sphere. Laser despawns on outer/core face hit (point vs AABB, radius 0). Mine–mine ignored. |
| Scaffold | Vite + TypeScript `strict` + Three.js + Vitest. `index.html` entry. DOM HUD overlay (crosshair, score, wave, hull). Walls: transparent emissive planes per face + `LineSegments` grid overlay; floor/ceiling tinted differently. Pooled meshes for ship/lasers/mines. |
| Sim purity | `src/sim/` is pure TypeScript, **zero Three.js imports**. `src/render/` only reads sim state. Zero allocations in `sim.update()`/`render.sync()` hot loops: preallocated scratch, reused pools. |

## 3. Folder layout

```
starmines-3d/
├── index.html                  # Vite entry, canvas + HUD DOM roots
├── package.json                # scripts: dev, build, preview, typecheck, test
├── tsconfig.json               # strict, ES2022, moduleResolution bundler
├── vite.config.ts              # Vite + Vitest config (include src/**/*.test.ts)
├── README.md                   # usage + build instructions (create in M1, update in M2)
├── ARCHITECTURE.md             # draft in §6; create in M1, update in M2
├── src/
│   ├── main.ts                 # loop, accumulator, pointer-lock pause, wiring
│   ├── style.css               # neon HUD / crosshair / overlays
│   ├── sim/                    # PURE TS — no Three.js imports
│   │   ├── vec3.ts             # mutable {x,y,z} math, out-param functions
│   │   ├── quat.ts             # mutable {x,y,z,w} math
│   │   ├── config.ts           # ArenaConfig / SimConfig + DEFAULT_CONFIG
│   │   ├── input.ts            # InputState (type only; mapper lives in src/input/)
│   │   ├── arena.ts            # AABB bounce + proximity + laser point test
│   │   ├── ship.ts             # 6DoF integration (rotation, thrust, brake)
│   │   ├── lasers.ts           # spawn / update / wall despawn
│   │   ├── game.ts             # createSimState, resetSim, stepSim orchestrator
│   │   ├── rng.ts              # M2: mulberry32 seeded RNG
│   │   ├── mines.ts            # M2: spawnWave, updateMines, collisions
│   │   └── *.test.ts           # colocated Vitest tests (vec3, quat, arena, ship, lasers, game, mines)
│   ├── input/
│   │   └── pointerLockInput.ts # keyboard + mouse → InputState; T toggle; locked flag
│   └── render/
│       ├── scene.ts            # renderer, scene, fog/background, resize
│       ├── arena.ts            # 12 face planes + grid LineSegments, glow/flash sync
│       ├── ship.ts             # wireframe ship mesh, sync from ShipState
│       ├── lasers.ts           # pooled laser meshes
│       ├── mines.ts            # M2: pooled mine meshes
│       ├── camera.ts           # chase camera update
│       └── hud.ts              # DOM HUD: crosshair, score, wave, hull, overlays
└── public/                     # (empty unless assets added later)
```

M1 creates everything except `sim/rng.ts`, `sim/mines.ts`, `render/mines.ts` and their tests. M2 adds those plus HUD score/wave/hull wiring (HUD skeleton exists in M1 with crosshair only).

## 4. Exact `src/sim/` interfaces

Conventions: all math functions mutate an `out` parameter and return `void` (except pure scalar helpers). `out` may alias inputs where noted. No function allocates. Ship-local axes: forward `(0,0,-1)`, right `(1,0,0)`, up `(0,1,0)`, rotated by `orientation`.

### 4.1 `vec3.ts` / `quat.ts`

```ts
export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }

export function createVec3(x?: number, y?: number, z?: number): Vec3
export function vec3Set(out: Vec3, x: number, y: number, z: number): void
export function vec3Copy(out: Vec3, a: Vec3): void          // alias-safe
export function vec3Zero(out: Vec3): void
export function vec3Add(out: Vec3, a: Vec3, b: Vec3): void  // alias-safe
export function vec3Sub(out: Vec3, a: Vec3, b: Vec3): void  // alias-safe
export function vec3Scale(out: Vec3, a: Vec3, s: number): void
export function vec3Dot(a: Vec3, b: Vec3): number
export function vec3Cross(out: Vec3, a: Vec3, b: Vec3): void // alias-safe
export function vec3Length(a: Vec3): number
export function vec3LengthSq(a: Vec3): number
export function vec3Normalize(out: Vec3, a: Vec3): boolean   // false if |a| < 1e-9; out unchanged
export function vec3Lerp(out: Vec3, a: Vec3, b: Vec3, t: number): void

export function createQuat(x?: number, y?: number, z?: number, w?: number): Quat
export function quatIdentity(out: Quat): void
export function quatSetAxisAngle(out: Quat, axis: Vec3, angle: number): void // axis assumed unit
export function quatMultiply(out: Quat, a: Quat, b: Quat): void // out = a * b (apply b first); alias-safe
export function quatConjugate(out: Quat, q: Quat): void
export function quatNormalize(out: Quat, q: Quat): boolean     // false if norm < 1e-9
export function quatRotateVec(out: Vec3, q: Quat, v: Vec3): void // alias-safe (scalar intermediates)
```

### 4.2 `config.ts`

```ts
export interface ArenaConfig {
  outerHalf: Vec3;   // {40, 40, 40}
  coreHalf: Vec3;    // {10, 10, 10}
  shipRadius: number; // 1.2
  warningRange: number; // 12
}

export interface SimConfig {
  dt: number;                 // 1/60
  thrust: number;             // 30
  strafeThrust: number;       // 22
  pitchRate: number;          // 2.2
  yawRate: number;            // 2.2
  rollRate: number;           // 3.0
  brakeLambda: number;        // 4.0
  mouseSensitivity: number;   // 0.0023
  autoLevelRate: number;      // 2.0
  fireInterval: number;       // 0.125
  laserSpeed: number;         // 90
  laserLife: number;          // 1.2
  laserPoolSize: number;      // 32
  minePoolSize: number;       // 16
  mineRadius: number;         // 1.6
  scorePerMine: number;       // 100
  startHull: number;          // 3
  spawnPosition: Vec3;        // {0, 0, 28}
  spawnOrientation: Quat;     // identity
  arena: ArenaConfig;
}

export const DEFAULT_CONFIG: SimConfig
```

### 4.3 `input.ts`

```ts
export interface InputState {
  forward: boolean; back: boolean;        // W / S
  strafeLeft: boolean; strafeRight: boolean; // A / D
  up: boolean; down: boolean;             // R / F
  rollLeft: boolean; rollRight: boolean;  // Q / E
  brake: boolean;                         // Space
  firing: boolean;                        // left mouse button
  autoLevel: boolean;                     // toggled by T in the mapper, not per-step
  mouseDX: number; mouseDY: number;       // accumulated px since last step; consumed (zeroed) by stepSim
  locked: boolean;                        // pointer-lock state; main loop skips stepSim when false
}
export function createInputState(): InputState
export function resetInputState(input: InputState): void // clears all fields incl. mouse deltas
```

### 4.4 `arena.ts`

```ts
export enum WallFaceId {
  OuterNegX, OuterPosX, OuterNegY, OuterPosY, OuterNegZ, OuterPosZ,
  CoreNegX, CorePosX, CoreNegY, CorePosY, CoreNegZ, CorePosZ,
} // 12 faces, fixed order — faces[] in SimState uses this indexing

export interface WallFaceState {
  id: WallFaceId;
  proximity: number; // 0..1, recomputed every step
  flash: number;     // 0..1, set to 1 on bounce, decays exp(-6*dt)
}

export function createWallFaces(): WallFaceState[] // 12 entries in WallFaceId order

// Clamp position into corridor (outer box shrunk by radius, core box grown by radius),
// reflect velocity component on each penetrated axis, set flash=1 on hit faces.
// Outer: if pos > outerHalf - r → pos = outerHalf - r, vel[axis] = -|vel[axis]| (only if moving outward).
// Core:  if pos < coreHalf + r → pos = coreHalf + r, vel[axis] = -|vel[axis]| (only if moving inward).
// Corner/edge: all penetrated axes handled in one call. No-op when not penetrating.
export function collideArenaSphere(
  position: Vec3, velocity: Vec3, radius: number,
  arena: ArenaConfig, faces: WallFaceState[],
): void

// Point (radius 0) inside outer box or inside core box → true. Used for laser despawn.
export function laserHitsArena(position: Vec3, arena: ArenaConfig): boolean

// Per-face gap = distance from ship surface to face plane (outer: outerHalf - r - |pos|;
// core: |pos| - (coreHalf + r)). proximity = smoothstep(clamp(1 - gap/warningRange, 0, 1)).
export function computeProximity(
  position: Vec3, radius: number, arena: ArenaConfig, faces: WallFaceState[],
): void
```

### 4.5 `ship.ts`

```ts
export interface ShipState {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  fireCooldown: number; // seconds remaining before next laser
  alive: boolean;
}

export interface ShipScratch {
  forward: Vec3; right: Vec3; up: Vec3; accel: Vec3;
  deltaQuat: Quat; tmpQuat: Quat; tmpVec: Vec3;
}

// Order: (1) mouse pitch/yaw as local rotations — pitchAngle = -mouseDY * sens,
// yawAngle = -mouseDX * sens (mouse up/right steers up/right); (2) Q/E roll around
// local forward; (3) auto-level roll correction toward world-up if enabled;
// (4) thrust along local axes (W/S forward, A/D right, R/F up); (5) Space brake
// velocity *= exp(-brakeLambda * dt); (6) position += velocity * dt;
// (7) normalize orientation. Consumes mouseDX/mouseDY (zeroed by stepSim after call).
export function integrateShip(
  ship: ShipState, input: InputState, dt: number,
  config: SimConfig, scratch: ShipScratch,
): void

export function shipForward(out: Vec3, ship: ShipState): void // rotate (0,0,-1)
export function shipRight(out: Vec3, ship: ShipState): void   // rotate (1,0,0)
export function shipUp(out: Vec3, ship: ShipState): void      // rotate (0,1,0)
export function respawnShip(ship: ShipState, config: SimConfig): void // spawn pos/orientation, velocity 0, cooldown 0
```

### 4.6 `lasers.ts`

```ts
export interface Laser {
  active: boolean;
  position: Vec3;
  velocity: Vec3;
  life: number; // seconds remaining
}

export function createLasers(poolSize: number): Laser[]

// If input.firing && fireCooldown <= 0: activate first inactive slot at nose,
// velocity = forward * laserSpeed, life = laserLife, fireCooldown = fireInterval.
// Always decrement fireCooldown by dt (floor 0).
export function updateLasers(
  state: SimState, input: InputState, dt: number, config: SimConfig,
): void
// (move position, age life, deactivate on expiry or laserHitsArena)
```

### 4.7 `game.ts`

```ts
export interface SimScratch {
  ship: ShipScratch;
  tmpVec: Vec3; tmpVec2: Vec3; tmpQuat: Quat;
}

export interface StepFlags {
  shipHitMine: boolean;   // M2: set during this step, cleared at step start
  minesDestroyed: number; // M2: count destroyed this step
  waveCleared: boolean;   // M2: set when last mine of wave destroyed
}

export interface SimState {
  ship: ShipState;
  lasers: Laser[];
  mines: Mine[];          // M2; empty array in M1
  faces: WallFaceState[];
  score: number;
  wave: number;           // M2; 0 in M1
  hull: number;           // M2; startHull in M1 (unused)
  gameOver: boolean;      // M2
  time: number;
  flags: StepFlags;
  scratch: SimScratch;
  rng: Rng;               // M2; stub/placeholder field in M1 only if needed — prefer adding in M2
}

export function createSimState(config: SimConfig): SimState
export function resetSim(state: SimState, config: SimConfig): void // ship respawn, lasers/mines off, score/wave/hull reset, M2: spawnWave(1)

// Fixed-step order: clear flags → integrateShip → collideArenaSphere(ship) →
// updateLasers → [M2: updateMines, laser–mine, ship–mine, wave check] →
// decay all face flashes → computeProximity → time += dt → zero mouseDX/mouseDY.
// No-op (except flag clear) when gameOver.
export function stepSim(state: SimState, input: InputState, dt: number, config: SimConfig): void
```

### 4.8 `rng.ts` / `mines.ts` (M2 only)

```ts
export interface Rng { next(): number } // returns [0, 1)
export function createRng(seed: number): Rng // mulberry32

export interface Mine {
  active: boolean;
  position: Vec3;
  velocity: Vec3;   // slow drift, bounced off arena faces
  bobPhase: number; // radians, advances with time
  bobAxis: Vec3;    // unit axis for sinusoidal offset (render/sim shared)
  radius: number;   // config.mineRadius
}

export function createMines(poolSize: number): Mine[]
// Wave N: count = min(4 + N, 12). Rejection-sample positions: inside outer box
// shrunk by radius+1, outside core grown by radius+2, ≥15 u from ship. Random
// drift speed 1–3 u/s, random bobAxis, bobPhase random. Uses state.rng.
export function spawnWave(state: SimState, config: SimConfig): void
// Advance bobPhase, integrate drift, collideArenaSphere(mine) (flash on hit).
// Bob offset is visual-only in render (position + bobAxis * sin(phase) * 0.6);
// collision uses base position. Document this split explicitly.
export function updateMines(state: SimState, dt: number, config: SimConfig): void
// Sphere–sphere: laser active && distSq < (mine.radius)^2 → deactivate both,
// score += scorePerMine, flags.minesDestroyed++.
export function checkLaserMineCollisions(state: SimState, config: SimConfig): void
// Sphere–sphere ship vs mine: hull--, deactivate mine, respawnShip, flags.shipHitMine.
// hull <= 0 → gameOver = true. Only first hit per step (respawn clears overlap).
export function checkShipMineCollisions(state: SimState, config: SimConfig): void
```

## 5. File-by-file tasks

### Milestone 1 — 3D Box Arena, 6DoF Flight, Proximity Glow & Wall Bounces

1. **Scaffold** — `package.json` (scripts `dev`/`build`/`preview`/`typecheck`/`test`), `tsconfig.json` (`strict`, `noUncheckedIndexedAccess` off unless tests prove safe), `vite.config.ts` (Vitest `include: ['src/**/*.test.ts']`, `environment: 'node'`), `index.html` (canvas container + HUD DOM: crosshair, pause overlay, game-over overlay hidden in M1), `src/style.css` (neon HUD). Install `three`, `@types/three`, `vitest`, `typescript`, `vite`. Create `README.md` (run/build/test) and `ARCHITECTURE.md` from §6 draft.
2. **`src/sim/vec3.ts` + `vec3.test.ts`** — §4.1. Tests: add/sub/scale/dot/cross/length/normalize (incl. zero-vector `false`), lerp, alias-safety (`vec3Add(v, v, v)`).
3. **`src/sim/quat.ts` + `quat.test.ts`** — §4.1. Tests: identity rotation, axis-angle 90° about Y maps `-Z → -X` (sign per §4.1), multiply order, normalize, conjugate inverse, alias-safety.
4. **`src/sim/config.ts`** — §4.2 constants exactly as locked. No tests needed beyond a smoke import in `game.test.ts`.
5. **`src/sim/input.ts`** — §4.3 types + factories.
6. **`src/sim/arena.ts` + `arena.test.ts`** — §4.4. Tests: outer bounce on each of 6 axes (position clamped, velocity reflected, speed preserved, flash=1 on correct face only); core bounce on each of 6 axes; corner (two axes in one call); no bounce when moving away / inside corridor; proximity: 0 at gap ≥12, 1 at contact, smoothstep midpoint `0.5` at gap 6, per-face independence (approach +X outer vs core face); `laserHitsArena` inside outer / inside core / corridor.
7. **`src/sim/ship.ts` + `ship.test.ts`** — §4.5. Tests: W thrust accelerates along forward, S reverses, A/D/R/F strafe along local axes; no input → velocity unchanged (drift); Space brake: after `t` seconds speed `≈ v0 * exp(-4t)` (tolerance 1e-6); mouseDX>0 yaws right, mouseDY<0 pitches up; Q/E roll; auto-level reduces roll toward world-up and does not change pitch/yaw; orientation stays unit-norm after many steps; position integrates `v*dt`.
8. **`src/sim/lasers.ts` + `lasers.test.ts`** — §4.6. Tests: fire spawns at nose with forward velocity, cooldown blocks second shot, expiry after `laserLife`, wall/core despawn, pool reuse (first inactive slot), no fire when not firing.
9. **`src/sim/game.ts` + `game.test.ts`** — §4.7. Tests: `createSimState` spawn state; `stepSim` integrates ship + bounces + flashes + proximity in one step; mouse deltas zeroed after step; flash decays `exp(-6dt)`; game loop order (laser fired from post-rotation orientation). M1 `mines: []`, `wave: 0`.
10. **`src/input/pointerLockInput.ts`** — Keyboard: `KeyW/A/S/D/R/F/Q/E`, `Space` (prevent default scroll), `KeyT` toggles `autoLevel` on `keydown` only. Mouse: `mousemove` accumulates `mouseDX/DY` only when `document.pointerLockElement` set; `mousedown`/`mouseup` (button 0) → `firing`. `pointerlockchange` → `locked`. Expose `attach(canvas, input)` / `detach()`.
11. **`src/render/scene.ts`** — WebGLRenderer (antialias), black background + subtle fog, perspective camera (FOV 75), resize handler. No sim imports beyond types.
12. **`src/render/arena.ts`** — Build 12 faces: for each, a transparent `Mesh` plane (emissive material, `side: DoubleSide`, depthWrite false) sized to face, plus `LineSegments` grid (spacing 4 u, brighter border). Floor (`OuterNegY`) / ceiling (`OuterPosY`) tinted differently (e.g. cyan vs magenta). `sync(state)`: per face `emissiveIntensity = base + proximity * 1.5 + flash * 2.5` (clamped), no allocation.
13. **`src/render/ship.ts`** — Wireframe ship (cone + ring + fins, `EdgesGeometry`/`LineSegments`, neon color). `sync(state)`: copy `position`/`orientation` into mesh (reuse scratch `Vector3`/`Quaternion`).
14. **`src/render/lasers.ts`** — Preallocate `laserPoolSize` small elongated meshes, `visible` toggled by `active`, position/orientation from velocity direction.
15. **`src/render/camera.ts`** — `update(state, frameDt)`: desired = `shipPos - forward*7 + up*2.2`; `camera.position.lerp(desired, 1 - exp(-8*frameDt))`; `camera.lookAt(shipPos + forward*10)`. Initialize on first call to desired (no swoop-in).
16. **`src/render/hud.ts`** — Cache DOM refs; `sync(state)`: crosshair always visible when locked; pause overlay when `!locked`; M1 shows controls hint only.
17. **`src/main.ts`** — Create config/state/input/renderer; `requestAnimationFrame` loop: clamp delta `0.05`, accumulate, `while (acc >= dt) stepSim(...)` (skip stepping when `!input.locked`), `render.sync` (arena/ship/lasers/camera/hud), `renderer.render`. Canvas click → `requestPointerLock()`.
18. **Verify M1** — `npm run typecheck && npm test && npm run build`. Manual playtest: drift (release W, keep velocity), bounce all 12 faces with flash, glow brightens approaching walls, Space brake, Q/E roll, T auto-level, lasers fire forward, pause on Esc.

### Milestone 2 — 3D Floating Mines & Target Loop

1. **`src/sim/rng.ts` + `rng.test.ts`** — mulberry32; tests: deterministic sequence for same seed, range `[0,1)`, different seeds differ.
2. **`src/sim/mines.ts` + `mines.test.ts`** — §4.8. Tests: wave counts `5, 6, …, 12, 12` for waves 1–12; spawn constraints (outside core+2, ≥15 from ship, inside outer−radius−1) over many seeds; drift integration + wall bounce; laser–mine hit scores `+100` and deactivates both; miss leaves both active; ship–mine hit decrements hull, respawns ship, deactivates mine; hull 0 → `gameOver`; wave-clear detection in `game.ts` test.
3. **`src/sim/game.ts` (extend) + `game.test.ts` (extend)** — Add `rng`, `mines`, `wave`, `hull`, `gameOver`, `flags`; `resetSim` spawns wave 1; `stepSim` order per §4.7; when all mines inactive and `!gameOver` → `wave++`, `spawnWave`, `flags.waveCleared = true`. `Enter` handling in `main.ts` calls `resetSim` when `gameOver`.
4. **`src/render/mines.ts`** — Preallocate `minePoolSize` wireframe icosahedron meshes (spiky neon), `sync(state)`: visible by `active`, position = base + `bobAxis * sin(bobPhase) * 0.6`, slow rotation from `time`.
5. **`src/render/hud.ts` (extend)** — Score, wave, hull (e.g. `HULL ▮▮▮`), game-over overlay with `Enter to restart`; update only when values change (cache last values).
6. **`src/main.ts` (extend)** — Wire `render/mines.ts`, `Enter` → `resetSim` when `gameOver`, re-lock pointer on click after game over.
7. **Docs** — Update `README.md` (M2 controls/scoring) and `ARCHITECTURE.md` (mines, waves, RNG, HUD).
8. **Verify M2** — `npm run typecheck && npm test && npm run build`. Manual playtest: mines drift/bob in corridor, laser kills score, wave increments, ship hit costs hull + respawn, game over at hull 0, Enter restarts.

## 6. Initial `ARCHITECTURE.md` draft (create in M1 task 1)

```markdown
# StarMines 3D — Architecture

## Overview
Vite + TypeScript + Three.js 6DoF arena shooter (Omega Race-inspired).
Neon wireframe aesthetic. Fixed-timestep simulation decoupled from rendering.

## Layering
- `src/sim/` — pure TypeScript, zero Three.js imports. All physics, quaternion
  orientation, AABB wall/core bounce, proximity/flash, lasers, mines, waves.
  Mutable `{x,y,z}` / `{x,y,z,w}` structs with out-param functions; no
  allocations in `stepSim` hot loop (preallocated `SimState.scratch`, pools).
- `src/input/` — DOM/pointer-lock → `InputState` only. No physics.
- `src/render/` — reads `SimState`, updates Three.js meshes/pools. No physics.
- `src/main.ts` — fixed-step accumulator (`dt = 1/60`, frame delta clamped
  to `0.05s`), pointer-lock pause, render sync.

## Arena
Outer box half-extents ±40, solid inner core ±10, ship radius 1.2.
Single-step clamp + reflect on every penetrated axis (restitution 1.0),
`flash = 1` on hit faces, decaying `exp(-6·dt)`. Proximity per face:
smoothstep over 12 u warning range from ship surface. 12 faces total.

## Flight
Local-axis thrust (W/S 30, strafe/up 22 u/s²), no passive drag.
Pitch/yaw 2.2 rad/s, roll 3.0 rad/s, mouse 0.0023 rad/px.
Space brake: `v *= exp(-4·dt)`. Auto-level (T, off by default) damps roll
toward world-up only. Forward = local -Z.

## Rendering
12 emissive face planes + `LineSegments` grids (spacing 4 u); floor/ceiling
tinted differently. `emissiveIntensity` from proximity + flash.
Pooled ship/laser/mine meshes. Chase camera 7 u back / 2.2 u up,
smooth-damped `1 - exp(-8·dt)`. DOM HUD (crosshair, score, wave, hull).

## Milestones
- M1: arena, 6DoF flight, proximity glow, wall bounces, lasers.
- M2: drifting/bobbing mines, laser/ship collisions, wave loop, hull,
  score, game over. Seeded mulberry32 RNG for deterministic tests.

## Testing
Vitest, colocated `src/sim/*.test.ts` only. No WebGL/Three.js tests.
Verify each milestone: `npm run typecheck`, `npm test`, `npm run build`.
```

## 7. Risks / edge cases to watch during implementation

- Quaternion drift: normalize orientation every `integrateShip` step.
- Corner bounces: reflect all penetrated axes; tests must cover two-axis hit.
- Laser tunneling: 1.5 u/step vs mine radius 1.6 — acceptable for M2; revisit only if playtest shows misses.
- Mouse delta accumulation across multiple fixed steps in one frame: accumulate in mapper, consume once per `stepSim` (zeroed at end of step).
- Flash vs proximity double-brightening: render clamps combined intensity; sim keeps them independent.
- Mine spawn rejection loop: cap attempts (e.g. 200) then fall back to a deterministic corridor point; never loop forever.
- `noUncheckedIndexedAccess`: if enabled, guard pool indexing in tests/render sync explicitly.
