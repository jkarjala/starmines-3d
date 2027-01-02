import { collideArenaSphere } from './arena';
import type { SimConfig } from './config';
import type { SimState } from './game';
import { spawnPickup } from './pickups';
import { createRng } from './rng';
import { getWaveSpec } from './waves';
import type { Rng } from './rng';
import { vec3Length, vec3Normalize } from './vec3';
import type { Vec3 } from './vec3';

// Bob offset amplitude (world units) applied along bobAxis. Shared by
// render (visual position) and collision (effective center) so the
// hitbox tracks what is drawn.
export const MINE_BOB_AMPLITUDE = 0.6;

// Collision radius as a multiple of mine.radius. The rendered spike
// tips reach 1.25 * radius from the center (cone base offset 0.55r +
// half cone height 0.35r + half cone height 0.35r), so collisions use
// the visual silhouette instead of the bare hull radius.
export const MINE_HIT_RADIUS_SCALE = 1.25;

export interface Mine {
  active: boolean;
  position: Vec3;
  velocity: Vec3; // slow drift, bounced off arena faces
  bobPhase: number; // radians, advances with time
  bobAxis: Vec3; // unit axis for sinusoidal offset (render/sim shared)
  radius: number; // full size: config.mineRadius (goldCarrierRadius for Gold Carriers)
  spawnAge: number; // seconds since spawnWave; Infinity = fully grown (never spawned / manually placed)
  isGoldCarrier: boolean;
}

export function createMines(poolSize: number): Mine[] {
  const mines: Mine[] = [];
  for (let i = 0; i < poolSize; i++) {
    mines.push({
      active: false,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      bobPhase: 0,
      bobAxis: { x: 0, y: 1, z: 0 },
      radius: 0,
      spawnAge: Number.POSITIVE_INFINITY,
      isGoldCarrier: false,
    });
  }
  return mines;
}

// Current radius while growing: linear from config.mineGrowStartRadius
// at spawn to mine.radius (full size) over config.mineGrowDuration,
// then full size. Mines with spawnAge >= duration (including the
// Infinity sentinel for manually placed mines) are full size.
export function mineCurrentRadius(mine: Mine, config: SimConfig): number {
  if (config.mineGrowDuration <= 0 || mine.spawnAge >= config.mineGrowDuration) {
    return mine.radius;
  }
  const t = Math.min(Math.max(mine.spawnAge / config.mineGrowDuration, 0), 1);
  return config.mineGrowStartRadius + (mine.radius - config.mineGrowStartRadius) * t;
}

// Random unit vector from rng, written into out. Retries on a
// near-zero sample; falls back to +Y if the rng keeps returning
// degenerate values (never loops forever).
function randomUnit(out: Vec3, rng: Rng): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    out.x = rng.next() * 2 - 1;
    out.y = rng.next() * 2 - 1;
    out.z = rng.next() * 2 - 1;
    if (vec3Length(out) >= 1e-6) {
      vec3Normalize(out, out);
      return;
    }
  }
  out.x = 0;
  out.y = 1;
  out.z = 0;
}

// Deterministic corridor points used only if rejection sampling
// exhausts its attempts. All are inside outer-(radius+1), outside
// core+(radius+2), and >=15 u from the default spawn (0, 0, 28).
const FALLBACK_POINTS: readonly (readonly [number, number, number])[] = [
  [20, 0, 0],
  [-20, 0, 0],
  [0, 20, 0],
  [0, -20, 0],
  [0, 0, -20],
  [20, 20, 0],
  [-20, -20, 0],
  [20, 0, -20],
  [-20, 0, 20],
  [0, 20, -20],
  [0, -20, 20],
  [20, -20, -20],
  [-20, 20, 20],
  [20, 20, -20],
  [-20, -20, 20],
  [0, 0, 20],
];

// Reseed state.rng from a per-wave seed derived from config.initialSeed
// and state.wave, so wave N's layout is a pure function of N regardless
// of prior RNG consumption (kills, pickup rolls, resets). Callers must
// set state.wave before calling. createRng applies >>> 0, so the
// Math.imul overflow wraps safely. Not called inside spawnWave: tests
// inject state.rng and call spawnWave directly.
export function seedWaveRng(state: SimState, config: SimConfig): void {
  state.rng = createRng(config.initialSeed + Math.imul(state.wave, 0x9e3779b9));
}

// Wave N: count and gold-carrier range from getWaveSpec(state.wave,
// config) (0 on boss-only waves, so the placement loop and gold block
// are skipped). Deactivates every mine first, then activates the first
// `count` pool slots. Positions are rejection-sampled: inside the
// outer box shrunk by radius+1, outside the core grown by radius+2,
// and >=15 u from the spawn point. Drift speed 1-3 u/s, random unit
// bobAxis, random bobPhase. Uses state.rng. Spawned mines start at
// spawnAge 0 and grow from mineGrowStartRadius to full size over
// mineGrowDuration, staying at their spawn position until grown.
export function spawnWave(state: SimState, config: SimConfig): void {
  const spec = getWaveSpec(state.wave, config);
  const count = spec.mineCount;
  const radius = config.mineRadius;
  const outerX = config.arena.outerHalf.x - radius - 1;
  const outerY = config.arena.outerHalf.y - radius - 1;
  const outerZ = config.arena.outerHalf.z - radius - 1;
  const coreX = config.arena.coreHalf.x + radius + 2;
  const coreY = config.arena.coreHalf.y + radius + 2;
  const coreZ = config.arena.coreHalf.z + radius + 2;
  const minDistSq = 15 * 15;

  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (mine) mine.active = false;
  }

  const dir: Vec3 = { x: 0, y: 0, z: 0 };

  for (let slot = 0; slot < count && slot < state.mines.length; slot++) {
    const mine = state.mines[slot];
    if (!mine) continue;

    let placed = false;
    for (let attempt = 0; attempt < 200 && !placed; attempt++) {
      const x = (state.rng.next() * 2 - 1) * outerX;
      const y = (state.rng.next() * 2 - 1) * outerY;
      const z = (state.rng.next() * 2 - 1) * outerZ;
      // Outside the core grown by radius+2: at least one axis outside.
      if (Math.abs(x) <= coreX && Math.abs(y) <= coreY && Math.abs(z) <= coreZ) continue;
      const dx = x - config.spawnPosition.x;
      const dy = y - config.spawnPosition.y;
      const dz = z - config.spawnPosition.z;
      if (dx * dx + dy * dy + dz * dz < minDistSq) continue;
      mine.position.x = x;
      mine.position.y = y;
      mine.position.z = z;
      placed = true;
    }
    if (!placed) {
      const fallback = FALLBACK_POINTS[slot % FALLBACK_POINTS.length];
      if (fallback) {
        mine.position.x = fallback[0];
        mine.position.y = fallback[1];
        mine.position.z = fallback[2];
      }
    }

    randomUnit(dir, state.rng);
    const speed = 1 + state.rng.next() * 2; // 1-3 u/s
    mine.velocity.x = dir.x * speed;
    mine.velocity.y = dir.y * speed;
    mine.velocity.z = dir.z * speed;

    randomUnit(mine.bobAxis, state.rng);
    mine.bobPhase = state.rng.next() * Math.PI * 2;
    mine.radius = config.mineRadius;
    mine.spawnAge = 0;
    mine.active = true;
    mine.isGoldCarrier = false;
  }

  if (count > 0 && spec.goldCarrierMax > 0) {
    const activated = Math.min(count, state.mines.length);
    const goldCount = Math.min(
      spec.goldCarrierMin === spec.goldCarrierMax
        ? spec.goldCarrierMin
        : spec.goldCarrierMin + Math.floor(state.rng.next() * (spec.goldCarrierMax - spec.goldCarrierMin + 1)),
      activated,
    );
    const chosen: number[] = [];
    for (let g = 0; g < goldCount; g++) {
      let slot = -1;
      for (let attempt = 0; attempt < 20 && slot < 0; attempt++) {
        const candidate = Math.floor(state.rng.next() * activated);
        if (!chosen.includes(candidate)) slot = candidate;
      }
      if (slot < 0) {
        for (let candidate = 0; candidate < activated; candidate++) {
          if (!chosen.includes(candidate)) {
            slot = candidate;
            break;
          }
        }
      }
      if (slot < 0) break;
      chosen.push(slot);
      const mine = state.mines[slot];
      if (mine) {
        mine.isGoldCarrier = true;
        mine.radius = config.goldCarrierRadius;
      }
    }
  }
}

// Advance spawnAge, then (once fully grown) bobPhase, integrate drift,
// and bounce elastically off arena faces (flash on hit, via
// collideArenaSphere). While growing, the mine stays at its spawn
// position: no drift, bob, or bounce. Drift and bounce use the base
// position; collisions use the bobbed center
// (position + bobAxis * sin(phase) * MINE_BOB_AMPLITUDE) so the
// hitbox matches the rendered mine.
export function updateMines(state: SimState, dt: number, config: SimConfig): void {
  // Fanfare hold: tick once per stepSim (both normal and dying branches
  // call updateMines once). The timer is decremented first and clamped
  // at 0, so the step on which it reaches 0 resumes growth that same
  // tick; while it remains > 0, growing mines stay frozen at spawnAge.
  let held = false;
  if (state.spawnHoldTimer > 0) {
    state.spawnHoldTimer = Math.max(0, state.spawnHoldTimer - dt);
    held = state.spawnHoldTimer > 0;
  }
  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (!mine || !mine.active) continue;
    if (mine.spawnAge < config.mineGrowDuration) {
      if (held) continue;
      mine.spawnAge += dt;
      if (mine.spawnAge < config.mineGrowDuration) continue;
    }
    mine.bobPhase += dt * 1.5;
    mine.position.x += mine.velocity.x * dt;
    mine.position.y += mine.velocity.y * dt;
    mine.position.z += mine.velocity.z * dt;
    collideArenaSphere(mine.position, mine.velocity, mineCurrentRadius(mine, config), config.arena, state.faces);
  }
}

// Record a one-shot explosion cue for the render layer. First inactive
// slot wins; overwrites slot 0 when the pool is full. `velocity` must be
// captured before the source is deactivated / its velocity zeroed.
export function recordExplosion(state: SimState, kind: 'mine' | 'ship' | 'hunter' | 'boss', x: number, y: number, z: number, velocity: Vec3): void {
  let slot = state.explosions[0];
  for (let i = 0; i < state.explosions.length; i++) {
    const candidate = state.explosions[i];
    if (candidate && !candidate.active) {
      slot = candidate;
      break;
    }
  }
  if (!slot) return;
  slot.active = true;
  slot.id = ++state.nextExplosionId;
  slot.kind = kind;
  slot.position.x = x;
  slot.position.y = y;
  slot.position.z = z;
  slot.velocity.x = velocity.x;
  slot.velocity.y = velocity.y;
  slot.velocity.z = velocity.z;
}

// Laser (point) vs mine sphere at the bobbed center: distSq <
// (current radius * MINE_HIT_RADIUS_SCALE)^2 deactivates both, scores,
// and counts the kill. Growing mines use their current (smaller)
// radius. Mine-mine collisions ignored.
export function checkLaserMineCollisions(state: SimState, config: SimConfig): void {
  for (let li = 0; li < state.lasers.length; li++) {
    const laser = state.lasers[li];
    if (!laser || !laser.active) continue;
    for (let mi = 0; mi < state.mines.length; mi++) {
      const mine = state.mines[mi];
      if (!mine || !mine.active) continue;
      const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
      const dx = laser.position.x - (mine.position.x + mine.bobAxis.x * bob);
      const dy = laser.position.y - (mine.position.y + mine.bobAxis.y * bob);
      const dz = laser.position.z - (mine.position.z + mine.bobAxis.z * bob);
      const r = mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        laser.active = false;
        laser.life = 0;
        mine.active = false;
        const centerX = mine.position.x + mine.bobAxis.x * bob;
        const centerY = mine.position.y + mine.bobAxis.y * bob;
        const centerZ = mine.position.z + mine.bobAxis.z * bob;
        recordExplosion(state, 'mine', centerX, centerY, centerZ, mine.velocity);
        if (mine.isGoldCarrier) {
          state.score += config.goldCarrierScore;
          state.scratch.tmpVec.x = centerX;
          state.scratch.tmpVec.y = centerY;
          state.scratch.tmpVec.z = centerZ;
          spawnPickup(
            state,
            state.scratch.tmpVec,
            mine.velocity,
            state.wave >= config.pickupRepairMinWave && state.rng.next() < config.pickupRepairChance ? 'repair' : 'overcharge',
          );
        } else {
          state.score += config.scorePerMine;
        }
        state.flags.minesDestroyed++;
        break; // laser spent; move to next laser
      }
    }
  }
}

// Shared ship-damage path for mines, hunters, and enemy bolts:
// records the 'ship' explosion (capturing velocity before it is
// zeroed), then — unless god mode — decrements hull, zeroes velocity,
// and enters the death sequence. God mode still records the explosion
// but leaves hull, velocity, and the death sequence untouched.
export function damageShip(state: SimState, config: SimConfig, god = false, shielded = false): void {
  if (shielded) {
    state.ship.shieldFlashTimer = config.spawnShieldFlashDuration;
    return;
  }
  recordExplosion(state, 'ship', state.ship.position.x, state.ship.position.y, state.ship.position.z, state.ship.velocity);
  if (!god) {
    state.hull -= 1;
    state.ship.velocity.x = 0;
    state.ship.velocity.y = 0;
    state.ship.velocity.z = 0;
    state.dying = true;
    state.deathTimer = config.deathDelay;
  }
}

// Ship sphere vs mine sphere at the bobbed center: first hit per
// step only. Decrements hull, deactivates the mine, and enters the
// death sequence: the ship stays at the impact point (velocity
// zeroed) until deathTimer expires in stepSim, then respawns.
// hull <= 0 -> gameOver once the death sequence completes.
// God mode (debug): the mine is destroyed and the explosion recorded,
// but hull, velocity, and the death sequence are untouched.
export function checkShipMineCollisions(state: SimState, config: SimConfig, god = false, shielded = false): void {
  const shipRadius = config.arena.shipRadius;
  for (let mi = 0; mi < state.mines.length; mi++) {
    const mine = state.mines[mi];
    if (!mine || !mine.active) continue;
    const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
    const dx = state.ship.position.x - (mine.position.x + mine.bobAxis.x * bob);
    const dy = state.ship.position.y - (mine.position.y + mine.bobAxis.y * bob);
    const dz = state.ship.position.z - (mine.position.z + mine.bobAxis.z * bob);
    const r = shipRadius + mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE;
    if (dx * dx + dy * dy + dz * dz < r * r) {
      mine.active = false;
      damageShip(state, config, god, shielded);
      state.flags.shipHitMine = true;
      break; // only first hit per step
    }
  }
}
