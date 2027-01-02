import { laserHitsArena } from './arena';
import { DEFAULT_CONFIG } from './config';
import type { SimConfig } from './config';
import type { SimState } from './game';
import { hasLineOfSight } from './enemies';
import { damageShip, MINE_HIT_RADIUS_SCALE, recordExplosion } from './mines';
import type { Rng } from './rng';
import { computeLeadTarget, vec3Copy, vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Scale } from './vec3';
import type { Vec3 } from './vec3';
import { getWaveSpec } from './waves';
import type { BossBehavior } from './waves';

export type BossMineState = 'orbit' | 'launched' | 'inactive';
export type BossScalePhase = 'idle' | 'shrinking' | 'expanding';
export type BossShootState = 'idle' | 'charge';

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
  behavior: BossBehavior;
  initialMineCount: number;
  enraged: boolean;
  shootState: BossShootState; // 'charge' while aiming an enraged bolt
  shootTimer: number; // seconds remaining in the current charge
  shootCooldownTimer: number; // seconds until the next shot may start charging
  supplyTimer: number; // seconds until the next supply-mine ejection
  supplyMineIndex: number; // index into state.mines, or -1 when none active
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
    behavior: 'standard',
    initialMineCount: 0,
    enraged: false,
    shootState: 'idle',
    shootTimer: 0,
    shootCooldownTimer: 0,
    supplyTimer: 0,
    supplyMineIndex: -1,
    mines,
  };
}

export function bossMineCountForWave(wave: number, config: SimConfig = DEFAULT_CONFIG): number {
  return getWaveSpec(wave, config).boss?.mineCount ?? 0;
}

function isTwinBehavior(behavior: BossBehavior): boolean {
  return behavior === 'twinSalvo' || behavior === 'enragedTwinSalvo';
}

function isEnragedBehavior(behavior: BossBehavior): boolean {
  return behavior === 'enraged' || behavior === 'enragedTwinSalvo';
}

function countOrbitingMines(boss: Boss): number {
  let count = 0;
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (mine && mine.state === 'orbit') count++;
  }
  return count;
}

function bossGrowthT(boss: Boss, config: SimConfig): number {
  if (config.mineGrowDuration <= 0 || boss.spawnAge >= config.mineGrowDuration) return 1;
  return Math.min(Math.max(boss.spawnAge / config.mineGrowDuration, 0), 1);
}

export function bossMineCurrentRadius(boss: Boss, config: SimConfig): number {
  return config.mineGrowStartRadius + (config.bossMineRadius - config.mineGrowStartRadius) * bossGrowthT(boss, config);
}

export function bossMineCurrentOrbitRadius(boss: Boss, config: SimConfig): number {
  return config.bossMineOrbitRadius * bossGrowthT(boss, config);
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

function firstOrbitingMineIndex(boss: Boss): number {
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (mine && mine.state === 'orbit') return i;
  }
  return -1;
}

function deactivateBoss(state: SimState): void {
  const boss = state.boss;
  boss.active = false;
  boss.shootState = 'idle';
  boss.shootTimer = 0;
  boss.shootCooldownTimer = 0;
  if (boss.supplyMineIndex >= 0) {
    const supply = state.mines[boss.supplyMineIndex];
    if (supply) supply.active = false;
    boss.supplyMineIndex = -1;
  }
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
  const orbitRadius = bossMineCurrentOrbitRadius(boss, config);
  for (let i = 0; i < boss.mines.length; i++) {
    const mine = boss.mines[i];
    if (!mine || mine.state !== 'orbit') continue;
    const a = mine.phase + mine.speed * boss.age;
    const c = Math.cos(a);
    const s = Math.sin(a);
    mine.position.x = boss.position.x + orbitRadius * (c * mine.u.x + s * mine.v.x);
    mine.position.y = boss.position.y + orbitRadius * (c * mine.u.y + s * mine.v.y);
    mine.position.z = boss.position.z + orbitRadius * (c * mine.u.z + s * mine.v.z);
  }
}

// Compute the velocity-led launch direction from mine's orbiting
// position, normalized into state.scratch.tmpVec2. Falls back to
// boss.velocity, then (0, 0, -1), when normalization fails.
function computeLedDirection(state: SimState, config: SimConfig, mine: BossMine): void {
  const scratch = state.scratch;
  const boltSpeed = config.enemyBoltSpeed;
  // Lead the ship by its current velocity. Distance is measured from
  // the mine's actual orbiting position, not from the boss centre.
  computeLeadTarget(scratch.tmpVec, state.ship.position, state.ship.velocity, mine.position, boltSpeed);
  scratch.tmpVec2.x = scratch.tmpVec.x - mine.position.x;
  scratch.tmpVec2.y = scratch.tmpVec.y - mine.position.y;
  scratch.tmpVec2.z = scratch.tmpVec.z - mine.position.z;
  if (!vec3Normalize(scratch.tmpVec2, scratch.tmpVec2)) {
    if (!vec3Normalize(scratch.tmpVec2, state.boss.velocity)) {
      scratch.tmpVec2.x = 0;
      scratch.tmpVec2.y = 0;
      scratch.tmpVec2.z = -1;
    }
  }
}

function launchMineWithDirection(state: SimState, config: SimConfig, mine: BossMine, dir: Vec3): void {
  mine.state = 'launched';
  mine.life = config.bossMineLife;
  vec3Scale(mine.velocity, dir, config.enemyBoltSpeed);
}

// Rotate dir (state.scratch.tmpVec2) in place by angle toward the
// player's lateral dodge lane, using Rodrigues' formula. The
// reference vector goes into scratch.tmpVec, the rotation axis into
// scratch.tmpVec3, and k x v into scratch.tmpVec4. Primary reference
// is the component of ship.velocity perpendicular to dir; when that
// is below 1.0 u/s, fall back to boss.velocity projected
// perpendicular to dir, and when that projection is degenerate,
// keep the world +Y axis fallback (axis (1, 0, 0) when dir is
// parallel to +Y).
function rotateLedDirectionToward(state: SimState, config: SimConfig, dir: Vec3, angle: number): void {
  const scratch = state.scratch;
  // lateral = ship.velocity - dir * dot(ship.velocity, dir)
  const lateralDot = vec3Dot(state.ship.velocity, dir);
  scratch.tmpVec.x = state.ship.velocity.x - dir.x * lateralDot;
  scratch.tmpVec.y = state.ship.velocity.y - dir.y * lateralDot;
  scratch.tmpVec.z = state.ship.velocity.z - dir.z * lateralDot;
  let hasReference = vec3Length(scratch.tmpVec) >= 1.0;
  if (!hasReference) {
    // Fall back to boss.velocity projected perpendicular to dir.
    const tangentDot = vec3Dot(state.boss.velocity, dir);
    scratch.tmpVec.x = state.boss.velocity.x - dir.x * tangentDot;
    scratch.tmpVec.y = state.boss.velocity.y - dir.y * tangentDot;
    scratch.tmpVec.z = state.boss.velocity.z - dir.z * tangentDot;
    hasReference = vec3Length(scratch.tmpVec) >= 1e-6;
  }
  if (hasReference) {
    // Positive rotation around normalize(cross(dir, reference))
    // moves dir toward the reference.
    vec3Cross(scratch.tmpVec3, dir, scratch.tmpVec);
    if (!vec3Normalize(scratch.tmpVec3, scratch.tmpVec3)) {
      hasReference = false;
    }
  }
  if (!hasReference) {
    // Axis = normalize(cross(dir, (0, 1, 0))) = normalize(-dir.z, 0, dir.x).
    scratch.tmpVec3.x = -dir.z;
    scratch.tmpVec3.y = 0;
    scratch.tmpVec3.z = dir.x;
    if (!vec3Normalize(scratch.tmpVec3, scratch.tmpVec3)) {
      scratch.tmpVec3.x = 1;
      scratch.tmpVec3.y = 0;
      scratch.tmpVec3.z = 0;
    }
  }
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dot = vec3Dot(scratch.tmpVec3, dir);
  // k x v into tmpVec4.
  vec3Cross(scratch.tmpVec4, scratch.tmpVec3, dir);
  const f = dot * (1 - cos);
  const newX = dir.x * cos + scratch.tmpVec4.x * sin + scratch.tmpVec3.x * f;
  const newY = dir.y * cos + scratch.tmpVec4.y * sin + scratch.tmpVec3.y * f;
  const newZ = dir.z * cos + scratch.tmpVec4.z * sin + scratch.tmpVec3.z * f;
  dir.x = newX;
  dir.y = newY;
  dir.z = newZ;
  vec3Normalize(dir, dir);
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
        const firstIndex = firstOrbitingMineIndex(boss);
        const firstMine = firstIndex >= 0 ? boss.mines[firstIndex] : undefined;
        if (firstMine) {
          computeLedDirection(state, config, firstMine);
          // First mine's velocity is written before rotation mutates
          // scratch.tmpVec2 for the second mine.
          launchMineWithDirection(state, config, firstMine, state.scratch.tmpVec2);
          if (isTwinBehavior(boss.behavior)) {
            const secondIndex = firstOrbitingMineIndex(boss);
            const secondMine = secondIndex >= 0 ? boss.mines[secondIndex] : undefined;
            if (secondMine) {
              const angle =
                config.bossTwinSalvoSpreadMin +
                (config.bossTwinSalvoSpreadMax - config.bossTwinSalvoSpreadMin) *
                  (((secondIndex * 3) % 8) / 7);
              rotateLedDirectionToward(state, config, state.scratch.tmpVec2, angle);
              launchMineWithDirection(state, config, secondMine, state.scratch.tmpVec2);
            }
          }
        }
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
  deactivateBoss(state);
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
  boss.behavior = 'standard';
  boss.initialMineCount = 0;
  boss.enraged = false;
  boss.shootState = 'idle';
  boss.shootTimer = 0;
  boss.shootCooldownTimer = 0;
  boss.supplyTimer = 0;
  boss.supplyMineIndex = -1;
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

  const spec = getWaveSpec(state.wave, config);
  if (spec.boss === null) return;
  const count = spec.boss.mineCount;
  boss.behavior = spec.boss.behavior;
  boss.initialMineCount = count;
  boss.supplyTimer = spec.boss.supplyInterval;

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
  // orbits; mines beyond 8 pair onto the first 8. Speed is keyed by
  // orbitIndex; phase is chosen by a deterministic greedy max-min
  // search over 64 candidates (first wins ties, no RNG use).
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
    // Greedy max-min phase: try 64 candidate phases and keep the one
    // maximising the minimum chord distance to already-placed mines
    // at bossMineOrbitRadius. Previous mines' directions are
    // recomputed from their stored u/v/phase; strictly greatest wins.
    let bestPhase = 0;
    let bestScore = -1;
    for (let k = 0; k < 64; k++) {
      const a = (k * Math.PI * 2) / 64;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const candX = config.bossMineOrbitRadius * (c * mine.u.x + s * mine.v.x);
      const candY = config.bossMineOrbitRadius * (c * mine.u.y + s * mine.v.y);
      const candZ = config.bossMineOrbitRadius * (c * mine.u.z + s * mine.v.z);
      let minDist = Infinity;
      for (let j = 0; j < i; j++) {
        const prev = boss.mines[j];
        if (!prev || prev.state !== 'orbit') continue;
        const pc = Math.cos(prev.phase);
        const ps = Math.sin(prev.phase);
        const dx = candX - config.bossMineOrbitRadius * (pc * prev.u.x + ps * prev.v.x);
        const dy = candY - config.bossMineOrbitRadius * (pc * prev.u.y + ps * prev.v.y);
        const dz = candZ - config.bossMineOrbitRadius * (pc * prev.u.z + ps * prev.v.z);
        const d = Math.hypot(dx, dy, dz);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestScore) {
        bestScore = minDist;
        bestPhase = a;
      }
    }
    mine.phase = bestPhase;
    mine.state = 'orbit';
    mine.life = 0;
    mine.velocity.x = 0;
    mine.velocity.y = 0;
    mine.velocity.z = 0;
  }
  boss.active = true;
  recomputeOrbitingMinePositions(boss, config);
}

// Eject a gold-carrier supply mine into the first inactive
// state.mines slot, inheriting the boss position and velocity.
function ejectSupplyMine(state: SimState, config: SimConfig): void {
  const boss = state.boss;
  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (!mine || mine.active) continue;
    mine.active = true;
    vec3Copy(mine.position, boss.position);
    vec3Copy(mine.velocity, boss.velocity);
    mine.radius = config.goldCarrierRadius;
    mine.isGoldCarrier = true;
    mine.spawnAge = 0;
    mine.bobAxis.x = 0;
    mine.bobAxis.y = 1;
    mine.bobAxis.z = 0;
    mine.bobPhase = 0;
    boss.supplyMineIndex = i;
    return;
  }
}

// Fire an enraged boss bolt into the first inactive enemyBolts slot,
// mirroring fireSkirmisherBolt for tier 3: the spawn point sits
// bossCurrentRadius + 0.5 along the provisional direction to the
// ship, then the velocity-led target is computed from that spawn
// point. The boss has no orientation, so the provisional direction
// (and the fallback) come from the ship direction / boss.velocity,
// then (0, 0, -1). A full pool silently consumes the charge, as
// with hunters. Sets flags.enemyBoltFired for audio.
function fireBossBolt(state: SimState, config: SimConfig): void {
  const boss = state.boss;
  const scratch = state.scratch;
  scratch.tmpVec.x = state.ship.position.x - boss.position.x;
  scratch.tmpVec.y = state.ship.position.y - boss.position.y;
  scratch.tmpVec.z = state.ship.position.z - boss.position.z;
  if (!vec3Normalize(scratch.tmpVec, scratch.tmpVec)) {
    if (!vec3Normalize(scratch.tmpVec, boss.velocity)) {
      scratch.tmpVec.x = 0;
      scratch.tmpVec.y = 0;
      scratch.tmpVec.z = -1;
    }
  }
  const offset = bossCurrentRadius(boss, config) + 0.5;
  // Spawn point into tmpVec2.
  scratch.tmpVec2.x = boss.position.x + scratch.tmpVec.x * offset;
  scratch.tmpVec2.y = boss.position.y + scratch.tmpVec.y * offset;
  scratch.tmpVec2.z = boss.position.z + scratch.tmpVec.z * offset;
  computeLeadTarget(scratch.tmpVec3, state.ship.position, state.ship.velocity, scratch.tmpVec2, config.enemyBoltSpeed);
  scratch.tmpVec.x = scratch.tmpVec3.x - scratch.tmpVec2.x;
  scratch.tmpVec.y = scratch.tmpVec3.y - scratch.tmpVec2.y;
  scratch.tmpVec.z = scratch.tmpVec3.z - scratch.tmpVec2.z;
  if (!vec3Normalize(scratch.tmpVec, scratch.tmpVec)) {
    if (!vec3Normalize(scratch.tmpVec, boss.velocity)) {
      scratch.tmpVec.x = 0;
      scratch.tmpVec.y = 0;
      scratch.tmpVec.z = -1;
    }
  }
  for (let i = 0; i < state.enemyBolts.length; i++) {
    const bolt = state.enemyBolts[i];
    if (!bolt || bolt.active) continue;
    vec3Copy(bolt.position, scratch.tmpVec2);
    vec3Scale(bolt.velocity, scratch.tmpVec, config.enemyBoltSpeed);
    bolt.life = config.enemyBoltLife;
    bolt.active = true;
    state.flags.enemyBoltFired = true;
    vec3Copy(state.flags.enemyBoltPosition, boss.position);
    return;
  }
}

// Enraged bosses shoot the player with tier 3 skirmisher logic:
// within skirmisherFireRange with clear line of sight (and not
// dying, not mid shrink/expand), charge for
// skirmisherChargeDuration while still orbiting, then fire a
// velocity-led bolt and cool down for skirmisherCooldown. A charge
// started before a shrink is cancelled when the phase leaves idle.
function updateEnragedShooting(state: SimState, dt: number, config: SimConfig): void {
  const boss = state.boss;
  if (!boss.enraged) return;
  if (boss.shootState === 'charge') {
    if (boss.scalePhase !== 'idle') {
      boss.shootState = 'idle';
      boss.shootTimer = 0;
      return;
    }
    boss.shootTimer -= dt;
    if (boss.shootTimer <= 0) {
      boss.shootState = 'idle';
      fireBossBolt(state, config);
      boss.shootCooldownTimer = config.skirmisherCooldown;
    }
    return;
  }
  if (boss.shootCooldownTimer > 0) {
    boss.shootCooldownTimer = Math.max(0, boss.shootCooldownTimer - dt);
  }
  if (state.dying || boss.scalePhase !== 'idle' || boss.shootCooldownTimer > 0) return;
  const scratch = state.scratch;
  scratch.tmpVec.x = state.ship.position.x - boss.position.x;
  scratch.tmpVec.y = state.ship.position.y - boss.position.y;
  scratch.tmpVec.z = state.ship.position.z - boss.position.z;
  if (vec3Length(scratch.tmpVec) > config.skirmisherFireRange) return;
  if (!hasLineOfSight(boss.position, state.ship.position, config.arena.coreHalf)) return;
  boss.shootState = 'charge';
  boss.shootTimer = config.skirmisherChargeDuration;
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
    if (boss.spawnAge < config.mineGrowDuration) {
      recomputeOrbitingMinePositions(boss, config);
      return;
    }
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
  if (isEnragedBehavior(boss.behavior) && !boss.enraged && countOrbitingMines(boss) * 2 < boss.initialMineCount) {
    boss.orbitSpeed *= config.bossEnrageMultiplier;
    boss.enraged = true;
  }
  updateEnragedShooting(state, dt, config);
  if (boss.supplyMineIndex >= 0) {
    const supply = state.mines[boss.supplyMineIndex];
    if (!supply || !supply.active) boss.supplyMineIndex = -1;
  }
  boss.supplyTimer -= dt;
  if (boss.supplyTimer <= 0) {
    if (boss.supplyMineIndex < 0) ejectSupplyMine(state, config);
    boss.supplyTimer = config.bossSupplyInterval;
  }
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

// Rotate the (orbitU, orbitV, orbitAxis) orbit basis by
// config.bossEnragedHitPlaneRotation around the current radial
// direction (normalized boss.position) via Rodrigues' formula.
// Rotating around the radial vector leaves c*orbitU + s*orbitV
// unchanged at the same angle, so the boss position is preserved;
// only the plane tilts. All three basis vectors rotate together so
// they stay mutually orthonormal. No-op on a zero position.
function rotateOrbitBasisAroundRadial(state: SimState, config: SimConfig): void {
  const boss = state.boss;
  const scratch = state.scratch;
  if (!vec3Normalize(scratch.tmpVec, boss.position)) return;
  const cos = Math.cos(config.bossEnragedHitPlaneRotation);
  const sin = Math.sin(config.bossEnragedHitPlaneRotation);
  for (let i = 0; i < 3; i++) {
    const v = i === 0 ? boss.orbitU : i === 1 ? boss.orbitV : boss.orbitAxis;
    scratch.tmpVec2.x = v.x;
    scratch.tmpVec2.y = v.y;
    scratch.tmpVec2.z = v.z;
    vec3Cross(scratch.tmpVec3, scratch.tmpVec, scratch.tmpVec2);
    const f = vec3Dot(scratch.tmpVec, scratch.tmpVec2) * (1 - cos);
    const newX = scratch.tmpVec2.x * cos + scratch.tmpVec3.x * sin + scratch.tmpVec.x * f;
    const newY = scratch.tmpVec2.y * cos + scratch.tmpVec3.y * sin + scratch.tmpVec.y * f;
    const newZ = scratch.tmpVec2.z * cos + scratch.tmpVec3.z * sin + scratch.tmpVec.z * f;
    v.x = newX;
    v.y = newY;
    v.z = newZ;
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
        if (isTwinBehavior(boss.behavior) || isEnragedBehavior(boss.behavior)) {
          boss.orbitSpeed = -boss.orbitSpeed;
        }
        if (isEnragedBehavior(boss.behavior)) {
          rotateOrbitBasisAroundRadial(state, config);
        }
      } else {
        deactivateBoss(state);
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
export function checkLaunchedMineShipCollisions(state: SimState, config: SimConfig, god = false, shielded = false): void {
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
      damageShip(state, config, god, shielded);
      break; // only first hit per step
    }
  }
}
