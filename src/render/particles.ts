import * as THREE from 'three';
import type { SimState } from '../sim/game';

export interface ParticleRenderer {
  sync: (state: SimState, frameDt: number) => void;
}

const MINE_BURST = 28;
const SHIP_BURST = 90;
const DRAG = 1.2; // exponential velocity damping (1/s)

// Fire palette: white-hot core, yellow, orange, red.
const PALETTE: readonly (readonly [number, number, number])[] = [
  [1.0, 0.95, 0.85],
  [1.0, 0.8, 0.3],
  [1.0, 0.45, 0.1],
  [0.9, 0.15, 0.1],
];

// Pooled additive point particles. Consumes one-shot explosion events
// from the sim (state.explosions) and spawns a burst per event: small
// for mines, large for ship hits. No allocations in sync.
export function createParticleRenderer(scene: THREE.Scene, maxParticles = 512): ParticleRenderer {
  const positions = new Float32Array(maxParticles * 3);
  const colors = new Float32Array(maxParticles * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setDrawRange(0, 0);
  const material = new THREE.PointsMaterial({
    size: 0.4,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 9;
  scene.add(points);

  // Preallocated particle pool (parallel arrays).
  const px = new Float32Array(maxParticles);
  const py = new Float32Array(maxParticles);
  const pz = new Float32Array(maxParticles);
  const vx = new Float32Array(maxParticles);
  const vy = new Float32Array(maxParticles);
  const vz = new Float32Array(maxParticles);
  const life = new Float32Array(maxParticles);
  const maxLife = new Float32Array(maxParticles);
  const baseR = new Float32Array(maxParticles);
  const baseG = new Float32Array(maxParticles);
  const baseB = new Float32Array(maxParticles);
  const active = new Uint8Array(maxParticles);

  function spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    speedMin: number,
    speedMax: number,
    lifeMin: number,
    lifeMax: number,
  ): void {
    let spawned = 0;
    for (let i = 0; i < maxParticles && spawned < count; i++) {
      if (active[i]) continue;
      active[i] = 1;
      // Random unit direction (rejection on near-zero sample).
      let dx = 0;
      let dy = 0;
      let dz = 0;
      for (let attempt = 0; attempt < 8; attempt++) {
        dx = Math.random() * 2 - 1;
        dy = Math.random() * 2 - 1;
        dz = Math.random() * 2 - 1;
        if (dx * dx + dy * dy + dz * dz >= 1e-6) break;
      }
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const speed = speedMin + Math.random() * (speedMax - speedMin);
      px[i] = x;
      py[i] = y;
      pz[i] = z;
      vx[i] = (dx / len) * speed;
      vy[i] = (dy / len) * speed;
      vz[i] = (dz / len) * speed;
      maxLife[i] = lifeMin + Math.random() * (lifeMax - lifeMin);
      life[i] = maxLife[i];
      const c = PALETTE[Math.floor(Math.random() * PALETTE.length)] ?? PALETTE[2];
      baseR[i] = c[0];
      baseG[i] = c[1];
      baseB[i] = c[2];
      spawned++;
    }
  }

  return {
    sync(state: SimState, frameDt: number): void {
      for (let i = 0; i < state.explosions.length; i++) {
        const event = state.explosions[i];
        if (!event || !event.active) continue;
        event.active = false; // consume
        if (event.kind === 'ship') {
          spawnBurst(event.position.x, event.position.y, event.position.z, SHIP_BURST, 8, 24, 0.8, 1.5);
        } else {
          spawnBurst(event.position.x, event.position.y, event.position.z, MINE_BURST, 5, 13, 0.45, 0.9);
        }
      }

      const drag = Math.exp(-DRAG * frameDt);
      let write = 0;
      for (let i = 0; i < maxParticles; i++) {
        if (!active[i]) continue;
        life[i] -= frameDt;
        if (life[i] <= 0) {
          active[i] = 0;
          continue;
        }
        vx[i] *= drag;
        vy[i] *= drag;
        vz[i] *= drag;
        px[i] += vx[i] * frameDt;
        py[i] += vy[i] * frameDt;
        pz[i] += vz[i] * frameDt;
        const fade = life[i] / maxLife[i];
        positions[write * 3] = px[i];
        positions[write * 3 + 1] = py[i];
        positions[write * 3 + 2] = pz[i];
        colors[write * 3] = baseR[i] * fade;
        colors[write * 3 + 1] = baseG[i] * fade;
        colors[write * 3 + 2] = baseB[i] * fade;
        write++;
      }
      geometry.setDrawRange(0, write);
      const posAttr = geometry.attributes.position;
      if (posAttr) posAttr.needsUpdate = true;
      const colAttr = geometry.attributes.color;
      if (colAttr) colAttr.needsUpdate = true;
    },
  };
}
