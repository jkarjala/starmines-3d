import type { SimConfig } from './config';
import type { InputState } from './input';
import type { SimState } from './game';
import { laserHitsArena, recordLaserImpact } from './arena';
import { shipForward, shipRight } from './ship';
import { vec3Add, vec3Copy, vec3Normalize, vec3Scale, vec3Sub } from './vec3';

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

// dual (debug "#debug=dual"): twin bolts at the overcharge rate
// permanently, independent of overchargeTimer.
export function updateLasers(
  state: SimState,
  input: InputState,
  dt: number,
  config: SimConfig,
  dual = false,
  suppressFire = false,
): void {
  // Decrement cooldown first so a fresh spawn sets it to fireInterval.
  if (state.ship.fireCooldown > 0) {
    state.ship.fireCooldown = Math.max(0, state.ship.fireCooldown - dt);
  }

  // Move / age existing lasers.
  for (let i = 0; i < state.lasers.length; i++) {
    const laser = state.lasers[i];
    if (!laser || !laser.active) continue;
    state.scratch.tmpVec.x = laser.position.x;
    state.scratch.tmpVec.y = laser.position.y;
    state.scratch.tmpVec.z = laser.position.z;
    laser.position.x += laser.velocity.x * dt;
    laser.position.y += laser.velocity.y * dt;
    laser.position.z += laser.velocity.z * dt;
    laser.life -= dt;
    const hitArena = laserHitsArena(laser.position, config.arena);
    if (laser.life <= 0 || hitArena) {
      if (hitArena) {
        recordLaserImpact(state.scratch.tmpVec, laser.position, config.arena, state.faces);
      }
      laser.active = false;
      laser.life = 0;
    }
  }

  // Spawn from the first inactive slot at the nose, travelling along
  // the gimbal aim direction (input.aimDir, computed in main.ts from
  // the chase-camera ray and clamped to a 35° cone of ship forward)
  // instead of ship forward, so bolts converge on the HUD reticle.
  // Falls back to ship forward if aimDir is degenerate.
  if (!suppressFire && input.firing && state.ship.fireCooldown <= 0) {
    const overcharge = state.overchargeTimer > 0 || dual;
    const interval = overcharge ? config.fireInterval / 2 : config.fireInterval;
    const maxInFlight = overcharge
      ? config.maxOverchargeLasersInFlight
      : config.maxLasersInFlight;
    // Count after the movement/despawn pass above, so shots that expired
    // or hit the arena this tick free their slot immediately. A blocked
    // shot leaves fireCooldown at 0 so firing resumes as soon as a slot
    // frees, without consuming the cooldown.
    let activeCount = 0;
    for (let i = 0; i < state.lasers.length; i++) {
      if (state.lasers[i]?.active) activeCount++;
    }
    if (activeCount < maxInFlight && overcharge) {
      // Twin bolts spawn offset along ship-right, but each is aimed
      // from its own spawn position at input.aimTargetPoint, so both
      // converge on the reticle target instead of diverging past it.
      shipRight(state.scratch.ship.right, state.ship);
      shipForward(state.scratch.ship.accel, state.ship);
      // Nose (ship.position + forward * 2) into tmpVec.
      vec3Scale(state.scratch.tmpVec, state.scratch.ship.accel, 2.0);
      vec3Add(state.scratch.tmpVec, state.ship.position, state.scratch.tmpVec);
      // Fallback direction when the aim point is degenerate.
      if (!vec3Normalize(state.scratch.tmpVec2, input.aimDir)) {
        vec3Copy(state.scratch.tmpVec2, state.scratch.ship.accel);
      }
      let spawned = false;
      for (const side of [-1, 1]) {
        // Twin volley: spawn only as many bolts as fit under the cap,
        // so a volley at 9 in flight spawns one bolt, not two.
        if (activeCount >= maxInFlight) break;
        let laser: Laser | undefined;
        for (let i = 0; i < state.lasers.length; i++) {
          const candidate = state.lasers[i];
          if (candidate && !candidate.active) {
            laser = candidate;
            break;
          }
        }
        if (!laser) break;
        laser.position.x = state.scratch.tmpVec.x + state.scratch.ship.right.x * side * config.overchargeBoltOffset;
        laser.position.y = state.scratch.tmpVec.y + state.scratch.ship.right.y * side * config.overchargeBoltOffset;
        laser.position.z = state.scratch.tmpVec.z + state.scratch.ship.right.z * side * config.overchargeBoltOffset;
        vec3Sub(state.scratch.ship.tmpVec, input.aimTargetPoint, laser.position);
        if (!vec3Normalize(state.scratch.ship.tmpVec, state.scratch.ship.tmpVec)) {
          vec3Copy(state.scratch.ship.tmpVec, state.scratch.tmpVec2);
        }
        vec3Scale(laser.velocity, state.scratch.ship.tmpVec, config.laserSpeed);
        laser.life = config.laserLife;
        laser.active = true;
        activeCount++;
        spawned = true;
      }
      if (spawned) {
        state.ship.fireCooldown = interval;
        state.flags.laserFired = true;
      }
    } else if (activeCount < maxInFlight) {
      for (let i = 0; i < state.lasers.length; i++) {
        const laser = state.lasers[i];
        if (!laser || laser.active) continue;
        shipForward(state.scratch.tmpVec, state.ship);
        vec3Scale(state.scratch.tmpVec2, state.scratch.tmpVec, 2.0);
        vec3Add(laser.position, state.ship.position, state.scratch.tmpVec2);
        if (!vec3Normalize(state.scratch.tmpVec2, input.aimDir)) {
          vec3Copy(state.scratch.tmpVec2, state.scratch.tmpVec);
        }
        vec3Scale(laser.velocity, state.scratch.tmpVec2, config.laserSpeed);
        laser.life = config.laserLife;
        laser.active = true;
        state.ship.fireCooldown = interval;
        state.flags.laserFired = true;
        break;
      }
    }
  }
}
