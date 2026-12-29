import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import { enemyCurrentRadius } from '../sim/enemies';

// Previous-tick poses for render interpolation, snapshotted by main.ts
// before each sim step (same pattern as the laser renderer).
export interface EnemyPrevPose {
  positions: readonly THREE.Vector3[];
  active: readonly boolean[];
  quats: readonly THREE.Quaternion[];
}

export interface EnemyBoltPrevPose {
  positions: readonly THREE.Vector3[];
  active: readonly boolean[];
}

export interface EnemyRenderer {
  sync: (
    state: SimState,
    prevEnemies: EnemyPrevPose,
    prevBolts: EnemyBoltPrevPose,
    alpha: number,
  ) => void;
}

const SKIRMISHER_COLOR = 0xff8800;
const LANCER_COLOR = 0xff00ff;
const BOLT_COLOR = 0xff44ff;

// Pooled hunter wireframes: a faint dark octahedron hull plus neon
// edges and spike cones on the six axis directions, built at each
// kind's radius. Skirmishers (orange) and lancers (magenta) use
// parallel group arrays toggled per enemy, mirroring the mine
// renderer's normal/gold split. Enemy bolts are pooled neon boxes
// oriented along their velocity. Positions and orientations are
// interpolated between sim ticks by `alpha` (accumulator / dt,
// clamped to [0, 1]); a slot inactive in the previous tick renders
// at its current pose.
export function createEnemyRenderer(scene: THREE.Scene, config: SimConfig): EnemyRenderer {
  function buildKindGroups(color: number, radius: number): THREE.Group[] {
    const hullMaterial = new THREE.MeshBasicMaterial({
      color: 0x1a051a,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const edgeMaterial = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const spikeMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
    const hullGeometry = new THREE.OctahedronGeometry(radius, 0);
    const edgeGeometry = new THREE.EdgesGeometry(hullGeometry, 1);
    const spikeGeometry = new THREE.ConeGeometry(radius * 0.18, radius * 0.7, 6);
    spikeGeometry.translate(0, radius * 0.7 * 0.5 + radius * 0.55, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const dirs: readonly (readonly [number, number, number])[] = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    ];
    const spikeQuats = dirs.map((d) => new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(d[0], d[1], d[2])));
    const groups: THREE.Group[] = [];
    for (let i = 0; i < config.enemyPoolSize; i++) {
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
    return groups;
  }

  const skirmisherGroups = buildKindGroups(SKIRMISHER_COLOR, config.skirmisherRadius);
  const lancerGroups = buildKindGroups(LANCER_COLOR, config.lancerRadius);

  const boltGeometry = new THREE.BoxGeometry(0.14, 0.14, 1.2);
  const boltMaterial = new THREE.MeshBasicMaterial({ color: BOLT_COLOR });
  const boltMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < config.enemyBoltPoolSize; i++) {
    const mesh = new THREE.Mesh(boltGeometry, boltMaterial);
    mesh.visible = false;
    scene.add(mesh);
    boltMeshes.push(mesh);
  }

  const scratchPos = new THREE.Vector3();
  const scratchCurrentPos = new THREE.Vector3();
  const scratchCurrentQuat = new THREE.Quaternion();
  const scratchDir = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);

  return {
    sync(state: SimState, prevEnemies: EnemyPrevPose, prevBolts: EnemyBoltPrevPose, alpha: number): void {
      const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
      for (let i = 0; i < skirmisherGroups.length; i++) {
        const skirmisherGroup = skirmisherGroups[i];
        const lancerGroup = lancerGroups[i];
        const enemy = state.enemies[i];
        if (!skirmisherGroup || !lancerGroup || !enemy) continue;
        const isSkirmisher = enemy.kind === 'skirmisher';
        skirmisherGroup.visible = enemy.active && isSkirmisher;
        lancerGroup.visible = enemy.active && !isSkirmisher;
        if (!enemy.active) continue;
        const prev = prevEnemies.positions[i];
        const prevActive = prevEnemies.active[i] ?? false;
        scratchCurrentPos.set(enemy.position.x, enemy.position.y, enemy.position.z);
        if (prev && prevActive) {
          scratchPos.lerpVectors(prev, scratchCurrentPos, t);
        } else {
          scratchPos.copy(scratchCurrentPos);
        }
        scratchCurrentQuat.set(enemy.orientation.x, enemy.orientation.y, enemy.orientation.z, enemy.orientation.w);
        const prevQuat = prevEnemies.quats[i];
        if (prevQuat && prevActive) {
          scratchQuat.slerpQuaternions(prevQuat, scratchCurrentQuat, t);
        } else {
          scratchQuat.copy(scratchCurrentQuat);
        }
        const group = isSkirmisher ? skirmisherGroup : lancerGroup;
        group.position.copy(scratchPos);
        group.quaternion.copy(scratchQuat);
        const kindRadius = isSkirmisher ? config.skirmisherRadius : config.lancerRadius;
        const scale = kindRadius > 0 ? enemyCurrentRadius(enemy, config) / kindRadius : 1;
        group.scale.set(scale, scale, scale);
      }
      for (let i = 0; i < boltMeshes.length; i++) {
        const mesh = boltMeshes[i];
        const bolt = state.enemyBolts[i];
        if (!mesh || !bolt) continue;
        mesh.visible = bolt.active;
        if (!bolt.active) continue;
        const prev = prevBolts.positions[i];
        const prevActive = prevBolts.active[i] ?? false;
        scratchCurrentPos.set(bolt.position.x, bolt.position.y, bolt.position.z);
        if (prev && prevActive) {
          scratchPos.lerpVectors(prev, scratchCurrentPos, t);
        } else {
          scratchPos.copy(scratchCurrentPos);
        }
        mesh.position.copy(scratchPos);
        scratchDir.set(bolt.velocity.x, bolt.velocity.y, bolt.velocity.z);
        if (scratchDir.lengthSq() > 1e-9) {
          scratchDir.normalize();
          scratchQuat.setFromUnitVectors(zAxis, scratchDir);
          mesh.quaternion.copy(scratchQuat);
        }
      }
    },
  };
}
