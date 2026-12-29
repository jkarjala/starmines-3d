import { collideArenaSphere } from './arena';
import { overchargeDurationForCount } from './config';
import type { SimConfig } from './config';
import type { SimState } from './game';
import type { Vec3 } from './vec3';

export type PickupReward = 'repair' | 'overcharge';

export interface Pickup {
  active: boolean;
  position: Vec3;
  velocity: Vec3;
  reward: PickupReward;
  age: number;
  pulling: boolean;
}

export const PICKUP_HIT_RADIUS_SCALE = 1.25;

export function createPickups(poolSize: number): Pickup[] {
  const pickups: Pickup[] = [];
  for (let i = 0; i < poolSize; i++) {
    pickups.push({
      active: false,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      reward: 'overcharge',
      age: 0,
      pulling: false,
    });
  }
  return pickups;
}

export function spawnPickup(state: SimState, position: Vec3, velocity: Vec3, reward: PickupReward): Pickup | null {
  let slot: Pickup | undefined;
  let oldest: Pickup | undefined;
  for (const pod of state.pickups) {
    if (!pod.active) {
      slot = pod;
      break;
    }
    if (!oldest || pod.age > oldest.age) oldest = pod;
  }
  const target = slot ?? oldest;
  if (!target) return null;
  target.active = true;
  target.position.x = position.x;
  target.position.y = position.y;
  target.position.z = position.z;
  target.velocity.x = velocity.x;
  target.velocity.y = velocity.y;
  target.velocity.z = velocity.z;
  target.reward = reward;
  target.age = 0;
  target.pulling = false;
  return target;
}

export function collectPickup(state: SimState, config: SimConfig, pod: Pickup, viaLaser: boolean): void {
  pod.active = false;
  pod.pulling = false;
  state.flags.pickupCollected = pod.reward;
  state.flags.pickupViaLaser = viaLaser;
  state.lastPickupReward = pod.reward;
  state.lastPickupTime = state.time;
  if (pod.reward === 'repair') {
    if (state.hull < config.startHull) {
      state.hull += 1;
      state.lastPickupFullHullBonus = false;
    } else {
      const bonus = config.pickupRepairScore * 2;
      state.score += viaLaser ? Math.floor(bonus / 2) : bonus;
      state.lastPickupFullHullBonus = true;
    }
  } else {
    if (!viaLaser) state.overchargePickups += 1;
    state.overchargeTimer = overchargeDurationForCount(config, state.overchargePickups);
    state.lastPickupFullHullBonus = false;
    state.score += viaLaser ? Math.floor(config.pickupOverchargeScore / 2) : config.pickupOverchargeScore;
  }
}

export function updatePickups(state: SimState, dt: number, config: SimConfig): void {
  const rangeSq = config.pickupMagnetRange * config.pickupMagnetRange;
  const contactSq = (config.arena.shipRadius + config.pickupRadius) * (config.arena.shipRadius + config.pickupRadius);
  for (const pod of state.pickups) {
    if (!pod.active) continue;
    pod.age += dt;
    if (pod.age >= config.pickupLifetime) {
      pod.active = false;
      pod.pulling = false;
      continue;
    }
    if (!state.dying) {
      const dx = state.ship.position.x - pod.position.x;
      const dy = state.ship.position.y - pod.position.y;
      const dz = state.ship.position.z - pod.position.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      // Once tethered (pulling), reel in even if the ship leaves
      // capture range; only expiry, collection, or dying releases it.
      if (distSq <= rangeSq || pod.pulling) {
        pod.pulling = true;
        const dist = Math.sqrt(distSq);
        if (dist > 1e-9) {
          const accel = config.pickupMagnetAccel * dt / dist;
          pod.velocity.x += dx * accel;
          pod.velocity.y += dy * accel;
          pod.velocity.z += dz * accel;
        }
        const damp = Math.exp(-config.pickupMagnetDamping * dt);
        pod.velocity.x *= damp;
        pod.velocity.y *= damp;
        pod.velocity.z *= damp;
      }
    } else {
      pod.pulling = false;
    }
    pod.position.x += pod.velocity.x * dt;
    pod.position.y += pod.velocity.y * dt;
    pod.position.z += pod.velocity.z * dt;
    collideArenaSphere(pod.position, pod.velocity, config.pickupRadius, config.arena, state.faces);
    if (!state.dying) {
      const dx = state.ship.position.x - pod.position.x;
      const dy = state.ship.position.y - pod.position.y;
      const dz = state.ship.position.z - pod.position.z;
      if (dx * dx + dy * dy + dz * dz <= contactSq) {
        collectPickup(state, config, pod, false);
      }
    }
  }
}

export function checkLaserPodCollisions(state: SimState, config: SimConfig): void {
  const hitRadius = config.pickupRadius * PICKUP_HIT_RADIUS_SCALE;
  const hitSq = hitRadius * hitRadius;
  for (const laser of state.lasers) {
    if (!laser.active) continue;
    for (const pod of state.pickups) {
      if (!pod.active) continue;
      const dx = laser.position.x - pod.position.x;
      const dy = laser.position.y - pod.position.y;
      const dz = laser.position.z - pod.position.z;
      if (dx * dx + dy * dy + dz * dz < hitSq) {
        laser.active = false;
        collectPickup(state, config, pod, true);
        break;
      }
    }
  }
}
