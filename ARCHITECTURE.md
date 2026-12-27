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

## Mines & waves (M2)
`src/sim/mines.ts`: pooled mines (16) with slow drift (1–3 u/s) and a
sinusoidal bob. `spawnWave` rejection-samples positions inside the outer
box shrunk by radius+1, outside the core grown by radius+2, and ≥15 u
from the ship (200 attempts, then a deterministic corridor fallback).
Mines bounce elastically off arena faces via `collideArenaSphere`.
Laser–mine is point-vs-sphere at the bobbed center
(`position + bobAxis * sin(bobPhase) * MINE_BOB_AMPLITUDE`) with the
visual hit radius `mine.radius * MINE_HIT_RADIUS_SCALE` (1.25×, the
spike-tip reach): +100 score, both deactivate. Ship–mine is
sphere–sphere (ship radius + visual mine radius) at the same bobbed
center: first hit per step only, hull −1, mine deactivated, ship
respawned; hull ≤ 0 sets `gameOver`. When all mines are inactive and
not game over, `stepSim` advances `wave` and spawns the next wave.
`resetSim` respawns the ship and spawns wave 1; `createSimState`
starts at wave 0 with an inactive pool (the first `stepSim` spawns
wave 1). Mine placement uses a seeded mulberry32 RNG
(`src/sim/rng.ts`, `SimState.rng`) for deterministic tests.

## Rendering
12 emissive face planes + `LineSegments` grids (spacing 4 u); floor/ceiling
tinted differently. Outer grids are dim at range and brighten with proximity;
impact flash is grid-only and outer wall planes stay black (only the grid
lines brighten). Core faces keep plane `emissiveIntensity` from proximity + flash.
Pooled ship/laser/mine meshes (mines: spiky wireframe icosahedra, slow
tumble from `state.time`). Chase camera 7 u back / 3.2 u up,
smooth-damped `1 - exp(-8·dt)`. The camera rolls with the ship:
`camera.up` is set to the ship's local up before `lookAt` (Three's
`lookAt` reads `camera.up`, it takes no up parameter), so the camera's
right axis stays parallel to the ship's right axis and the wings remain
horizontal on screen at any roll. DOM HUD (score, wave, hull,
pause/game-over overlays); score/wave/hull text updates only on change.
There is no DOM crosshair. A permanent faint 3D sightline
(`src/render/sightline.ts`) draws the laser line (nose + forward, using
the latest sim pose — lasers spawn from `state.ship`, and the
interpolated render pose lags by up to one tick) from nose to first hit
against the arena and bobbed mines whenever pointer-locked;
when the line hits a mine it brightens in mine red and a wireframe
sphere at the mine's bobbed center (hit radius) highlights the target.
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
Vitest, colocated `src/sim/*.test.ts` only. No WebGL/Three.js tests.
Verify each milestone: `npm run typecheck`, `npm test`, `npm run build`.
