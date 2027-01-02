import { describe, expect, it } from 'vitest';
import { WallFaceId } from './arena';
import { DEFAULT_CONFIG } from './config';
import { createSimState } from './game';
import { checkLaserMineCollisions, checkShipMineCollisions, mineCurrentRadius, spawnWave, updateMines } from './mines';
import { createRng } from './rng';

const dt = DEFAULT_CONFIG.dt;

function stateWithWave(wave: number, seed = 1) {
  const state = createSimState(DEFAULT_CONFIG);
  state.rng = createRng(seed);
  state.wave = wave;
  spawnWave(state, DEFAULT_CONFIG);
  return state;
}

function activeMines(state: ReturnType<typeof createSimState>) {
  return state.mines.filter((m) => m.active);
}

describe('spawnWave', () => {
  it('wave counts follow the getWaveSpec table (0 on boss-only waves)', () => {
    const expected: Record<number, number> = {
      1: 5, 2: 6, 3: 8, 4: 0, 5: 8, 6: 8, 7: 8, 8: 0, 9: 9, 10: 9, 11: 9,
      12: 0, 13: 10, 14: 10, 15: 10, 16: 0, 17: 12, 20: 0,
    };
    for (const [waveText, count] of Object.entries(expected)) {
      const wave = Number(waveText);
      const state = stateWithWave(wave, wave * 7 + 1);
      expect(activeMines(state).length).toBe(count);
    }
  });

  it('spawn constraints hold over many seeds', () => {
    const r = DEFAULT_CONFIG.mineRadius;
    for (let seed = 1; seed <= 20; seed++) {
      const state = stateWithWave(1, seed);
      for (const mine of activeMines(state)) {
        expect(mine.radius).toBe(r); // full-size target
        expect(mine.spawnAge).toBe(0);
        expect(mineCurrentRadius(mine, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.mineGrowStartRadius);
        // Inside outer box shrunk by radius+1.
        expect(Math.abs(mine.position.x)).toBeLessThanOrEqual(DEFAULT_CONFIG.arena.outerHalf.x - r - 1);
        expect(Math.abs(mine.position.y)).toBeLessThanOrEqual(DEFAULT_CONFIG.arena.outerHalf.y - r - 1);
        expect(Math.abs(mine.position.z)).toBeLessThanOrEqual(DEFAULT_CONFIG.arena.outerHalf.z - r - 1);
        // Outside core grown by radius+2 (at least one axis outside).
        const insideCore =
          Math.abs(mine.position.x) <= DEFAULT_CONFIG.arena.coreHalf.x + r + 2 &&
          Math.abs(mine.position.y) <= DEFAULT_CONFIG.arena.coreHalf.y + r + 2 &&
          Math.abs(mine.position.z) <= DEFAULT_CONFIG.arena.coreHalf.z + r + 2;
        expect(insideCore).toBe(false);
        // >=15 u from ship (spawn 0,0,28).
        const dx = mine.position.x - state.ship.position.x;
        const dy = mine.position.y - state.ship.position.y;
        const dz = mine.position.z - state.ship.position.z;
        expect(Math.sqrt(dx * dx + dy * dy + dz * dz)).toBeGreaterThanOrEqual(15);
        // Drift speed 1-3 u/s, unit bobAxis.
        const speed = Math.hypot(mine.velocity.x, mine.velocity.y, mine.velocity.z);
        expect(speed).toBeGreaterThanOrEqual(1);
        expect(speed).toBeLessThanOrEqual(3);
        expect(Math.hypot(mine.bobAxis.x, mine.bobAxis.y, mine.bobAxis.z)).toBeCloseTo(1);
      }
    }
  });

  it('re-spawning deactivates previous wave mines', () => {
    const state = stateWithWave(1, 5);
    expect(activeMines(state).length).toBe(5);
    state.wave = 3;
    spawnWave(state, DEFAULT_CONFIG);
    expect(activeMines(state).length).toBe(8);
    expect(state.mines.filter((m) => m.active).every((m, i) => state.mines[i]?.active)).toBe(true);
  });
});

describe('updateMines', () => {
  it('integrates drift and advances bobPhase', () => {
    const state = stateWithWave(1, 3);
    const mine = activeMines(state)[0];
    expect(mine).toBeDefined();
    if (!mine) return;
    mine.spawnAge = Number.POSITIVE_INFINITY; // fully grown: drift/bob active
    const before = { ...mine.position };
    const phaseBefore = mine.bobPhase;
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(mine.position.x).toBeCloseTo(before.x + mine.velocity.x * dt);
    expect(mine.position.y).toBeCloseTo(before.y + mine.velocity.y * dt);
    expect(mine.position.z).toBeCloseTo(before.z + mine.velocity.z * dt);
    expect(mine.bobPhase).toBeGreaterThan(phaseBefore);
  });

  it('grows linearly from 0.1 to full size over one second, staying at spawn position', () => {
    const state = stateWithWave(1, 3);
    const mine = activeMines(state)[0];
    expect(mine).toBeDefined();
    if (!mine) return;
    const spawn = { ...mine.position };
    const phaseAtSpawn = mine.bobPhase;
    expect(mineCurrentRadius(mine, DEFAULT_CONFIG)).toBeCloseTo(DEFAULT_CONFIG.mineGrowStartRadius);

    for (let i = 0; i < 30; i++) updateMines(state, dt, DEFAULT_CONFIG);
    // Half grown, still anchored at the spawn position with no bob advance.
    expect(mineCurrentRadius(mine, DEFAULT_CONFIG)).toBeCloseTo(
      DEFAULT_CONFIG.mineGrowStartRadius + (DEFAULT_CONFIG.mineRadius - DEFAULT_CONFIG.mineGrowStartRadius) * 0.5,
    );
    expect(mine.position).toEqual(spawn);
    expect(mine.bobPhase).toBe(phaseAtSpawn);

    for (let i = 0; i < 30; i++) updateMines(state, dt, DEFAULT_CONFIG);
    expect(mineCurrentRadius(mine, DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.mineRadius);
    expect(mine.spawnAge).toBeGreaterThanOrEqual(DEFAULT_CONFIG.mineGrowDuration);

    // Fully grown: drift resumes.
    const grown = { ...mine.position };
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(mine.position.x).toBeCloseTo(grown.x + mine.velocity.x * dt);
    expect(mine.position.y).toBeCloseTo(grown.y + mine.velocity.y * dt);
    expect(mine.position.z).toBeCloseTo(grown.z + mine.velocity.z * dt);
  });

  it('growing mines use their current radius for laser hits', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.spawnAge = 0; // current radius 0.1 -> hit radius 0.125
    mine.position = { x: 10, y: 0, z: 0 };
    mine.bobPhase = 0;
    laser.active = true;
    laser.position = { x: 10.5, y: 0, z: 0 }; // 0.5 away: inside full hit radius, outside growing one
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(true);
    expect(mine.active).toBe(true);
    expect(state.score).toBe(0);
  });

  it('bounces elastically off outer wall and flashes the face', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    expect(mine).toBeDefined();
    if (!mine) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 38.5, y: 0, z: 0 };
    mine.velocity = { x: 20, y: 0, z: 0 };
    mine.bobAxis = { x: 0, y: 1, z: 0 };
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(mine.position.x).toBeCloseTo(DEFAULT_CONFIG.arena.outerHalf.x - mine.radius);
    expect(mine.velocity.x).toBeCloseTo(-20);
    expect(state.faces[WallFaceId.OuterPosX]?.flash).toBe(1);
  });

  it('skips inactive mines', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    mine.position = { x: 0, y: 0, z: 0 };
    mine.velocity = { x: 10, y: 0, z: 0 };
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(mine.position.x).toBe(0);
  });

  it('freezes spawnAge while spawnHoldTimer > 0, then resumes on the crossing step', () => {
    const state = stateWithWave(1, 3);
    const mine = activeMines(state)[0];
    expect(mine).toBeDefined();
    if (!mine) return;
    const spawn = { ...mine.position };
    state.spawnHoldTimer = 0.5;
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(state.spawnHoldTimer).toBeCloseTo(0.5 - dt);
    expect(mine.spawnAge).toBe(0);
    expect(mine.position).toEqual(spawn);
    // Drain the hold; spawnAge stays 0 until the timer reaches 0.
    while (state.spawnHoldTimer > dt) updateMines(state, dt, DEFAULT_CONFIG);
    expect(mine.spawnAge).toBe(0);
    // The step that brings the timer to 0 resumes growth that same tick.
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(state.spawnHoldTimer).toBe(0);
    expect(mine.spawnAge).toBeCloseTo(dt);
  });

  it('clamps spawnHoldTimer at 0 and lets non-growing mines drift during a hold', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.spawnAge = Number.POSITIVE_INFINITY;
    mine.position = { x: 0, y: 0, z: 0 };
    mine.velocity = { x: 10, y: 0, z: 0 };
    state.spawnHoldTimer = dt / 2;
    updateMines(state, dt, DEFAULT_CONFIG);
    expect(state.spawnHoldTimer).toBe(0);
    expect(mine.position.x).toBeCloseTo(10 * dt);
  });
});

describe('checkLaserMineCollisions', () => {
  it('hit scores +100 and deactivates both', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    laser.active = true;
    laser.position = { x: 10.5, y: 0, z: 0 };
    laser.velocity = { x: 90, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(mine.active).toBe(false);
    expect(state.score).toBe(100);
    expect(state.flags.minesDestroyed).toBe(1);
  });

  it('records a mine explosion at the bobbed center', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    mine.bobAxis = { x: 1, y: 0, z: 0 };
    mine.bobPhase = Math.PI / 2; // effective center x = 10.6
    laser.active = true;
    laser.position = { x: 10.6, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    const events = state.explosions.filter((e) => e.active);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe('mine');
    expect(events[0]?.position).toEqual({ x: 10.6, y: 0, z: 0 });
  });

  it('assigns monotonic ids to successive explosions', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const hit = (mineIndex: number, laserIndex: number) => {
      const mine = state.mines[mineIndex];
      const laser = state.lasers[laserIndex];
      if (!mine || !laser) return;
      mine.active = true;
      mine.radius = DEFAULT_CONFIG.mineRadius;
      mine.position = { x: 10, y: 0, z: 0 };
      laser.active = true;
      laser.position = { x: 10, y: 0, z: 0 };
      laser.life = 1;
      checkLaserMineCollisions(state, DEFAULT_CONFIG);
    };
    hit(0, 0);
    expect(state.explosions[0]?.id).toBe(1);
    hit(1, 1);
    expect(state.explosions[1]?.id).toBe(2);
    expect(state.nextExplosionId).toBe(2);
  });

  it('increments the id when overwriting a full pool slot', () => {
    const state = createSimState(DEFAULT_CONFIG);
    for (const explosion of state.explosions) {
      explosion.active = true;
      explosion.id = 41;
    }
    state.nextExplosionId = 41;
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    laser.active = true;
    laser.position = { x: 10, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    // Slot 0 is overwritten with a fresh, larger id.
    expect(state.explosions[0]?.active).toBe(true);
    expect(state.explosions[0]?.id).toBe(42);
  });

  it('records the mine velocity on its explosion', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    mine.velocity = { x: 1, y: -2, z: 3 };
    laser.active = true;
    laser.position = { x: 10, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    const events = state.explosions.filter((e) => e.active);
    expect(events).toHaveLength(1);
    expect(events[0]?.velocity).toEqual({ x: 1, y: -2, z: 3 });
  });

  it('miss leaves both active', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    laser.active = true;
    laser.position = { x: 20, y: 0, z: 0 };
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(true);
    expect(mine.active).toBe(true);
    expect(state.score).toBe(0);
    expect(state.flags.minesDestroyed).toBe(0);
  });

  it('hits within the visual spike radius (1.25x hull radius)', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius; // 1.6 -> hit radius 2.0
    mine.position = { x: 10, y: 0, z: 0 };
    mine.bobPhase = 0;
    laser.active = true;
    laser.position = { x: 11.9, y: 0, z: 0 }; // 1.9 from center: outside hull, inside spikes
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(mine.active).toBe(false);
    expect(state.score).toBe(100);
  });

  it('misses beyond the visual spike radius', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    mine.bobPhase = 0;
    laser.active = true;
    laser.position = { x: 12.1, y: 0, z: 0 }; // 2.1 from center
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(true);
    expect(mine.active).toBe(true);
  });

  it('tests against the bobbed center, not the base position', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    const laser = state.lasers[0];
    if (!mine || !laser) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 10, y: 0, z: 0 };
    mine.bobAxis = { x: 1, y: 0, z: 0 };
    mine.bobPhase = Math.PI / 2; // effective center x = 10.6
    laser.active = true;
    laser.position = { x: 12.2, y: 0, z: 0 }; // 1.6 from bobbed, 2.2 from base
    laser.life = 1;
    checkLaserMineCollisions(state, DEFAULT_CONFIG);
    expect(laser.active).toBe(false);
    expect(mine.active).toBe(false);
  });
});

describe('checkShipMineCollisions', () => {
  it('hit decrements hull, deactivates mine, enters death sequence at impact point', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.position = { x: 20, y: 0, z: 0 };
    state.ship.velocity = { x: 5, y: 0, z: 0 };
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 20.5, y: 0, z: 0 };
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(state.hull).toBe(2);
    expect(mine.active).toBe(false);
    // Held at the impact point until stepSim respawns after deathDelay.
    expect(state.ship.position).toEqual({ x: 20, y: 0, z: 0 });
    expect(state.ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(state.dying).toBe(true);
    expect(state.deathTimer).toBe(DEFAULT_CONFIG.deathDelay);
    expect(state.flags.shipHitMine).toBe(true);
    expect(state.gameOver).toBe(false);
  });

  it('records a ship explosion at the pre-respawn position', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.position = { x: 20, y: 0, z: 0 };
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 20.5, y: 0, z: 0 };
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    const events = state.explosions.filter((e) => e.active);
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe('ship');
    expect(events[0]?.position).toEqual({ x: 20, y: 0, z: 0 });
  });

  it('records the ship velocity before it is zeroed on its explosion', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.position = { x: 20, y: 0, z: 0 };
    state.ship.velocity = { x: 5, y: -3, z: 2 };
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 20.5, y: 0, z: 0 };
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(state.ship.velocity).toEqual({ x: 0, y: 0, z: 0 });
    const events = state.explosions.filter((e) => e.active);
    expect(events).toHaveLength(1);
    expect(events[0]?.velocity).toEqual({ x: 5, y: -3, z: 2 });
  });

  it('hull 0 enters death sequence; gameOver only after respawn', () => {
    const state = createSimState(DEFAULT_CONFIG);
    state.hull = 1;
    const mine = state.mines[0];
    if (!mine) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 0, y: 0, z: 28 };
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(state.hull).toBe(0);
    expect(state.dying).toBe(true);
    expect(state.gameOver).toBe(false);
  });

  it('only first hit per step', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const m0 = state.mines[0];
    const m1 = state.mines[1];
    if (!m0 || !m1) return;
    for (const m of [m0, m1]) {
      m.active = true;
      m.radius = DEFAULT_CONFIG.mineRadius;
      m.position = { x: 0, y: 0, z: 28 };
    }
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(state.hull).toBe(2);
    expect(state.mines.filter((m) => m.active).length).toBe(1);
  });

  it('hits the bobbed center within the visual spike radius', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius; // hit radius 2.0, ship+mine = 3.2
    mine.position = { x: 0, y: 0, z: 24.5 };
    mine.bobAxis = { x: 0, y: 0, z: 1 };
    mine.bobPhase = Math.PI / 2; // effective center z = 25.1, 2.9 from ship
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(state.hull).toBe(2);
    expect(mine.active).toBe(false);
  });

  it('no hit when separated by more than ship+mine radius', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 0, y: 0, z: 20 }; // 8 u from ship at z=28
    checkShipMineCollisions(state, DEFAULT_CONFIG);
    expect(state.hull).toBe(3);
    expect(mine.active).toBe(true);
  });

  it('shielded hit consumes mine, preserves hull and velocity, flashes shield', () => {
    const state = createSimState(DEFAULT_CONFIG);
    const mine = state.mines[0];
    if (!mine) return;
    state.ship.position = { x: 20, y: 0, z: 0 };
    state.ship.velocity = { x: 5, y: 0, z: 0 };
    mine.active = true;
    mine.radius = DEFAULT_CONFIG.mineRadius;
    mine.position = { x: 20.5, y: 0, z: 0 };
    checkShipMineCollisions(state, DEFAULT_CONFIG, false, true);
    expect(mine.active).toBe(false);
    expect(state.hull).toBe(DEFAULT_CONFIG.startHull);
    expect(state.dying).toBe(false);
    expect(state.ship.velocity).toEqual({ x: 5, y: 0, z: 0 });
    expect(state.explosions.filter((e) => e.active)).toHaveLength(0);
    expect(state.ship.shieldFlashTimer).toBe(DEFAULT_CONFIG.spawnShieldFlashDuration);
  });
});
