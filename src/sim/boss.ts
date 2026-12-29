import { laserHitsArena } from './arena';
import { DEFAULT_CONFIG } from './config';
import type { SimConfig } from './config';
import type { SimState } from './game';
import { damageShip, MINE_HIT_RADIUS_SCALE, recordExplosion } from './mines';
import type { Rng } from './rng';
import { vec3Cross, vec3Length, vec3Normalize, vec3Scale } from './vec3';
import type { Vec3 } from './vec3';

export type BossMineState = 'orbit' | 'launched' | 'inactive';
export type BossScalePhase = 'idle' | 'shrinking' | 'expanding';

export interface BossMine {
  state: BossMineState;
  position: Vec3;
  velocity: Vec3;
  life: number;
  orbitIndex: number;
  u: Vec3; // unit basis vector perpendicular to the orbit normal
  v: Vec3; // unit basis vector perpendicular to both the normal and u
  speed: number; // rad/s around the orbit normal
  phase: number; // radians at boss age 0
}

export interface Boss {
  active: boolean;
  position: Vec3;
  velocity: Vec3;
  spawnAge: number; // seconds since spawnBoss; growth only
  age: number; // seconds since growth completed; drives orbit + mine orbits
  angle: number; // accumulated core-orbit angle (radians)
  orbitAxis: Vec3; // unit normal of the core-orbit plane
  orbitU: Vec3; // unit basis vector in the orbit plane (spawn direction)
  orbitV: Vec3; // unit basis vector in the orbit plane, perpendicular to orbitU
  orbitSpeed: number; // rad/s, signed
  radius: number; // full size: config.bossRadius
  scalePhase: BossScalePhase;
  scaleTimer: number; // seconds remaining in the current shrink/expand phase
  mines: BossMine[];
}

export function createBoss(config: SimConfig = DEFAULT_CONFIG): Boss {
  const mines: BossMine[] = [];
  for (let i = 0; i < config.bossMaxMines; i++) {
    mines.push({
      state: 'inactive',
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      life: 0,
      orbitIndex: 0,
      u: { x: 0, y: 0, z: 0 },
      v: { x: 0, y: 0, z: 0 },
      speed: 0,
      phase: 0,
    });
  }
  return {
    active: false,
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    spawnAge: 0,
    age: 0,
    angle: 0,
    orbitAxis: { x: 0, y: 0, z: 0 },
    orbitU: { x: 0, y: 0, z: 0 },
    orbitV: { x: 0, y: 0, z: 0 },
    orbitSpeed: 0,
    radius: config.bossRadius,
    scalePhase: 'idle',
    scaleTimer: 0,
    mines,
  };
}

// Bosses appear on every fourth wave: 2 mines on wave 4, +1 per
// following boss, capped at config.bossMaxMines.
export function bossMineCountForWave(wave: number, config: SimConfig = DEFAULT_CONFIG): number {
  if (wave % 4 !== 0) return 0;
  return Math.min(2 + wave / 4 - 1, config.bossMaxMines);
}

// Growth interpolation (mineGrowStartRadius -> bossRadius over
// mineGrowDuration) times the shrink/expand phase factor: 1 when
// idle, linear 1 -> 0.5 while shrinking, linear 0.5 -> 1 while
// expanding.
export function bossCurrentScale(boss: Boss, config: SimConfig): number {
  let growthScale = 1;
  if (config.mineGrowDuration > 0 && boss.spawnAge < config.mineGrowDuration) {
    const t = Math.min(Math.max(boss.spawnAge / config.mineGrowDuration, 0), 1);
    const grownRadius = config.mineGrowStartRadius + (config.bossRadius - config.mineGrowStartRadius) * t;
    growthScale = grownRadius / config.bossRadius;
  }
  let phaseFactor = 1;
  if (boss.scalePhase === 'shrinking' && config.bossShrinkDuration > 0) {
    const t = Math.min(Math.max(boss.scaleTimer / config.bossShrinkDuration, 0), 1);
    phaseFactor = 0.5 + 0.5 * t;
  } else if (boss.scalePhase === 'expanding' && config.bossExpandDuration > 0) {
    const t = Math.min(Math.max(boss.scaleTimer / config.bossExpandDuration, 0), 1);
    phaseFactor = 1 - 0.5 * t;
  }
  return growthScale * phaseFactor;
}

export function bossCurrentRadius(boss: Boss, config: SimConfig): number {
  return bossCurrentScale(boss, config) * config.bossRadius;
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

function hasOrbitingMine(boss: Boss): boolean {
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (mine && mine.state === 'orbit') return true;
  }
  return false;
}

function deactivateBoss(boss: Boss): void {
  boss.active = false;
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (mine) {
      mine.state = 'inactive';
      mine.life = 0;
    }
  }
}

// Recompute every orbiting mine's position from boss.age (frozen
// during growth / spawn hold, since age does not advance then).
function recomputeOrbitingMinePositions(boss: Boss, config: SimConfig): void {
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (!mine || mine.state !== 'orbit') continue;
    const a = mine.phase + mine.speed * boss.age;
    const c = Math.cos(a);
    const s = Math.sin(a);
    mine.position.x = boss.position.x + config.bossMineOrbitRadius * (c * mine.u.x + s * mine.v.x);
    mine.position.y = boss.position.y + config.bossMineOrbitRadius * (c * mine.u.y + s * mine.v.y);
    mine.position.z = boss.position.z + config.bossMineOrbitRadius * (c * mine.u.z + s * mine.v.z);
  }
}

// Launch the first remaining orbiting mine (lowest pool index) at
// the ship, leading it by its current velocity.
function launchMine(state: SimState, config: SimConfig): void {
  const boss = state.boss;
  let mine: BossMine | undefined;
  for (let i = 0; i < boss.mines.length; i++) {
    const candidate = boss.mines[i];
    if (candidate && candidate.state === 'orbit') {
      mine = candidate;
      break;
    }
  }
  if (!mine) return;
  mine.state = 'launched';
  mine.life = config.bossMineLife;
  // Lead the ship by its current velocity. Distance is measured from
  // the mine's actual orbiting position, not from the boss centre.
  const scratch = state.scratch;
  scratch.tmpVec2.x = state.ship.position.x - mine.position.x;
  scratch.tmpVec2.y = state.ship.position.y - mine.position.y;
  scratch.tmpVec2.z = state.ship.position.z - mine.position.z;
  const boltSpeed = config.enemyBoltSpeed;
  const time = boltSpeed > 0 ? vec3Length(scratch.tmpVec2) / boltSpeed : 0;
  scratch.tmpVec.x = state.ship.position.x + state.ship.velocity.x * time;
  scratch.tmpVec.y = state.ship.position.y + state.ship.velocity.y * time;
  scratch.tmpVec.z = state.ship.position.z + state.ship.velocity.z * time;
  scratch.tmpVec2.x = scratch.tmpVec.x - mine.position.x;
  scratch.tmpVec2.y = scratch.tmpVec.y - mine.position.y;
  scratch.tmpVec2.z = scratch.tmpVec.z - mine.position.z;
  if (!vec3Normalize(scratch.tmpVec2, scratch.tmpVec2)) {
    if (!vec3Normalize(scratch.tmpVec2, boss.velocity)) {
      scratch.tmpVec2.x = 0;
      scratch.tmpVec2.y = 0;
      scratch.tmpVec2.z = -1;
    }
  }
  vec3Scale(mine.velocity, scratch.tmpVec2, boltSpeed);
}

// Advance the shrink -> expand state machine by dt, consuming dt
// across phase boundaries. The mine launches when the expand
// completes (sphere back at full size), not at shrink end.
function advanceScalePhase(state: SimState, dt: number, config: SimConfig): void {
  const boss = state.boss;
  if (boss.scalePhase === 'idle') return;
  let remaining = dt;
  while (remaining > 0 && boss.scalePhase !== 'idle') {
    if (remaining < boss.scaleTimer) {
      boss.scaleTimer -= remaining;
      remaining = 0;
    } else {
      remaining -= boss.scaleTimer;
      if (boss.scalePhase === 'shrinking') {
        boss.scalePhase = 'expanding';
        boss.scaleTimer = config.bossExpandDuration;
      } else {
        boss.scalePhase = 'idle';
        boss.scaleTimer = 0;
        launchMine(state, config);
      }
    }
  }
}

// Spawn the boss for the current wave. Always resets the boss and
// all mines first; no-op (inactive) on non-boss waves. Spawn
// position is on the dominant axis of the ship position, opposite
// sign, at coreHalf[axis] + 10. The core-orbit plane contains the
// spawn direction; its normal and the orbit sign come from
// state.rng. Must be called after seedWaveRng, spawnWave, and
// spawnHunters so mine/hunter RNG order is untouched.
export function spawnBoss(state: SimState, config: SimConfig): void {
  const boss = state.boss;
  deactivateBoss(boss);
  boss.position.x = 0;
  boss.position.y = 0;
  boss.position.z = 0;
  boss.velocity.x = 0;
  boss.velocity.y = 0;
  boss.velocity.z = 0;
  boss.spawnAge = 0;
  boss.age = 0;
  boss.angle = 0;
  boss.orbitAxis.x = 0;
  boss.orbitAxis.y = 0;
  boss.orbitAxis.z = 0;
  boss.orbitU.x = 0;
  boss.orbitU.y = 0;
  boss.orbitU.z = 0;
  boss.orbitV.x = 0;
  boss.orbitV.y = 0;
  boss.orbitV.z = 0;
  boss.orbitSpeed = 0;
  boss.radius = config.bossRadius;
  boss.scalePhase = 'idle';
  boss.scaleTimer = 0;
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (!mine) continue;
    mine.position.x = 0;
    mine.position.y = 0;
    mine.position.z = 0;
    mine.velocity.x = 0;
    mine.velocity.y = 0;
    mine.velocity.z = 0;
    mine.life = 0;
    mine.orbitIndex = 0;
    mine.u.x = 0;
    mine.u.y = 0;
    mine.u.z = 0;
    mine.v.x = 0;
    mine.v.y = 0;
    mine.v.z = 0;
    mine.speed = 0;
    mine.phase = 0;
  }

  const count = bossMineCountForWave(state.wave, config);
  if (count === 0) return;

  const ship = state.ship.position;
  let axis = 0;
  let best = Math.abs(ship.x);
  if (Math.abs(ship.y) > best) {
    axis = 1;
    best = Math.abs(ship.y);
  }
  if (Math.abs(ship.z) > best) {
    axis = 2;
  }
  const component = axis === 0 ? ship.x : axis === 1 ? ship.y : ship.z;
  const coreHalf = axis === 0 ? config.arena.coreHalf.x : axis === 1 ? config.arena.coreHalf.y : config.arena.coreHalf.z;
  const offset = (component >= 0 ? -1 : 1) * (coreHalf + 10);
  if (axis === 0) boss.position.x = offset;
  else if (axis === 1) boss.position.y = offset;
  else boss.position.z = offset;

  // Spawn direction: unit vector along the spawn position.
  const spawnDir: Vec3 = { x: 0, y: 0, z: 0 };
  vec3Normalize(spawnDir, boss.position);
  // Orbit plane contains the spawn direction: its normal is
  // perpendicular to spawnDir, from a random vector.
  const rand: Vec3 = { x: 0, y: 0, z: 0 };
  let placed = false;
  for (let attempt = 0; attempt < 10 && !placed; attempt++) {
    randomUnit(rand, state.rng);
    vec3Cross(boss.orbitAxis, spawnDir, rand);
    placed = vec3Normalize(boss.orbitAxis, boss.orbitAxis);
  }
  if (!placed) {
    rand.x = Math.abs(spawnDir.x) < 0.9 ? 1 : 0;
    rand.y = Math.abs(spawnDir.x) < 0.9 ? 0 : 1;
    rand.z = 0;
    vec3Cross(boss.orbitAxis, spawnDir, rand);
    vec3Normalize(boss.orbitAxis, boss.orbitAxis);
  }
  boss.orbitU.x = spawnDir.x;
  boss.orbitU.y = spawnDir.y;
  boss.orbitU.z = spawnDir.z;
  vec3Cross(boss.orbitV, boss.orbitAxis, boss.orbitU);
  boss.orbitSpeed = (state.rng.next() < 0.5 ? -1 : 1) * config.bossOrbitSpeed;

  // Mine orbits: hemisphere Fibonacci normals, at most 8 distinct
  // orbits; mines beyond 8 pair onto the first 8 with a pi phase
  // offset. Speed and phase are keyed by orbitIndex.
  const orbitCount = Math.min(count, 8);
  const normal: Vec3 = { x: 0, y: 0, z: 0 };
  const ref: Vec3 = { x: 0, y: 0, z: 0 };
  const tmp: Vec3 = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < count && i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (!mine) continue;
    const orbitIndex = i % orbitCount;
    mine.orbitIndex = orbitIndex;
    const cosPhi = 1 - (orbitIndex + 0.5) / orbitCount;
    const phi = Math.acos(cosPhi);
    const theta = orbitIndex * 2.399963;
    normal.x = Math.sin(phi) * Math.cos(theta);
    normal.y = Math.sin(phi) * Math.sin(theta);
    normal.z = Math.cos(phi);
    ref.x = Math.abs(normal.z) < 0.9 ? 0 : 1;
    ref.y = 0;
    ref.z = Math.abs(normal.z) < 0.9 ? 1 : 0;
    vec3Cross(mine.u, ref, normal);
    vec3Normalize(mine.u, mine.u);
    vec3Cross(mine.v, normal, mine.u);
    mine.speed = (orbitIndex % 2 === 0 ? 1 : -1) * (0.35 + 0.05 * orbitIndex);
    mine.phase = (orbitIndex / orbitCount) * Math.PI * 2 + (i >= orbitCount ? Math.PI : 0);
    mine.state = 'orbit';
    mine.life = 0;
    mine.velocity.x = 0;
    mine.velocity.y = 0;
    mine.velocity.z = 0;
  }
  boss.active = true;
  recomputeOrbitingMinePositions(boss, config);
}

// Advance the boss. Early-returns while inactive or held by the
// fanfare (spawnHoldTimer > 0). During growth only spawnAge
// advances and the boss stays anchored at its spawn position;
// afterwards age/angle advance and position/velocity are computed
// from the orbit circle (never integrated). Launched mines fly
// straight, deactivating on arena hit or bossMineLife expiry.
export function updateBoss(state: SimState, dt: number, config: SimConfig): void {
  const boss = state.boss;
  if (!boss.active || state.spawnHoldTimer > 0) return;
  if (boss.spawnAge < config.mineGrowDuration) {
    boss.spawnAge += dt;
    if (boss.spawnAge < config.mineGrowDuration) return;
  }
  boss.age += dt;
  boss.angle += boss.orbitSpeed * dt;
  const c = Math.cos(boss.angle);
  const s = Math.sin(boss.angle);
  const radius = config.bossCoreOrbitRadius;
  boss.position.x = radius * (c * boss.orbitU.x + s * boss.orbitV.x);
  boss.position.y = radius * (c * boss.orbitU.y + s * boss.orbitV.y);
  boss.position.z = radius * (c * boss.orbitU.z + s * boss.orbitV.z);
  const speed = boss.orbitSpeed * radius;
  boss.velocity.x = speed * (-s * boss.orbitU.x + c * boss.orbitV.x);
  boss.velocity.y = speed * (-s * boss.orbitU.y + c * boss.orbitV.y);
  boss.velocity.z = speed * (-s * boss.orbitU.z + c * boss.orbitV.z);
  advanceScalePhase(state, dt, config);
  recomputeOrbitingMinePositions(boss, config);
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (!mine || mine.state !== 'launched') continue;
    mine.position.x += mine.velocity.x * dt;
    mine.position.y += mine.velocity.y * dt;
    mine.position.z += mine.velocity.z * dt;
    mine.life -= dt;
    if (mine.life <= 0 || laserHitsArena(mine.position, config.arena)) {
      mine.state = 'inactive';
      mine.life = 0;
    }
  }
}

// Laser (point) vs boss sphere at the current radius. The laser is
// always consumed. No effect while growing or mid shrink/expand.
// Idle with orbiting mines remaining starts the shrink; idle with
// no mines left kills the boss (ship-sized 'boss' explosion,
// bossScore).
export function checkLaserBossCollisions(state: SimState, config: SimConfig): void {
  const boss = state.boss;
  if (!boss.active) return;
  for (let li = 0; li < state.lasers.length; li++) {
    const laser = state.lasers[li];
    if (!laser || !laser.active) continue;
    const dx = laser.position.x - boss.position.x;
    const dy = laser.position.y - boss.position.y;
    const dz = laser.position.z - boss.position.z;
    const r = bossCurrentRadius(boss, config);
    if (dx * dx + dy * dy + dz * dz < r * r) {
      laser.active = false;
      laser.life = 0;
      if (boss.spawnAge < config.mineGrowDuration) break;
      if (boss.scalePhase !== 'idle') break;
      if (hasOrbitingMine(boss)) {
        boss.scalePhase = 'shrinking';
        boss.scaleTimer = config.bossShrinkDuration;
      } else {
        deactivateBoss(boss);
        recordExplosion(state, 'boss', boss.position.x, boss.position.y, boss.position.z, boss.velocity);
        state.score += config.bossScore;
      }
      break; // laser spent
    }
  }
}

// Laser (point) vs launched mine sphere: both deactivate, 'mine'
// explosion, no score. Orbiting mines are not hittable.
export function checkLaserLaunchedMineCollisions(state: SimState, config: SimConfig): void {
  const r = config.bossMineRadius * MINE_HIT_RADIUS_SCALE;
  for (let li = 0; li < state.lasers.length; li++) {
    const laser = state.lasers[li];
    if (!laser || !laser.active) continue;
    for (let mi = 0; mi < state.boss.mines.length; mi++) {
      const mine = state.boss.mines[mi];
      if (!mine || mine.state !== 'launched') continue;
      const dx = laser.position.x - mine.position.x;
      const dy = laser.position.y - mine.position.y;
      const dz = laser.position.z - mine.position.z;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        laser.active = false;
        laser.life = 0;
        mine.state = 'inactive';
        mine.life = 0;
        recordExplosion(state, 'mine', mine.position.x, mine.position.y, mine.position.z, mine.velocity);
        break; // laser spent
      }
    }
  }
}

// Launched mine vs ship sphere: first hit per step only. The mine
// deactivates and the shared damage path runs.
export function checkLaunchedMineShipCollisions(state: SimState, config: SimConfig, god = false): void {
  const r = config.arena.shipRadius + config.bossMineRadius * MINE_HIT_RADIUS_SCALE;
  for (let mi = 0; mi < state.boss.mines.length; mi++) {
    const mine = state.boss.mines[mi];
    if (!mine || mine.state !== 'launched') continue;
    const dx = state.ship.position.x - mine.position.x;
    const dy = state.ship.position.y - mine.position.y;
    const dz = state.ship.position.z - mine.position.z;
    if (dx * dx + dy * dy + dz * dz < r * r) {
      mine.state = 'inactive';
      mine.life = 0;
      damageShip(state, config, god);
      break; // only first hit per step
    }
  }
}
