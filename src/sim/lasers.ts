import type { SimConfig } from './config';
import type { InputState } from './input';
import type { SimState } from './game';
import { laserHitsArena } from './arena';
import { shipForward } from './ship';
import { vec3Add, vec3Scale } from './vec3';

export interface Laser {
  active: boolean;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  life: number;
}

export function createLasers(poolSize: number): Laser[] {
  const lasers: Laser[] = [];
  for (let i = 0; i < poolSize; i++) {
    lasers.push({
      active: false,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      life: 0,
    });
  }
  return lasers;
}

export function updateLasers(
  state: SimState,
  input: InputState,
  dt: number,
  config: SimConfig,
): void {
  // Decrement cooldown first so a fresh spawn sets it to fireInterval.
  if (state.ship.fireCooldown > 0) {
    state.ship.fireCooldown = Math.max(0, state.ship.fireCooldown - dt);
  }

  // Move / age existing lasers.
  for (let i = 0; i < state.lasers.length; i++) {
    const laser = state.lasers[i];
    if (!laser || !laser.active) continue;
    laser.position.x += laser.velocity.x * dt;
    laser.position.y += laser.velocity.y * dt;
    laser.position.z += laser.velocity.z * dt;
    laser.life -= dt;
    if (laser.life <= 0 || laserHitsArena(laser.position, config.arena)) {
      laser.active = false;
      laser.life = 0;
    }
  }

  // Spawn from the first inactive slot at the nose.
  if (input.firing && state.ship.fireCooldown <= 0) {
    for (let i = 0; i < state.lasers.length; i++) {
      const laser = state.lasers[i];
      if (!laser || laser.active) continue;
      shipForward(state.scratch.tmpVec, state.ship);
      vec3Scale(state.scratch.tmpVec2, state.scratch.tmpVec, 2.0);
      vec3Add(laser.position, state.ship.position, state.scratch.tmpVec2);
      vec3Scale(laser.velocity, state.scratch.tmpVec, config.laserSpeed);
      laser.life = config.laserLife;
      laser.active = true;
      state.ship.fireCooldown = config.fireInterval;
      break;
    }
  }
}
