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
`flash = 1` on hit faces, decaying `exp(-3·dt)`. Proximity per face:
smoothstep over 12 u warning range from ship surface. 12 faces total.
On a bounce, `collideArenaSphere` also records the clamped impact
position in the face's preallocated `flashPoint` (last hit wins; corner
hits set each face's own point) and resets `flashAge` to 0. Laser hits
on outer faces are recorded separately by `recordLaserImpact` (called
from `updateLasers` with the pre-move position) as `laserFlash = 1`
plus the exact ray-plane `laserFlashPoint` — outer axes only, so core
hits and life expiry flash nothing, and bounce `flash`/`flashPoint`
are untouched. Both flashes decay in `stepSim` via `ageFlashes`
(`flash` at `exp(-3·dt)`, `laserFlash` at `exp(-6·dt)`), which also
increments `flashAge` until the ripple fade envelope
`exp(-rippleFadeRate · age)` drops below 1% (`ln(100) / rippleFadeRate`,
~2.3 s at 2.0/s), well past the front reaching `flashRadius`;
`ageFlashes` runs in the `dying` branch too, so mine bounces ripple
during the death hold instead of freezing. Outer-wall bounces render
as an expanding ripple (see Rendering): `rippleIntensity(d, age,
speed, width, maxRadius, fadeRate)` in `src/sim/arena.ts` is a Gaussian
ring front at `r = age · rippleSpeed` (24 u/s, half-width
`rippleWidth` 2.5 u) scaled by the `exp(-rippleFadeRate · age)`
envelope, plus a fading interior trail, 0 beyond `flashRadius = 8`.
There is no cutoff once the front passes `flashRadius`: the Gaussian
recedes and the envelope dims, so the ripple fades out instead of
vanishing. Core faces keep the scalar `flash` emissive
glow (no ripple). Laser impacts flash the single grid cell containing
`laserFlashPoint` (render only; no radius).

## Flight
Local-axis thrust (W/S 30, strafe/up 22 u/s²), no passive drag.
Pitch/yaw 2.2 rad/s, roll 3.0 rad/s. Steering is a virtual gimbal
cursor (`InputState.aimX`/`aimY` in `[-1, 1]`, unit-circle clamped,
`cursorSensitivity` 0.0025 px⁻¹ in `src/sim/input.ts`): mouse motion
moves the cursor, and the ship turns proportionally to its offset
(`aimX` → yaw, `aimY` → pitch), with a 0.06 deadzone rescaled to
`[0, 1]`. The cursor persists across sim steps (it is a position, not
a per-frame delta) and resets on pointer-lock change.
Space brake: `v *= exp(-4·dt)`. Auto-level (T, off by default) damps roll
toward world-up only. Forward = local -Z.

## Mines & waves (M2)
`src/sim/mines.ts`: pooled mines (16) with slow drift (1–3 u/s) and a
sinusoidal bob. `spawnWave` rejection-samples positions inside the outer
box shrunk by radius+1, outside the core grown by radius+2, and ≥15 u
from the ship (200 attempts, then a deterministic corridor fallback).
Spawned mines grow in place from `mineGrowStartRadius` (0.1) to full
size (`mineRadius` 1.6) linearly over `mineGrowDuration` (1 s):
`spawnAge` advances in `updateMines`, which freezes drift/bob/bounce
until full size, and `mineCurrentRadius` drives collisions, aiming,
and the render scale (geometry built at full size, group scaled by
current/full).
Mines bounce elastically off arena faces via `collideArenaSphere`.
Laser–mine is point-vs-sphere at the bobbed center
(`position + bobAxis * sin(bobPhase) * MINE_BOB_AMPLITUDE`) with the
visual hit radius `mineCurrentRadius * MINE_HIT_RADIUS_SCALE` (1.25×, the
spike-tip reach; the current, growing radius while spawning): +100
score, both deactivate. Ship–mine is sphere–sphere (ship radius +
visual mine radius) at the same bobbed center: first hit per step
only, hull −1, mine deactivated, ship respawned; hull ≤ 0 sets
`gameOver`. When all mines are inactive and
not game over, `stepSim` advances `wave` and spawns the next wave.
`resetSim` respawns the ship and spawns wave 1; `createSimState`
starts at wave 0 with an inactive pool (the first `stepSim` spawns
wave 1). Mine placement uses a seeded mulberry32 RNG
(`src/sim/rng.ts`, `SimState.rng`) for deterministic tests.

## Rendering
12 emissive face planes; outer faces have `LineSegments` grids (spacing 4 u,
each line split into segments between adjacent grid points), core faces
have no grid. All outer grids and borders are cyan (`0x00ffff`). Outer wall planes stay
black. Outer grid brightness is per-vertex (`vertexColors`, material color
white, opacity 1, `depthWrite: false` so coincident edge lines at face
corners do not shimmer). Each segment gets `outerGridBaseIntensity + proximity ·
outerGridProximityIntensity` (0.01 + 0.04·proximity, dimmed so the
ripple stands out) plus a bounce ripple
`rippleIntensity(d, flashAge, rippleSpeed, rippleWidth, flashRadius,
rippleFadeRate)·0.7`
(d from `flashPoint` in face-local coordinates; a Gaussian ring front
expanding at 24 u/s with a fading interior trail and an age fade
envelope, reaching the 8 u rim in ~0.33 s and fading out after) —
plus, for the
single grid cell containing `laserFlashPoint`, `laserFlash·0.7` on that
cell's four edges only (segment-level test, so neighbours sharing a
corner vertex stay dark). No flash discs are used. Core faces are
opaque (black base, depth-writing, emissive proximity/flash glow unchanged)
so they occlude anything behind them; their border is offset +0.05 along
the outward normal to avoid z-fighting with the depth-writing plane. The 3D HUD (`src/render/coreHud.ts` +
THREE-free `src/render/vectorFont.ts`) draws `SCORE`/`WAVE` as
hand-authored stroke glyphs (`LineSegments`) on all 6 core faces, and
the hull line as one miniature ship icon (`buildShipSegments`) per hull
point — icons disappear one by one as hull drops. One shared geometry
per line is reused by every face and rebuilt only when that line's
value changes; text/icons are offset +0.1 along the face normal. The DOM
HUD is pause/game-over overlays, the controls hint, and the gimbal
cursor reticle/nose dot (see Aiming below).
Pooled ship/laser/mine meshes (mines: spiky wireframe icosahedra, slow
tumble from `state.time`). Chase camera 7 u back / 3.2 u up,
smooth-damped `1 - exp(-8·dt)`, with a velocity lead of `v/8` on the
desired position (cancelling the first-order follower's steady-state
lag, so a wall bounce that flips velocity does not swing the camera
past/below the ship) and a hard clamp of the camera position into the
outer box / out of the core (shrunk/grown by the ship radius), since
the offset can point outward when the ship is against a wall. The camera rolls with the ship:
`camera.up` is set to the ship's local up before `lookAt` (Three's
`lookAt` reads `camera.up`, it takes no up parameter), so the camera's
right axis stays parallel to the ship's right axis and the wings remain
horizontal on screen at any roll. DOM HUD is pause/game-over
overlays, the controls hint, and the gimbal reticle/nose dot; score/wave are shown as 3D text and
hull as ship icons on the inner core walls (see above).
Aiming converges in 3D (`updateAim` in `src/main.ts`): the virtual
cursor is converted to NDC via `reticleToNdc` (`src/render/hud.ts`,
the same 35%-of-min-dimension travel the DOM reticle uses — not
full NDC) and unprojected from the chase camera (after
`camera.updateMatrixWorld()`, since `chaseCamera.update` does not
refresh `matrixWorldInverse`) into a ray, intersected
against active mines and the arena walls (clamped to 108 u, the max
laser range), and `InputState.aimDir` is set from the ship nose toward
that hit point, clamped to a 35° cone of ship forward. Lasers fire
along `aimDir` (`src/sim/lasers.ts`), so the HUD reticle, the 3D
sightline, and fired bolts all converge on the same spot. The DOM HUD
(`src/render/hud.ts`) shows a fixed center-screen nose dot plus a neon
circular reticle at the cursor offset (up to 35% of the smaller
viewport dimension), turning red on a mine hit. The 3D sightline
(`src/render/sightline.ts`) draws the laser line from the nose
(interpolated render pose — the same pose as the ship mesh and
camera, so it stays attached to the rendered nose between sim ticks)
to `aimTargetPoint` when pointer-locked; it is hidden by default and
toggled for debugging with key L (`InputState.showSightline`, not
listed in on-screen controls). When the line hits a
mine it brightens in mine red and a wireframe sphere at the mine's
bobbed center (hit radius) highlights the target. Laser bolts are likewise interpolated between the previous
and current sim tick (`src/render/lasers.ts`, previous positions
snapshotted in `main.ts` before each step): holding them at the latest
tick would freeze them for several render frames at high refresh
rates (4 frames at 240 Hz) and then jump them by a full tick of
travel, strobing into apparent parallel copies while strafing.
Collisions record one-shot explosion events (`state.explosions`, pool of
8) consumed by `src/render/particles.ts`: a pooled additive burst of
camera-facing spinning triangles (28 particles for a mine, 90 for a ship
hit at the pre-respawn position), cooling from white through yellow and
orange to red as they shrink with life, damped by drag. Each event
carries the exploding object's velocity at the hit (mine drift, or ship
velocity before it is zeroed), which is added to every particle's
initial burst velocity. A ship hit enters a
death sequence (`state.dying`, `deathDelay` = 1.5 s, matching the ship
burst's max life): the ship is held at the impact point with velocity
zeroed and hidden, the chase camera stays focused on the explosion,
and `stepSim` respawns only when the timer expires (hull 0 then sets
`gameOver`).
`Enter` in `main.ts` calls `resetSim` when `gameOver`; clicking re-locks
the pointer.

## Milestones
- M1: arena, 6DoF flight, proximity glow, wall bounces, lasers.
- M2: drifting/bobbing mines, laser/ship collisions, wave loop, hull,
  score, game over. Seeded mulberry32 RNG for deterministic tests.

## Testing
Vitest, colocated `src/sim/*.test.ts` plus pure-logic `src/render/*.test.ts`
(no WebGL/Three.js imports). No WebGL/Three.js tests.
Verify each milestone: `npm run typecheck`, `npm test`, `npm run build`.
