# Enraged-kind boss: reverse orbit + rotate orbit plane 30° on hit

## Goal

When a player hit starts a shrink cycle on an **enraged-kind** boss
(`enraged` / `enragedTwinSalvo` behaviors — regardless of whether the
runtime `boss.enraged` flag has been set yet), the boss:

1. reverses its orbiting direction (sign flip of `orbitSpeed`, magnitude preserved), and
2. rotates its orbit plane by 30° around the current radial direction.

Non-enraged behaviors are unchanged except the existing twin reversal.

## Decisions (resolved)

- **Rotation axis:** current radial direction — the normalized
  `boss.position` vector. Rotating the `(orbitU, orbitV, orbitAxis)`
  basis around that vector fixes the radial axis, so `c*orbitU + s*orbitV`
  (and therefore `boss.position` at the same `angle`) is preserved
  exactly; the plane tilts 30° from the radial line. `angle` is unchanged.
- **Sign:** fixed `+30°` (right-hand rule around the radial axis) on every
  qualifying hit; rotations are cumulative (30°, 60°, …).
- **Trigger:** shrink-starting hits only — the same branch as the existing
  twin reversal in `checkLaserBossCollisions` (`scalePhase === 'idle'`
  with orbiting mines remaining). Hits while growing, mid shrink/expand,
  or the killing hit (no mines left) do nothing.
- **Gate:** behavior-based via `isEnragedBehavior(boss.behavior)`, NOT the
  runtime `boss.enraged` flag. `enragedTwinSalvo` flips `orbitSpeed`
  exactly once and rotates once (unified flip condition).
- **Config:** new `bossEnragedHitPlaneRotation` in radians,
  `(30 * Math.PI) / 180`, following the `bossTwinSalvoSpreadMin/Max`
  precedent. No hardcoded degrees.
- **No state additions:** no `Boss` interface change, no spawn/deactivate
  changes, no render changes (rendering follows `boss.position` /
  `bossCurrentScale` analytically), no RNG consumption (debug=N
  determinism preserved).

## Batch 1 — `src/sim/` implementation (dependent on nothing; do first)

Files: `src/sim/config.ts`, `src/sim/boss.ts` (2 files, sequential within batch).

1. `src/sim/config.ts` — interface at lines 95–98, defaults at lines 184–187:
   add `bossEnragedHitPlaneRotation: number;` and
   `bossEnragedHitPlaneRotation: (30 * Math.PI) / 180,`.
2. `src/sim/boss.ts` — add helper `rotateOrbitBasisAroundRadial(state, config)`
   near `rotateLedDirectionToward` (lines ~250–298) or just before
   `checkLaserBossCollisions`:
   - Axis = `vec3Normalize(scratch.tmpVec, boss.position)`; if it fails
     (zero position), return without changes.
   - `cos`/`sin` from `config.bossEnragedHitPlaneRotation`.
   - For each of `orbitU`, `orbitV`, `orbitAxis` (in that order), copy the
     vector into `scratch.tmpVec2`, compute `vec3Cross(scratch.tmpVec3,
     axis, tmpVec2)` and `dot = vec3Dot(axis, tmpVec2)`, then write back
     Rodrigues: `v*cos + (k×v)*sin + k*dot*(1-cos)`.
   - Zero allocations: only `state.scratch.tmpVec/tmpVec2/tmpVec3`.
3. `src/sim/boss.ts` — in `checkLaserBossCollisions`, lines 719–722, replace
   the twin-only flip with:
   ```ts
   if (isTwinBehavior(boss.behavior) || isEnragedBehavior(boss.behavior)) {
     boss.orbitSpeed = -boss.orbitSpeed;
   }
   if (isEnragedBehavior(boss.behavior)) {
     rotateOrbitBasisAroundRadial(state, config);
   }
   ```
   Keep the flip inside the existing `hasOrbitingMine(boss)` shrink-start
   branch; do not touch the growing / mid-phase / kill branches.

## Batch 2 — `src/sim/boss.test.ts` (dependent on Batch 1)

Extend the existing flip test at lines 604–618 with a new describe block
(e.g. `enraged-kind hit reverses orbit and rotates plane`), reusing
`grownBoss`, `placeLaser`, `checkLaserBossCollisions`, `orbitingMines`:

1. **Wave 12, `enraged` runtime flag still false:** hit flips `orbitSpeed`
   sign with magnitude preserved; `boss.position` unchanged immediately
   after the hit; basis still orthonormal (lengths ≈ 1,
   `dot(orbitU, orbitV)`, `dot(orbitU, orbitAxis)`,
   `dot(orbitV, orbitAxis)` ≈ 0); angle between old and new `orbitAxis`
   is 30° (`dot ≈ cos(π/6)`); after `updateBoss(state, dt, config)`,
   `|position| ≈ bossCoreOrbitRadius` and
   `dot(position, orbitAxis) ≈ 0`.
2. **Wave 16 `enragedTwinSalvo`:** one hit flips `orbitSpeed` exactly once
   (not twice) and rotates the plane 30°.
3. **Wave 8 `twinSalvo`:** flips, `orbitAxis`/`orbitU`/`orbitV` unchanged.
   **Wave 4 `standard`:** speed and basis unchanged.
4. **Cumulative:** wave 12 — drive shrink (`updateBoss(bossShrinkDuration)`)
   then expand (`updateBoss(bossExpandDuration)`) back to `idle`, hit
   again; total plane rotation from the original axis is 60°
   (`dot ≈ cos(π/3) = 0.5`) and speed flipped back to its original sign.
5. **Non-triggers:** second laser while `scalePhase === 'shrinking'`
   (axis unchanged); hit while growing (axis unchanged).

## Batch 3 — docs (dependent on Batch 1 semantics; independent of Batch 2)

File: `ARCHITECTURE.md`, Boss section around lines 314–319 (twin flip /
enrage paragraph). Add: enraged-kind bosses reverse `orbitSpeed` and
rotate the orbit plane 30° around the radial direction on
shrink-starting hits (behavior-gated, cumulative, position-preserving);
twin-only bosses still reverse without rotating.

## Validation

```powershell
npm.cmd run typecheck
npm.cmd test -- src/sim/boss.test.ts   # then full: npm.cmd test
npm.cmd run build
```

(`npm.cmd` on this Windows box if `npm.ps1` is blocked by execution policy.)

## Risks / invariants to preserve

- Position continuity: after rotation, the next `updateBoss` recomputes
  position from the unchanged `angle` with the rotated basis — must equal
  the pre-hit position before the flipped-speed advance. Test 1 asserts this.
- Mine orbits use their own `u`/`v` bases and are unaffected.
- Enrage multiplier (1.6×) must not be reset or re-applied by the flip;
  flipping sign only preserves magnitude.
- Out of scope: rotation on the enrage trigger itself (only hits),
  render/visual changes, alternating rotation sign, rotation for
  `twinSalvo`/`standard`.
