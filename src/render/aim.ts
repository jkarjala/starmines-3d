import type { SimConfig } from '../sim/config';
import { bossCurrentRadius } from '../sim/boss';
import type { Boss } from '../sim/boss';
import { enemyCurrentRadius } from '../sim/enemies';
import type { Enemy } from '../sim/enemies';
import { MINE_BOB_AMPLITUDE, MINE_HIT_RADIUS_SCALE, mineCurrentRadius } from '../sim/mines';
import type { Mine } from '../sim/mines';
import type { Vec3 } from '../sim/vec3';

const EPS = 1e-6;

// Slab test against a box centered on the origin with half-extents
// `half`. Returns the entry t (wantEntry) or exit t, or Infinity on
// a miss. `dir` must be unit length.
function rayBox(origin: Vec3, dir: Vec3, half: Vec3, wantEntry: boolean): number {
  let tmin = -Infinity;
  let tmax = Infinity;
  const axes: readonly (readonly [number, number, number])[] = [
    [origin.x, dir.x, half.x],
    [origin.y, dir.y, half.y],
    [origin.z, dir.z, half.z],
  ];
  for (const [o, d, h] of axes) {
    if (Math.abs(d) < 1e-12) {
      if (Math.abs(o) > h) return Infinity;
      continue;
    }
    let t1 = (-h - o) / d;
    let t2 = (h - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  return wantEntry ? tmin : tmax;
}

// Ray vs mine sphere at the bobbed center with the visual hit radius
// (same constants as sim collision, using the current growing radius).
// Returns t, 0 if the origin is inside the sphere, or Infinity on a miss.
function rayMine(origin: Vec3, dir: Vec3, mine: Mine, config: SimConfig): number {
  const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
  const cx = mine.position.x + mine.bobAxis.x * bob;
  const cy = mine.position.y + mine.bobAxis.y * bob;
  const cz = mine.position.z + mine.bobAxis.z * bob;
  const ocx = origin.x - cx;
  const ocy = origin.y - cy;
  const ocz = origin.z - cz;
  const r = mineCurrentRadius(mine, config) * MINE_HIT_RADIUS_SCALE;
  const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const root = Math.sqrt(disc);
  let t = -b - root;
  if (t <= EPS) {
    if (c < 0) return 0; // origin inside the sphere
    return Infinity;
  }
  return t;
}

// Ray vs hunter sphere at the hunter position with the current
// (growing) radius. Returns t, 0 if the origin is inside, or Infinity.
function rayEnemy(origin: Vec3, dir: Vec3, enemy: Enemy, config: SimConfig): number {
  const ocx = origin.x - enemy.position.x;
  const ocy = origin.y - enemy.position.y;
  const ocz = origin.z - enemy.position.z;
  const r = enemyCurrentRadius(enemy, config);
  const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const root = Math.sqrt(disc);
  let t = -b - root;
  if (t <= EPS) {
    if (c < 0) return 0; // origin inside the sphere
    return Infinity;
  }
  return t;
}

// Ray vs a sphere at (cx, cy, cz) with radius r. Returns t, 0 if the
// origin is inside the sphere, or Infinity on a miss.
function raySphere(
  origin: Vec3,
  dir: Vec3,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number {
  const ocx = origin.x - cx;
  const ocy = origin.y - cy;
  const ocz = origin.z - cz;
  const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const root = Math.sqrt(disc);
  let t = -b - root;
  if (t <= EPS) {
    if (c < 0) return 0; // origin inside the sphere
    return Infinity;
  }
  return t;
}

// Ray vs a predicted sphere at (cx, cy, cz) with radius r, guarded by
// the arena: returns Infinity when the sphere entry is not finite, when
// it is at or beyond the outer-box exit, or when a core entry (t > EPS)
// lies at or before the sphere entry. An origin inside the core does not
// block, mirroring raycastAim. Returns t (0 if the origin is inside the
// sphere) otherwise.
export function rayPredictedSphere(
  origin: Vec3,
  dir: Vec3,
  cx: number,
  cy: number,
  cz: number,
  r: number,
  config: SimConfig,
): number {
  const t = raySphere(origin, dir, cx, cy, cz, r);
  if (!Number.isFinite(t)) return Infinity;
  const arena = config.arena;
  const outerT = rayBox(origin, dir, arena.outerHalf, false);
  if (t >= outerT) return Infinity;
  const coreT = rayBox(origin, dir, arena.coreHalf, true);
  if (coreT > EPS && t >= coreT) return Infinity;
  return t;
}

// Optional out-param: index of the mine / hunter hit, or -1 for an
// arena hit. Only the nearest hit is reported. `bossHit` is true when
// the nearest hit is the boss sphere or a launched boss mine.
export interface AimResult {
  mineIndex: number;
  enemyIndex: number;
  bossHit: boolean;
}

// First hit of the ray (origin + dir * t, dir unit) against the outer
// arena wall, the inner core, active mines, active hunters, and (when
// given) the active boss sphere and its launched mines.
// Writes the hit point into `out` and returns true; returns false if
// nothing is hit (the outer wall always hits for an origin inside the
// arena). When `result` is given, it reports the hit mine / hunter
// index (-1 for arena / no hit of that kind) and whether the boss was
// hit. No allocations.
export function raycastAim(
  origin: Vec3,
  dir: Vec3,
  mines: readonly Mine[],
  enemies: readonly Enemy[],
  config: SimConfig,
  out: Vec3,
  result?: AimResult,
  boss?: Boss,
): boolean {
  const arena = config.arena;
  let best = Infinity;
  let bestMine = -1;
  let bestEnemy = -1;
  let bestBoss = false;

  const outerT = rayBox(origin, dir, arena.outerHalf, false);
  if (outerT > EPS && outerT < best) best = outerT;

  const coreT = rayBox(origin, dir, arena.coreHalf, true);
  if (coreT > EPS && coreT < best) best = coreT;

  for (let i = 0; i < mines.length; i++) {
    const mine = mines[i];
    if (!mine || !mine.active) continue;
    const t = rayMine(origin, dir, mine, config);
    if (t < best) {
      best = t;
      bestMine = i;
      bestEnemy = -1;
      bestBoss = false;
    }
  }

  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    if (!enemy || !enemy.active) continue;
    const t = rayEnemy(origin, dir, enemy, config);
    if (t < best) {
      best = t;
      bestEnemy = i;
      bestMine = -1;
      bestBoss = false;
    }
  }

  if (boss && boss.active) {
    const bossT = raySphere(
      origin,
      dir,
      boss.position.x,
      boss.position.y,
      boss.position.z,
      bossCurrentRadius(boss, config),
    );
    if (bossT < best) {
      best = bossT;
      bestMine = -1;
      bestEnemy = -1;
      bestBoss = true;
    }
    const launchedRadius = config.bossMineRadius * MINE_HIT_RADIUS_SCALE;
    for (let i = 0; i < boss.mines.length; i++) {
      const mine = boss.mines[i];
      if (!mine || mine.state !== 'launched') continue;
      const t = raySphere(origin, dir, mine.position.x, mine.position.y, mine.position.z, launchedRadius);
      if (t < best) {
        best = t;
        bestMine = -1;
        bestEnemy = -1;
        bestBoss = true;
      }
    }
  }

  if (result) {
    result.mineIndex = bestMine;
    result.enemyIndex = bestEnemy;
    result.bossHit = bestBoss;
  }
  if (!Number.isFinite(best)) return false;
  out.x = origin.x + dir.x * best;
  out.y = origin.y + dir.y * best;
  out.z = origin.z + dir.z * best;
  return true;
}
