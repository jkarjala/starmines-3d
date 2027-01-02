import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';

export interface ShieldRenderer {
  sync: (position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState) => void;
}

// Spawn shield: a cyan-white wireframe ellipsoid around the ship, visible
// only while state.ship.spawnShieldTimer > 0. The ellipsoid is flattened
// along the ship-local Y axis (geometry-baked via spawnShieldYScale) and
// follows the ship's orientation, over a faint additive fill. Shimmers
// and pulses via state.time (which advances only through stepSim, so it
// freezes on pause), fades toward expiry, and flashes bright/larger on
// an absorbed hit (state.ship.shieldFlashTimer).
export function createShieldRenderer(scene: THREE.Scene, config: SimConfig): ShieldRenderer {
  const geometry = new THREE.SphereGeometry(config.spawnShieldRadius, 16, 12);
  geometry.scale(1, config.spawnShieldYScale, 1);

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

  const wireMaterial = new THREE.LineBasicMaterial({
    color: 0x88ffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const wire = new THREE.LineSegments(new THREE.WireframeGeometry(geometry), wireMaterial);
  wire.frustumCulled = false;
  wire.renderOrder = 9;
  wire.visible = false;
  scene.add(wire);

  return {
    sync(position: THREE.Vector3, orientation: THREE.Quaternion, state: SimState): void {
      if (state.dying || state.gameOver || state.ship.spawnShieldTimer <= 0) {
        mesh.visible = false;
        wire.visible = false;
        return;
      }
      mesh.position.copy(position);
      mesh.quaternion.copy(orientation);
      wire.position.copy(position);
      wire.quaternion.copy(orientation);

      const shimmer = Math.sin(state.time * 6);
      const shimmerUnit = shimmer * 0.5 + 0.5;
      const pulse = 1 + 0.03 * shimmer;

      let fadeOutFactor = 1;
      if (config.spawnShieldFadeDuration > 0 && state.ship.spawnShieldTimer <= config.spawnShieldFadeDuration) {
        fadeOutFactor = Math.max(0.35, state.ship.spawnShieldTimer / config.spawnShieldFadeDuration);
      }

      let flashFactor = 0;
      if (state.ship.shieldFlashTimer > 0 && config.spawnShieldFlashDuration > 0) {
        flashFactor = Math.max(0, Math.min(1, state.ship.shieldFlashTimer / config.spawnShieldFlashDuration));
      }

      const wireIdle = 0.35 + 0.25 * shimmerUnit;
      const wireFlash = state.ship.shieldFlashTimer > 0 ? 0.5 + 0.45 * flashFactor : 0;
      wireMaterial.opacity = Math.max(wireIdle, wireFlash) * fadeOutFactor;

      const fillIdle = 0.03 + 0.03 * shimmerUnit;
      const fillFlash = state.ship.shieldFlashTimer > 0 ? 0.12 + 0.18 * flashFactor : 0;
      material.opacity = Math.max(fillIdle, fillFlash) * fadeOutFactor;

      const scale = pulse * (1 + 0.12 * flashFactor);
      mesh.scale.set(scale, scale, scale);
      wire.scale.set(scale, scale, scale);
      mesh.visible = true;
      wire.visible = true;
    },
  };
}
