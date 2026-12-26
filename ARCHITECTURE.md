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
tinted differently. Outer grids are dim at range and brighten with proximity;
impact flash is grid-only and outer wall planes stay black (only the grid
lines brighten). Core faces keep plane `emissiveIntensity` from proximity + flash.
Pooled ship/laser/mine meshes. Chase camera 7 u back / 3.2 u up,
smooth-damped `1 - exp(-8·dt)`. DOM HUD (crosshair, score, wave, hull).

## Milestones
- M1: arena, 6DoF flight, proximity glow, wall bounces, lasers.
- M2: drifting/bobbing mines, laser/ship collisions, wave loop, hull,
  score, game over. Seeded mulberry32 RNG for deterministic tests.

## Testing
Vitest, colocated `src/sim/*.test.ts` only. No WebGL/Three.js tests.
Verify each milestone: `npm run typecheck`, `npm test`, `npm run build`.
