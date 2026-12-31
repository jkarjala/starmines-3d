# Project Rules: Full 3D 6DoF Omega Race style game called StarMines 3D

- Use Three.js + TypeScript
- Decouple 3D simulation from rendering: all 6DoF physics, quaternion orientation, AABB wall/core bounce math, and collisions live in `src/sim/` (pure TypeScript, zero Three.js imports); `src/render/` reads simulation state and updates Three.js meshes/pools.
- Fixed-timestep simulation (`dt = 1 / 60`, frame delta clamped to `0.05s`).
- Zero allocations inside `sim.update()` or `render.sync()` hot loops—preallocate scratch vectors/quaternions and reuse mesh/particle pools.
- Unit-test all simulation logic in `src/sim/` using Vitest (`npm test`). Do not write WebGL/Three.js rendering tests.
- Keep `README.md` updates with usage and build instructions
- Keep `ARCHITECTURE.md` updated whenever systems or entities change.
- Verify every milestone with `npm run typecheck`, `npm test`, and `npm run build`.
- For one-off file/text scripts, prefer `node -e` (already required by the project) over Python.
