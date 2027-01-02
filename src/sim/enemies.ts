import { collideArenaSphere, laserHitsArena } from './arena';
import type { SimConfig } from './config';
import type { SimState } from './game';
import { damageShip, MINE_BOB_AMPLITUDE, MINE_HIT_RADIUS_SCALE, mineCurrentRadius, recordExplosion } from './mines';
import type { Mine } from './mines';
import { quatFromUnitVectors, quatIdentity, quatMultiply, quatRotateVec, quatSlerp } from './quat';
import type { Quat } from './quat';
import { computeLeadTarget, vec3Cross, vec3Dot, vec3Length, vec3LengthSq, vec3Normalize, vec3Scale, vec3Sub } from './vec3';
import type { Vec3 } from './vec3';
import { getWaveSpec, TIER_SCORE_MULTIPLIER } from './waves';
import type { HunterKind, HunterTier } from './waves';

export type { HunterKind, HunterTier } from './waves';
export type EnemyKind = HunterKind;
export type EnemyStateKind = 'orbit' | 'charge' | 'drift' | 'lock' | 'dash';

export interface Enemy {
  active: boolean;
  kind: EnemyKind;
  tier: HunterTier;
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  state: EnemyStateKind;
  timer: number; // remaining charge / lock / dash time
  cooldownTimer: number;
  lockedTarget: Vec3;
  radius: number; // full size: config.skirmisherRadius / config.lancerRadius
  spawnAge: number; // seconds since spawnHunters; Infinity = fully grown (never spawned / manually placed)
  score: number;
  coreDestroyed: boolean; // first laser hit destroyed the inner core; second hit kills
}

export interface EnemyBolt {
  active: boolean;
  position: Vec3;
  velocity: Vec3;
  life: number;
}

export function createEnemies(poolSize: number): Enemy[] {
  const enemies: Enemy[] = [];
  for (let i = 0; i < poolSize; i++) {
    enemies.push({
      active: false,
      kind: 'skirmisher',
      tier: 1,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      state: 'orbit',
      timer: 0,
      cooldownTimer: 0,
      lockedTarget: { x: 0, y: 0, z: 0 },
      radius: 0,
      spawnAge: Number.POSITIVE_INFINITY,
      score: 0,
      coreDestroyed: false,
    });
  }
  return enemies;
}

export function createEnemyBolts(poolSize: number): EnemyBolt[] {
  const bolts: EnemyBolt[] = [];
  for (let i = 0; i < poolSize; i++) {
    bolts.push({
      active: false,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      life: 0,
    });
  }
  return bolts;
}

// Current radius while growing: linear from config.mineGrowStartRadius
// at spawn to enemy.radius (full size) over config.mineGrowDuration,
// then full size. Hunters with spawnAge >= duration (including the
// Infinity sentinel for manually placed hunters) are full size.
export function enemyCurrentRadius(enemy: Enemy, config: SimConfig): number {
  if (config.mineGrowDuration <= 0 || enemy.spawnAge >= config.mineGrowDuration) {
    return enemy.radius;
  }
  const t = Math.min(Math.max(enemy.spawnAge / config.mineGrowDuration, 0), 1);
  return config.mineGrowStartRadius + (enemy.radius - config.mineGrowStartRadius) * t;
}

const FORWARD: Vec3 = { x: 0, y: 0, z: -1 };

// Deterministic fallback points (same corridor set as mines.ts): all
// inside outer-(radius+1), outside core+(radius+2), >=15 u from spawn.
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

function randomUnit(out: Vec3, state: SimState): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    out.x = state.rng.next() * 2 - 1;
    out.y = state.rng.next() * 2 - 1;
    out.z = state.rng.next() * 2 - 1;
    if (vec3Length(out) >= 1e-6) {
      vec3Normalize(out, out);
      return;
    }
  }
  out.x = 0;
  out.y = 1;
  out.z = 0;
}

// Spawn hunters for the current wave. Deactivates every enemy and
// enemy bolt first, then activates skirmishers then lancers in pool
// order. Positions are rejection-sampled (200 attempts) inside the
// outer box shrunk by radius+1, outside the core grown by radius+2,
// >=15 u from the spawn point, >= hunter.radius + mine.radius + 2
// from every active mine (full mine radius), on the opposite side of
// the arena from the spawn point (dot(pos, spawnPosition) < 0) with
// the inner core blocking line-of-sight to the spawn point, so no
// hunter can charge or lock on the player at wave start. Falls back
// to the first deterministic corridor point satisfying the same
// opposite-side / blocked-LOS constraints. Must be called after
// seedWaveRng and spawnWave so mine layout / RNG order is unaffected.
export function spawnHunters(state: SimState, config: SimConfig): void {
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (enemy) enemy.active = false;
  }
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    if (bolt) {
      bolt.active = false;
      bolt.life = 0;
    }
  }

  const spec = getWaveSpec(state.wave, config);
  const total = spec.hunters.length;

  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  const candidate: Vec3 = { x: 0, y: 0, z: 0 };
  for (let slot = 0; slot < total && slot < state.enemies.length; slot++) {
    const hunterSpec = spec.hunters[slot];
    if (!hunterSpec) continue;
    const kind: EnemyKind = hunterSpec.kind;
    const tier = hunterSpec.tier;
    const enemy = state.enemies[slot];
    if (!enemy) continue;
    const radius = kind === 'skirmisher' ? config.skirmisherRadius : config.lancerRadius;
    const outerX = config.arena.outerHalf.x - radius - 1;
    const outerY = config.arena.outerHalf.y - radius - 1;
    const outerZ = config.arena.outerHalf.z - radius - 1;
    const coreX = config.arena.coreHalf.x + radius + 2;
    const coreY = config.arena.coreHalf.y + radius + 2;
    const coreZ = config.arena.coreHalf.z + radius + 2;
    const minDistSq = 15 * 15;

    let placed = false;
    for (let attempt = 0; attempt < 200 && !placed; attempt++) {
      const x = (state.rng.next() * 2 - 1) * outerX;
      const y = (state.rng.next() * 2 - 1) * outerY;
      const z = (state.rng.next() * 2 - 1) * outerZ;
      if (Math.abs(x) <= coreX && Math.abs(y) <= coreY && Math.abs(z) <= coreZ) continue;
      // Far side of the core from the spawn point, with the core
      // blocking direct line-of-sight to it.
      if (x * config.spawnPosition.x + y * config.spawnPosition.y + z * config.spawnPosition.z >= 0) continue;
      candidate.x = x;
      candidate.y = y;
      candidate.z = z;
      if (hasLineOfSight(candidate, config.spawnPosition, config.arena.coreHalf)) continue;
      const dx = x - config.spawnPosition.x;
      const dy = y - config.spawnPosition.y;
      const dz = z - config.spawnPosition.z;
      if (dx * dx + dy * dy + dz * dz < minDistSq) continue;
      let clearOfMines = true;
      for (let mi = 0; mi < state.mines.length; mi++) {
        const mine = state.mines[mi];
        if (!mine || !mine.active) continue;
        const need = radius + mine.radius + 2;
        const mx = x - mine.position.x;
        const my = y - mine.position.y;
        const mz = z - mine.position.z;
        if (mx * mx + my * my + mz * mz < need * need) {
          clearOfMines = false;
          break;
        }
      }
      if (!clearOfMines) continue;
      enemy.position.x = x;
      enemy.position.y = y;
      enemy.position.z = z;
      placed = true;
    }
    if (!placed) {
      // First corridor point on the far side of the core with blocked
      // line-of-sight to spawn; last resort is the plain slot point.
      let fallback: readonly [number, number, number] | undefined;
      for (let i = 0; i < FALLBACK_POINTS.length; i++) {
        const point = FALLBACK_POINTS[(slot + i) % FALLBACK_POINTS.length];
        if (!point) continue;
        if (point[0] * config.spawnPosition.x + point[1] * config.spawnPosition.y + point[2] * config.spawnPosition.z >= 0) continue;
        candidate.x = point[0];
        candidate.y = point[1];
        candidate.z = point[2];
        if (hasLineOfSight(candidate, config.spawnPosition, config.arena.coreHalf)) continue;
        fallback = point;
        break;
      }
      fallback ??= FALLBACK_POINTS[slot % FALLBACK_POINTS.length];
      if (fallback) {
        enemy.position.x = fallback[0];
        enemy.position.y = fallback[1];
        enemy.position.z = fallback[2];
      }
    }

    if (kind === 'skirmisher') {
      // Initial velocity toward the ship spawn at cruise speed.
      dir.x = config.spawnPosition.x - enemy.position.x;
      dir.y = config.spawnPosition.y - enemy.position.y;
      dir.z = config.spawnPosition.z - enemy.position.z;
      if (!vec3Normalize(dir, dir)) {
        dir.x = 0;
        dir.y = 0;
        dir.z = -1;
      }
      vec3Scale(enemy.velocity, dir, config.skirmisherSpeed);
      enemy.state = 'orbit';
    } else {
      randomUnit(dir, state);
      vec3Scale(enemy.velocity, dir, config.lancerDriftSpeed);
      enemy.state = 'drift';
    }
    quatFromUnitVectors(enemy.orientation, FORWARD, dir);
    enemy.kind = kind;
    enemy.tier = tier;
    enemy.radius = radius;
    enemy.spawnAge = 0;
    enemy.score = Math.round((kind === 'skirmisher' ? config.skirmisherScore : config.lancerScore) * TIER_SCORE_MULTIPLIER[tier]);
    enemy.coreDestroyed = tier === 1;
    enemy.timer = 0;
    enemy.cooldownTimer = config.hunterSpawnGrace;
    enemy.lockedTarget.x = 0;
    enemy.lockedTarget.y = 0;
    enemy.lockedTarget.z = 0;
    enemy.active = true;
  }
  // Pend a fresh shield (clearing any still-running one); stepSim arms it
  // when spawnHoldTimer reaches 0.
  state.ship.spawnShieldTimer = 0;
  state.ship.spawnShieldPending = true;
}

// Slab test: does segment a->b intersect the core AABB [-h, h]^3 at
// exact coreHalf? An endpoint inside the box counts as blocked.
export function hasLineOfSight(a: Vec3, b: Vec3, coreHalf: Vec3): boolean {
  if (
    Math.abs(a.x) <= coreHalf.x && Math.abs(a.y) <= coreHalf.y && Math.abs(a.z) <= coreHalf.z
  ) {
    return false;
  }
  if (
    Math.abs(b.x) <= coreHalf.x && Math.abs(b.y) <= coreHalf.y && Math.abs(b.z) <= coreHalf.z
  ) {
    return false;
  }
  let tmin = 0;
  let tmax = 1;
  for (let axis = 0; axis < 3; axis++) {
    const start = axis === 0 ? a.x : axis === 1 ? a.y : a.z;
    const end = axis === 0 ? b.x : axis === 1 ? b.y : b.z;
    const h = axis === 0 ? coreHalf.x : axis === 1 ? coreHalf.y : coreHalf.z;
    const d = end - start;
    if (Math.abs(d) < 1e-12) {
      // Parallel to this slab: outside it means the segment misses.
      if (start < -h || start > h) return true;
      continue;
    }
    let t1 = (-h - start) / d;
    let t2 = (h - start) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    // Empty interval: the segment misses the box, so LOS is clear.
    if (tmin > tmax) return true;
  }
  return false;
}

// Rotate unit vector `current` toward unit vector `desired` by at most
// maxAngle, writing the result into `out` (may alias current).
function turnVectorToward(out: Vec3, current: Vec3, desired: Vec3, maxAngle: number): void {
  const dot = Math.max(-1, Math.min(1, vec3Dot(current, desired)));
  if (dot > 1 - 1e-9) {
    out.x = desired.x;
    out.y = desired.y;
    out.z = desired.z;
    return;
  }
  const angle = Math.acos(dot);
  const step = Math.min(angle, maxAngle);
  if (step <= 0) {
    out.x = current.x;
    out.y = current.y;
    out.z = current.z;
    return;
  }
  let ax = current.y * desired.z - current.z * desired.y;
  let ay = current.z * desired.x - current.x * desired.z;
  let az = current.x * desired.y - current.y * desired.x;
  const axisLen = Math.hypot(ax, ay, az);
  if (axisLen < 1e-9) {
    // Antiparallel: pick an arbitrary axis perpendicular to current.
    let px = 1;
    let py = 0;
    let pz = 0;
    if (Math.abs(current.y) <= Math.abs(current.x) && Math.abs(current.y) <= Math.abs(current.z)) {
      px = 0;
      py = 1;
      pz = 0;
    } else if (Math.abs(current.z) <= Math.abs(current.x) && Math.abs(current.z) <= Math.abs(current.y)) {
      px = 0;
      py = 0;
      pz = 1;
    }
    ax = current.y * pz - current.z * py;
    ay = current.z * px - current.x * pz;
    az = current.x * py - current.y * px;
    const len = Math.hypot(ax, ay, az);
    if (len < 1e-9) {
      ax = 1;
      ay = 0;
      az = 0;
    } else {
      ax /= len;
      ay /= len;
      az /= len;
    }
  } else {
    ax /= axisLen;
    ay /= axisLen;
    az /= axisLen;
  }
  // Rodrigues rotation of `current` about `ax,ay,az` by `step`.
  const cos = Math.cos(step);
  const sin = Math.sin(step);
  const cx = ay * current.z - az * current.y;
  const cy = az * current.x - ax * current.z;
  const cz = ax * current.y - ay * current.x;
  const along = ax * current.x + ay * current.y + az * current.z;
  out.x = current.x * cos + cx * sin + ax * along * (1 - cos);
  out.y = current.y * cos + cy * sin + ay * along * (1 - cos);
  out.z = current.z * cos + cz * sin + az * along * (1 - cos);
}

// Steer `enemy.velocity` toward unit `desiredDir` by at most
// turnRate*dt, setting its magnitude to `speed` (handles zero speed).
function steerVelocity(enemy: Enemy, desiredDir: Vec3, speed: number, turnRate: number, dt: number, scratch: SimState['scratch']): void {
  const speedLen = vec3Length(enemy.velocity);
  if (speedLen < 1e-6) {
    vec3Scale(enemy.velocity, desiredDir, speed);
    return;
  }
  scratch.tmpVec3.x = enemy.velocity.x / speedLen;
  scratch.tmpVec3.y = enemy.velocity.y / speedLen;
  scratch.tmpVec3.z = enemy.velocity.z / speedLen;
  turnVectorToward(scratch.tmpVec4, scratch.tmpVec3, desiredDir, turnRate * dt);
  vec3Scale(enemy.velocity, scratch.tmpVec4, speed);
}

// Turn the enemy's orientation toward unit `desiredDir` by at most
// turnRate*dt (angle-capped slerp from the current forward).
function turnOrientationToward(enemy: Enemy, desiredDir: Vec3, turnRate: number, dt: number, scratch: SimState['scratch']): void {
  quatRotateVec(scratch.tmpVec3, enemy.orientation, FORWARD);
  const dot = Math.max(-1, Math.min(1, vec3Dot(scratch.tmpVec3, desiredDir)));
  const angle = Math.acos(dot);
  if (angle < 1e-9) return;
  const t = Math.min(1, (turnRate * dt) / angle);
  // quatFromUnitVectors yields a *delta* rotation (current forward ->
  // desired), not an absolute orientation. Take the partial delta by
  // slerping identity -> delta, then premultiply it onto the current
  // orientation. tmpQuat2 is written before being read as the slerp
  // source, so the aliasing is safe.
  quatFromUnitVectors(scratch.tmpQuat, scratch.tmpVec3, desiredDir);
  quatIdentity(scratch.tmpQuat2);
  quatSlerp(scratch.tmpQuat2, scratch.tmpQuat2, scratch.tmpQuat, t);
  quatMultiply(enemy.orientation, scratch.tmpQuat2, enemy.orientation);
}

function updateBolts(state: SimState, dt: number, config: SimConfig): void {
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    if (!bolt || !bolt.active) continue;
    bolt.position.x += bolt.velocity.x * dt;
    bolt.position.y += bolt.velocity.y * dt;
    bolt.position.z += bolt.velocity.z * dt;
    bolt.life -= dt;
    if (bolt.life <= 0 || laserHitsArena(bolt.position, config.arena)) {
      bolt.active = false;
      bolt.life = 0;
    }
  }
}

function fireSkirmisherBolt(state: SimState, enemy: Enemy, config: SimConfig): void {
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    if (!bolt || bolt.active) continue;
    quatRotateVec(state.scratch.tmpVec, enemy.orientation, FORWARD);
    const currentRadius = enemyCurrentRadius(enemy, config);
    bolt.position.x = enemy.position.x + state.scratch.tmpVec.x * (currentRadius + 0.5);
    bolt.position.y = enemy.position.y + state.scratch.tmpVec.y * (currentRadius + 0.5);
    bolt.position.z = enemy.position.z + state.scratch.tmpVec.z * (currentRadius + 0.5);
    if (enemy.tier === 3) {
      computeLeadTarget(state.scratch.tmpVec3, state.ship.position, state.ship.velocity, bolt.position, config.enemyBoltSpeed);
      state.scratch.tmpVec2.x = state.scratch.tmpVec3.x - bolt.position.x;
      state.scratch.tmpVec2.y = state.scratch.tmpVec3.y - bolt.position.y;
      state.scratch.tmpVec2.z = state.scratch.tmpVec3.z - bolt.position.z;
    } else {
      state.scratch.tmpVec2.x = state.ship.position.x - bolt.position.x;
      state.scratch.tmpVec2.y = state.ship.position.y - bolt.position.y;
      state.scratch.tmpVec2.z = state.ship.position.z - bolt.position.z;
    }
    if (!vec3Normalize(state.scratch.tmpVec2, state.scratch.tmpVec2)) {
      vec3Scale(state.scratch.tmpVec2, state.scratch.tmpVec, 1);
    }
    vec3Scale(bolt.velocity, state.scratch.tmpVec2, config.enemyBoltSpeed);
    bolt.life = config.enemyBoltLife;
    bolt.active = true;
    state.flags.enemyBoltFired = true;
    state.flags.enemyBoltPosition.x = enemy.position.x;
    state.flags.enemyBoltPosition.y = enemy.position.y;
    state.flags.enemyBoltPosition.z = enemy.position.z;
    return;
  }
}

function updateSkirmisher(state: SimState, enemy: Enemy, dt: number, config: SimConfig): void {
  const scratch = state.scratch;
  if (enemy.cooldownTimer > 0) {
    enemy.cooldownTimer = Math.max(0, enemy.cooldownTimer - dt);
  }
  if (enemy.state === 'charge') {
    enemy.timer -= dt;
    scratch.tmpVec.x = state.ship.position.x - enemy.position.x;
    scratch.tmpVec.y = state.ship.position.y - enemy.position.y;
    scratch.tmpVec.z = state.ship.position.z - enemy.position.z;
    if (vec3Normalize(scratch.tmpVec, scratch.tmpVec)) {
      turnOrientationToward(enemy, scratch.tmpVec, config.skirmisherTurnRate, dt, scratch);
    }
    if (enemy.timer <= 0) {
      fireSkirmisherBolt(state, enemy, config);
      enemy.state = 'orbit';
      enemy.cooldownTimer = config.skirmisherCooldown;
    }
    return;
  }
  // Orbit steering toward the ring point at the mean orbit distance
  // from the ship, in the hunter's current direction from the ship.
  scratch.tmpVec.x = enemy.position.x - state.ship.position.x;
  scratch.tmpVec.y = enemy.position.y - state.ship.position.y;
  scratch.tmpVec.z = enemy.position.z - state.ship.position.z;
  const dist = vec3Length(scratch.tmpVec);
  if (dist < 1e-6) {
    scratch.tmpVec.x = 1;
    scratch.tmpVec.y = 0;
    scratch.tmpVec.z = 0;
  } else {
    scratch.tmpVec.x /= dist;
    scratch.tmpVec.y /= dist;
    scratch.tmpVec.z /= dist;
  }
  const desiredDist = (config.skirmisherMinDistance + config.skirmisherMaxDistance) / 2;
  scratch.tmpVec2.x = state.ship.position.x + scratch.tmpVec.x * desiredDist - enemy.position.x;
  scratch.tmpVec2.y = state.ship.position.y + scratch.tmpVec.y * desiredDist - enemy.position.y;
  scratch.tmpVec2.z = state.ship.position.z + scratch.tmpVec.z * desiredDist - enemy.position.z;
  if (vec3Normalize(scratch.tmpVec2, scratch.tmpVec2)) {
    steerVelocity(enemy, scratch.tmpVec2, config.skirmisherSpeed, config.skirmisherTurnRate, dt, scratch);
  }
  enemy.position.x += enemy.velocity.x * dt;
  enemy.position.y += enemy.velocity.y * dt;
  enemy.position.z += enemy.velocity.z * dt;
  collideArenaSphere(enemy.position, enemy.velocity, enemyCurrentRadius(enemy, config), config.arena, state.faces);
  if (vec3LengthSq(enemy.velocity) >= 1e-12) {
    scratch.tmpVec.x = enemy.velocity.x;
    scratch.tmpVec.y = enemy.velocity.y;
    scratch.tmpVec.z = enemy.velocity.z;
    vec3Normalize(scratch.tmpVec, scratch.tmpVec);
    turnOrientationToward(enemy, scratch.tmpVec, config.skirmisherTurnRate, dt, scratch);
  }
  // Recompute distance after movement: `dist` above is pre-move.
  scratch.tmpVec.x = enemy.position.x - state.ship.position.x;
  scratch.tmpVec.y = enemy.position.y - state.ship.position.y;
  scratch.tmpVec.z = enemy.position.z - state.ship.position.z;
  const postMoveDist = vec3Length(scratch.tmpVec);
  if (
    !state.dying &&
    enemy.cooldownTimer <= 0 &&
    postMoveDist <= config.skirmisherFireRange &&
    hasLineOfSight(enemy.position, state.ship.position, config.arena.coreHalf)
  ) {
    enemy.state = 'charge';
    enemy.timer = config.skirmisherChargeDuration;
    enemy.velocity.x = 0;
    enemy.velocity.y = 0;
    enemy.velocity.z = 0;
  }
}

function updateLancer(state: SimState, enemy: Enemy, dt: number, config: SimConfig): void {
  const scratch = state.scratch;
  if (enemy.state === 'lock') {
    enemy.timer -= dt;
    scratch.tmpVec.x = enemy.lockedTarget.x - enemy.position.x;
    scratch.tmpVec.y = enemy.lockedTarget.y - enemy.position.y;
    scratch.tmpVec.z = enemy.lockedTarget.z - enemy.position.z;
    if (vec3Normalize(scratch.tmpVec, scratch.tmpVec)) {
      turnOrientationToward(enemy, scratch.tmpVec, config.lancerTurnRate, dt, scratch);
    }
    if (enemy.timer <= 0) {
      scratch.tmpVec.x = enemy.lockedTarget.x - enemy.position.x;
      scratch.tmpVec.y = enemy.lockedTarget.y - enemy.position.y;
      scratch.tmpVec.z = enemy.lockedTarget.z - enemy.position.z;
      if (!vec3Normalize(scratch.tmpVec, scratch.tmpVec)) {
        quatRotateVec(scratch.tmpVec, enemy.orientation, FORWARD);
      }
      vec3Scale(enemy.velocity, scratch.tmpVec, config.lancerDashSpeed);
      enemy.state = 'dash';
      enemy.timer = config.lancerDashDuration;
    }
    return;
  }
  if (enemy.state === 'dash') {
    enemy.timer -= dt;
    enemy.position.x += enemy.velocity.x * dt;
    enemy.position.y += enemy.velocity.y * dt;
    enemy.position.z += enemy.velocity.z * dt;
    collideArenaSphere(enemy.position, enemy.velocity, enemyCurrentRadius(enemy, config), config.arena, state.faces);
    if (vec3LengthSq(enemy.velocity) >= 1e-12) {
      scratch.tmpVec.x = enemy.velocity.x;
      scratch.tmpVec.y = enemy.velocity.y;
      scratch.tmpVec.z = enemy.velocity.z;
      vec3Normalize(scratch.tmpVec, scratch.tmpVec);
      turnOrientationToward(enemy, scratch.tmpVec, config.lancerTurnRate, dt, scratch);
    }
    if (enemy.timer <= 0) {
      enemy.state = 'drift';
      enemy.cooldownTimer = config.lancerCooldown;
    }
    return;
  }
  // Drift toward the ship.
  if (enemy.cooldownTimer > 0) {
    enemy.cooldownTimer = Math.max(0, enemy.cooldownTimer - dt);
  }
  scratch.tmpVec.x = state.ship.position.x - enemy.position.x;
  scratch.tmpVec.y = state.ship.position.y - enemy.position.y;
  scratch.tmpVec.z = state.ship.position.z - enemy.position.z;
  if (vec3Normalize(scratch.tmpVec, scratch.tmpVec)) {
    steerVelocity(enemy, scratch.tmpVec, config.lancerDriftSpeed, config.lancerTurnRate, dt, scratch);
  }
  enemy.position.x += enemy.velocity.x * dt;
  enemy.position.y += enemy.velocity.y * dt;
  enemy.position.z += enemy.velocity.z * dt;
  collideArenaSphere(enemy.position, enemy.velocity, enemyCurrentRadius(enemy, config), config.arena, state.faces);
  if (vec3LengthSq(enemy.velocity) >= 1e-12) {
    scratch.tmpVec.x = enemy.velocity.x;
    scratch.tmpVec.y = enemy.velocity.y;
    scratch.tmpVec.z = enemy.velocity.z;
    vec3Normalize(scratch.tmpVec, scratch.tmpVec);
    turnOrientationToward(enemy, scratch.tmpVec, config.lancerTurnRate, dt, scratch);
  }
  if (!state.dying && enemy.cooldownTimer <= 0) {
    enemy.state = 'lock';
    enemy.timer = config.lancerLockDuration;
    if (enemy.tier === 3) {
      computeLeadTarget(enemy.lockedTarget, state.ship.position, state.ship.velocity, enemy.position, config.lancerDashSpeed);
    } else {
      enemy.lockedTarget.x = state.ship.position.x;
      enemy.lockedTarget.y = state.ship.position.y;
      enemy.lockedTarget.z = state.ship.position.z;
    }
    enemy.velocity.x = 0;
    enemy.velocity.y = 0;
    enemy.velocity.z = 0;
  }
}

// Advance hunters and enemy bolts. Bolts move first so a bolt fired
// this tick moves next tick. Early-returns while spawnHoldTimer > 0
// (fanfare hold): timers stay frozen, matching mine growth. Growing
// hunters stay anchored at their spawn position until spawnAge reaches
// mineGrowDuration; behaviour resumes on the crossing tick.
export function updateEnemies(state: SimState, dt: number, config: SimConfig): void {
  if (state.spawnHoldTimer > 0) return;
  updateBolts(state, dt, config);
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (!enemy || !enemy.active) continue;
    if (enemy.spawnAge < config.mineGrowDuration) {
      enemy.spawnAge += dt;
      if (enemy.spawnAge < config.mineGrowDuration) continue;
    }
    if (enemy.kind === 'skirmisher') {
      updateSkirmisher(state, enemy, dt, config);
    } else {
      updateLancer(state, enemy, dt, config);
    }
  }
}

function bobbedMineCenter(mine: Mine, out: Vec3): void {
  const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
  out.x = mine.position.x + mine.bobAxis.x * bob;
  out.y = mine.position.y + mine.bobAxis.y * bob;
  out.z = mine.position.z + mine.bobAxis.z * bob;
}

// Hunter sphere vs mine sphere at the bobbed center: the mine is
// destroyed (explosion, no score, no pickup) and the hunter survives.
export function checkHunterMineCollisions(state: SimState, config: SimConfig): void {
  for (let ei = 0; ei < state.enemies.length; ei++) {
    const enemy = state.enemies[ei];
    if (!enemy || !enemy.active) continue;
    for (let mi = 0; mi < state.mines.length; mi++) {
      const mine = state.mines[mi];
      if (!mine || !mine.active) continue;
      bobbedMineCenter(mine, state.scratch.tmpVec);
      const dx = enemy.position.x - state.scratch.tmpVec.x;
      const dy = enemy.position.y - state.scratch.tmpVec.y;
      const dz = enemy.position.z - state.scratch.tmpVec.z;
      const r = enemyCurrentRadius(enemy, config) + mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        mine.active = false;
        recordExplosion(state, 'mine', state.scratch.tmpVec.x, state.scratch.tmpVec.y, state.scratch.tmpVec.z, mine.velocity);
      }
    }
  }
}

// Enemy bolt vs mine sphere at the bobbed center: both deactivate,
// explosion, no score.
export function checkEnemyBoltMineCollisions(state: SimState, config: SimConfig): void {
  for (let bi = 0; bi < state.enemyBolts.length; bi++) {
    const bolt = state.enemyBolts[bi];
    if (!bolt || !bolt.active) continue;
    for (let mi = 0; mi < state.mines.length; mi++) {
      const mine = state.mines[mi];
      if (!mine || !mine.active) continue;
      bobbedMineCenter(mine, state.scratch.tmpVec);
      const dx = bolt.position.x - state.scratch.tmpVec.x;
      const dy = bolt.position.y - state.scratch.tmpVec.y;
      const dz = bolt.position.z - state.scratch.tmpVec.z;
      const r = config.enemyBoltRadius + mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        bolt.active = false;
        bolt.life = 0;
        mine.active = false;
        recordExplosion(state, 'mine', state.scratch.tmpVec.x, state.scratch.tmpVec.y, state.scratch.tmpVec.z, mine.velocity);
        break; // bolt spent
      }
    }
  }
}

// Player laser (point) vs hunter sphere: two hits to kill. First hit
// consumes the laser, destroys the core (explosion, no score) and the
// hunter stays active; second hit deactivates it, scores, and records
// a 'hunter' explosion at the hunter position with its velocity.
export function checkLaserHunterCollisions(state: SimState, config: SimConfig): void {
  for (let li = 0; li < state.lasers.length; li++) {
    const laser = state.lasers[li];
    if (!laser || !laser.active) continue;
    for (let ei = 0; ei < state.enemies.length; ei++) {
      const enemy = state.enemies[ei];
      if (!enemy || !enemy.active) continue;
      const dx = laser.position.x - enemy.position.x;
      const dy = laser.position.y - enemy.position.y;
      const dz = laser.position.z - enemy.position.z;
      const currentRadius = enemyCurrentRadius(enemy, config);
      if (dx * dx + dy * dy + dz * dz < currentRadius * currentRadius) {
        laser.active = false;
        laser.life = 0;
        if (!enemy.coreDestroyed) {
          enemy.coreDestroyed = true;
          recordExplosion(state, 'hunter', enemy.position.x, enemy.position.y, enemy.position.z, enemy.velocity);
        } else {
          enemy.active = false;
          recordExplosion(state, 'hunter', enemy.position.x, enemy.position.y, enemy.position.z, enemy.velocity);
          state.score += enemy.score;
        }
        break; // laser spent
      }
    }
  }
}

// Player laser (point) vs enemy bolt: both deactivate, no score.
export function checkLaserBoltCollisions(state: SimState, config: SimConfig): void {
  for (let li = 0; li < state.lasers.length; li++) {
    const laser = state.lasers[li];
    if (!laser || !laser.active) continue;
    for (let bi = 0; bi < state.enemyBolts.length; bi++) {
      const bolt = state.enemyBolts[bi];
      if (!bolt || !bolt.active) continue;
      const dx = laser.position.x - bolt.position.x;
      const dy = laser.position.y - bolt.position.y;
      const dz = laser.position.z - bolt.position.z;
      const r = config.enemyBoltRadius;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        laser.active = false;
        laser.life = 0;
        bolt.active = false;
        bolt.life = 0;
        break; // laser spent
      }
    }
  }
}

// Ship sphere vs hunter sphere: first hit per step only. The hunter
// deactivates and the shared damage path runs (god mode still
// deactivates the hunter and records the explosion).
export function checkShipHunterCollisions(state: SimState, config: SimConfig, god = false, shielded = false): void {
  const shipRadius = config.arena.shipRadius;
  for (let ei = 0; ei < state.enemies.length; ei++) {
    const enemy = state.enemies[ei];
    if (!enemy || !enemy.active) continue;
    const dx = state.ship.position.x - enemy.position.x;
    const dy = state.ship.position.y - enemy.position.y;
    const dz = state.ship.position.z - enemy.position.z;
    const r = shipRadius + enemyCurrentRadius(enemy, config);
    if (dx * dx + dy * dy + dz * dz < r * r) {
      enemy.active = false;
      damageShip(state, config, god, shielded);
      break; // only first hit per step
    }
  }
}

// Enemy bolt vs ship sphere: first hit per step only. The bolt
// deactivates and the shared damage path runs.
export function checkEnemyBoltShipCollisions(state: SimState, config: SimConfig, god = false, shielded = false): void {
  const shipRadius = config.arena.shipRadius;
  for (let bi = 0; bi < state.enemyBolts.length; bi++) {
    const bolt = state.enemyBolts[bi];
    if (!bolt || !bolt.active) continue;
    const dx = state.ship.position.x - bolt.position.x;
    const dy = state.ship.position.y - bolt.position.y;
    const dz = state.ship.position.z - bolt.position.z;
    const r = shipRadius + config.enemyBoltRadius;
    if (dx * dx + dy * dy + dz * dz < r * r) {
      bolt.active = false;
      bolt.life = 0;
      damageShip(state, config, god, shielded);
      break; // only first hit per step
    }
  }
}
