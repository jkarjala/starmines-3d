import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';

export interface ShieldRenderer {
  sync: (position: THREE.Vector3, state: SimState) => void;
}

// Spawn shield: a cyan-white additive sphere around the ship, visible
// only while state.ship.spawnShieldTimer > 0. Shimmers and pulses via
// state.time (which advances only through stepSim, so it freezes on
// pause), fades toward expiry, and flashes bright/larger on an absorbed
// hit (state.ship.shieldFlashTimer).
export function createShieldRenderer(scene: THREE.Scene, config: SimConfig): ShieldRenderer {
  const geometry = new THREE.SphereGeometry(config.spawnShieldRadius, 24, 18);
  const material = new THREE.MeshBasicMaterial({
    color: 0x88ffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  mesh.visible = false;
  scene.add(mesh);

  return {
    sync(position: THREE.Vector3, state: SimState): void {
      if (state.dying || state.gameOver || state.ship.spawnShieldTimer <= 0) {
        mesh.visible = false;
        return;
      }
      mesh.position.copy(position);

      const shimmer = Math.sin(state.time * 6);
      const baseShimmer = 0.12 + 0.16 * (shimmer * 0.5 + 0.5);
      const pulse = 1 + 0.03 * shimmer;

      let fadeOutFactor = 1;
      if (config.spawnShieldFadeDuration > 0 && state.ship.spawnShieldTimer <= config.spawnShieldFadeDuration) {
        fadeOutFactor = Math.max(0.35, state.ship.spawnShieldTimer / config.spawnShieldFadeDuration);
      }

      let flashFactor = 0;
      let flashOpacity = 0;
      if (state.ship.shieldFlashTimer > 0 && config.spawnShieldFlashDuration > 0) {
        flashFactor = Math.max(0, Math.min(1, state.ship.shieldFlashTimer / config.spawnShieldFlashDuration));
        flashOpacity = 0.25 + 0.6 * flashFactor;
      }

      material.opacity = Math.max(baseShimmer * fadeOutFactor, flashOpacity);
      const scale = pulse * (1 + 0.12 * flashFactor);
      mesh.scale.set(scale, scale, scale);
      mesh.visible = true;
    },
  };
}
