import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

export interface PickupRenderer {
  sync: (state: SimState, shipPos: THREE.Vector3, input: InputState) => void;
}

// Pooled Pickup Pods: a wireframe octahedron shell plus a solid inner
// octahedron, coloured by reward (green repair / cyan shell + magenta
// inner overcharge). Blinks in the final pickupBlinkDuration seconds.
// A faint tether line links the ship to any pod currently being
// magnet-pulled.
export function createPickupRenderer(scene: THREE.Scene, config: SimConfig): PickupRenderer {
  const poolSize = config.pickupPoolSize;
  const radius = config.pickupRadius;
  const shellGeometry = new THREE.OctahedronGeometry(radius, 0);
  const shellEdges = new THREE.EdgesGeometry(shellGeometry, 1);
  const innerGeometry = new THREE.OctahedronGeometry(radius * 0.55, 0);

  interface Slot {
    group: THREE.Group;
    shellMaterial: THREE.LineBasicMaterial;
    innerMaterial: THREE.MeshBasicMaterial;
    tether: THREE.Line;
    tetherMaterial: THREE.LineBasicMaterial;
    tetherPositions: Float32Array;
  }
  const slots: Slot[] = [];
  for (let i = 0; i < poolSize; i++) {
    const group = new THREE.Group();
    const shellMaterial = new THREE.LineBasicMaterial({ color: 0x00ff66, transparent: true, opacity: 0.95 });
    const shell = new THREE.LineSegments(shellEdges, shellMaterial);
    shell.renderOrder = 1;
    group.add(shell);
    const innerMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ff66,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeometry, innerMaterial);
    inner.renderOrder = 0;
    group.add(inner);
    group.visible = false;
    scene.add(group);

    const tetherPositions = new Float32Array(6);
    const tetherGeometry = new THREE.BufferGeometry();
    tetherGeometry.setAttribute('position', new THREE.BufferAttribute(tetherPositions, 3));
    const tetherMaterial = new THREE.LineBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.35, depthTest: false });
    const tether = new THREE.Line(tetherGeometry, tetherMaterial);
    tether.visible = false;
    tether.renderOrder = 2;
    tether.frustumCulled = false;
    scene.add(tether);
    slots.push({ group, shellMaterial, innerMaterial, tether, tetherMaterial, tetherPositions });
  }

  return {
    sync(state: SimState, shipPos: THREE.Vector3, input: InputState): void {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const pod = state.pickups[i];
        if (!slot || !pod) continue;
        slot.group.visible = pod.active;
        slot.tether.visible = false;
        if (!pod.active) continue;
        slot.group.position.set(pod.position.x, pod.position.y, pod.position.z);
        slot.group.rotation.set(state.time * 1.2 + i * 1.3, state.time * 1.6 + i * 2.1, 0);
        const shellColor = pod.reward === 'repair' ? 0x00ff66 : 0x00ffff;
        const innerColor = pod.reward === 'repair' ? 0x00ff66 : 0xff00ff;
        slot.shellMaterial.color.setHex(shellColor);
        slot.innerMaterial.color.setHex(innerColor);
        const blinking = pod.age > config.pickupLifetime - config.pickupBlinkDuration;
        const blink = blinking ? (Math.floor(state.time * 5) % 2 === 0 ? 1 : 0.2) : 1;
        slot.shellMaterial.opacity = 0.95 * blink;
        slot.innerMaterial.opacity = 0.6 * blink;
        slot.tetherMaterial.color.setHex(shellColor);
        if (pod.pulling && input.locked && !state.dying && !state.gameOver) {
          slot.tetherPositions[0] = shipPos.x;
          slot.tetherPositions[1] = shipPos.y;
          slot.tetherPositions[2] = shipPos.z;
          slot.tetherPositions[3] = pod.position.x;
          slot.tetherPositions[4] = pod.position.y;
          slot.tetherPositions[5] = pod.position.z;
          const attr = slot.tether.geometry.getAttribute('position');
          if (attr) attr.needsUpdate = true;
          slot.tether.visible = true;
        }
      }
    },
  };
}
