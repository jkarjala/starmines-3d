import * as THREE from 'three';
import type { SimState } from '../sim/game';

export interface ParticleRenderer {
  sync: (state: SimState, frameDt: number) => void;
}

const MINE_BURST = 28;
const HUNTER_BURST = 48;
const SHIP_BURST = 90;
const BOSS_BURST = 90;
const DRAG = 1.2; // exponential velocity damping (1/s)
const TWO_PI = Math.PI * 2;

// Cooling gradient by age fraction (0 = spawn, 1 = death): white-hot,
// then yellow, orange, red, cooling to near-black so the burst fades
// out instead of popping off at full red.
const FIRE_STOPS: readonly (readonly [number, number, number])[] = [
  [1.0, 1.0, 1.0], // white
  [1.0, 0.85, 0.2], // yellow
  [1.0, 0.45, 0.1], // orange
  [0.9, 0.15, 0.1], // red
  [0.3, 0.02, 0.01], // cooled dark red
];

// Pooled additive triangle particles. Consumes one-shot explosion events
// from the sim (state.explosions) and spawns a burst per event: small
// for mines, large for ship hits. Each particle is a camera-facing
// triangle that spins in the screen plane, starts white and cools
// through yellow/orange to red (shrinking with life), and inherits the
// exploding object's velocity from the event. No allocations in sync.
export function createParticleRenderer(
  scene: THREE.Scene,
  camera: THREE.Camera,
  maxParticles = 512,
): ParticleRenderer {
  // 3 vertices per particle.
  const positions = new Float32Array(maxParticles * 9);
  const colors = new Float32Array(maxParticles * 9);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setDrawRange(0, 0);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  scene.add(mesh);

  // Preallocated particle pool (parallel arrays).
  const px = new Float32Array(maxParticles);
  const py = new Float32Array(maxParticles);
  const pz = new Float32Array(maxParticles);
  const vx = new Float32Array(maxParticles);
  const vy = new Float32Array(maxParticles);
  const vz = new Float32Array(maxParticles);
  const life = new Float32Array(maxParticles);
  const maxLife = new Float32Array(maxParticles);
  const triSize = new Float32Array(maxParticles);
  const spin = new Float32Array(maxParticles);
  const spinVel = new Float32Array(maxParticles);
  const active = new Uint8Array(maxParticles);

  function spawnBurst(
    x: number,
    y: number,
    z: number,
    baseVx: number,
    baseVy: number,
    baseVz: number,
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
      // Random burst direction/speed plus the exploding object's
      // velocity, so the debris drifts with the source.
      vx[i] = (dx / len) * speed + baseVx;
      vy[i] = (dy / len) * speed + baseVy;
      vz[i] = (dz / len) * speed + baseVz;
      maxLife[i] = lifeMin + Math.random() * (lifeMax - lifeMin);
      life[i] = maxLife[i];
      triSize[i] = 0.25 + Math.random() * 0.3;
      spin[i] = Math.random() * TWO_PI;
      spinVel[i] = (Math.random() * 2 - 1) * 6;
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
          spawnBurst(event.position.x, event.position.y, event.position.z, event.velocity.x, event.velocity.y, event.velocity.z, SHIP_BURST, 8, 24, 0.8, 1.5);
        } else if (event.kind === 'boss') {
          spawnBurst(event.position.x, event.position.y, event.position.z, event.velocity.x, event.velocity.y, event.velocity.z, BOSS_BURST, 8, 24, 0.8, 1.5);
        } else if (event.kind === 'hunter') {
          spawnBurst(event.position.x, event.position.y, event.position.z, event.velocity.x, event.velocity.y, event.velocity.z, HUNTER_BURST, 6, 18, 0.6, 1.2);
        } else {
          spawnBurst(event.position.x, event.position.y, event.position.z, event.velocity.x, event.velocity.y, event.velocity.z, MINE_BURST, 5, 13, 0.45, 0.9);
        }
      }

      // Camera right/up from the updated world matrix, so each triangle
      // billboards to face the viewer. chaseCamera.update() only sets
      // position/quaternion, so refresh the matrix here.
      camera.updateMatrixWorld();
      const e = camera.matrixWorld.elements;
      const rx = e[0];
      const ry = e[1];
      const rz = e[2];
      const ux = e[4];
      const uy = e[5];
      const uz = e[6];

      const drag = Math.exp(-DRAG * frameDt);
      let write = 0; // vertex index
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
        spin[i] += spinVel[i] * frameDt;
        const fade = life[i] / maxLife[i];
        const radius = triSize[i] * (0.3 + 0.7 * fade);
        // Interpolate the cooling gradient by age (1 - fade): white at
        // spawn, through yellow and orange, to red as life runs out.
        const scaled = (1 - fade) * (FIRE_STOPS.length - 1);
        const stopIndex = Math.min(Math.floor(scaled), FIRE_STOPS.length - 2);
        const frac = scaled - stopIndex;
        const from = FIRE_STOPS[stopIndex] ?? FIRE_STOPS[0];
        const to = FIRE_STOPS[stopIndex + 1] ?? from;
        const cr = from[0] + (to[0] - from[0]) * frac;
        const cg = from[1] + (to[1] - from[1]) * frac;
        const cb = from[2] + (to[2] - from[2]) * frac;
        for (let k = 0; k < 3; k++) {
          const angle = spin[i] + (k * TWO_PI) / 3;
          const cos = Math.cos(angle) * radius;
          const sin = Math.sin(angle) * radius;
          positions[write * 3] = px[i] + rx * cos + ux * sin;
          positions[write * 3 + 1] = py[i] + ry * cos + uy * sin;
          positions[write * 3 + 2] = pz[i] + rz * cos + uz * sin;
          colors[write * 3] = cr;
          colors[write * 3 + 1] = cg;
          colors[write * 3 + 2] = cb;
          write++;
        }
      }
      geometry.setDrawRange(0, write);
      const posAttr = geometry.attributes.position;
      if (posAttr) posAttr.needsUpdate = true;
      const colAttr = geometry.attributes.color;
      if (colAttr) colAttr.needsUpdate = true;
    },
  };
}
