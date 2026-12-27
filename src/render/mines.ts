import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import { MINE_BOB_AMPLITUDE, mineCurrentRadius } from '../sim/mines';

export interface MineRenderer {
  sync: (state: SimState) => void;
}

// Pooled spiky wireframe mines: a faint dark icosahedron hull plus
// neon edges, with short spike cones on each vertex direction.
// Bob offset: base position + bobAxis * sin(bobPhase)
// * MINE_BOB_AMPLITUDE, the same effective center sim collisions use.
// Geometry is built at full size (config.mineRadius); each group is
// scaled by current/full radius so spawning mines grow in place.
export function createMineRenderer(scene: THREE.Scene, config: SimConfig): MineRenderer {
  const poolSize = config.minePoolSize;
  const radius = config.mineRadius;
  const hullMaterial = new THREE.MeshBasicMaterial({
    color: 0x1a0505,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xff2244, transparent: true, opacity: 0.95 });
  const spikeMaterial = new THREE.MeshBasicMaterial({ color: 0xff2244, transparent: true, opacity: 0.9 });

  const hullGeometry = new THREE.IcosahedronGeometry(radius, 0);
  const edgeGeometry = new THREE.EdgesGeometry(hullGeometry, 1);
  const spikeGeometry = new THREE.ConeGeometry(radius * 0.18, radius * 0.7, 6);
  spikeGeometry.translate(0, radius * 0.7 * 0.5 + radius * 0.55, 0); // base near hull surface, tip outward

  // Unit directions toward the 12 icosahedron vertices.
  const t = (1 + Math.sqrt(5)) / 2;
  const vertexDirs: readonly (readonly [number, number, number])[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const up = new THREE.Vector3(0, 1, 0);
  const spikeQuats = vertexDirs.map((d) => {
    const dir = new THREE.Vector3(d[0], d[1], d[2]).normalize();
    return new THREE.Quaternion().setFromUnitVectors(up, dir);
  });

  const groups: THREE.Group[] = [];
  for (let i = 0; i < poolSize; i++) {
    const group = new THREE.Group();
    const hull = new THREE.Mesh(hullGeometry, hullMaterial);
    hull.renderOrder = 0;
    group.add(hull);
    const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    edges.renderOrder = 1;
    group.add(edges);
    for (const quat of spikeQuats) {
      const spike = new THREE.Mesh(spikeGeometry, spikeMaterial);
      spike.quaternion.copy(quat);
      spike.renderOrder = 1;
      group.add(spike);
    }
    group.visible = false;
    scene.add(group);
    groups.push(group);
  }

  const scratch = new THREE.Vector3();
  const scratchAxis = new THREE.Vector3();

  return {
    sync(state: SimState): void {
      for (let i = 0; i < groups.length; i++) {
        const group = groups[i];
        const mine = state.mines[i];
        if (!group || !mine) continue;
        group.visible = mine.active;
        if (!mine.active) continue;
        scratch.set(mine.position.x, mine.position.y, mine.position.z);
        scratchAxis.set(mine.bobAxis.x, mine.bobAxis.y, mine.bobAxis.z);
        scratch.addScaledVector(scratchAxis, Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE);
        group.position.copy(scratch);
        const scale = radius > 0 ? mineCurrentRadius(mine, config) / radius : 1;
        group.scale.set(scale, scale, scale);
        // Slow tumble, phase-offset per pool slot so mines do not sync up.
        group.rotation.set(state.time * 0.5 + i * 1.7, state.time * 0.7 + i * 2.3, state.time * 0.3 + i * 0.9);
      }
    },
  };
}
