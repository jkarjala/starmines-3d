import * as THREE from 'three';
import { bossCurrentScale, bossMineCurrentRadius } from '../sim/boss';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';

export interface BossRenderer {
  sync: (state: SimState) => void;
}

// Boss sphere plus a pool of spiky wireframe mines that orbit it and
// fly at the ship when launched. The sphere is a faint dark hull with
// an orange wireframe, scaled by bossCurrentScale (growth plus the
// shrink/expand phase). An inner core sphere sits at its centre:
// orange normally, white while the boss is enraged. Mines are icosahedron hulls with red edges
// and six axis spikes, built at config.bossMineRadius and scaled by
// bossMineCurrentRadius / bossMineRadius (growth only). No prev-pose
// interpolation: positions come straight from the sim each frame.
export function createBossRenderer(scene: THREE.Scene, config: SimConfig): BossRenderer {
  const radius = config.bossRadius;
  const hullMaterial = new THREE.MeshBasicMaterial({
    color: 0x1a051a,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const wireMaterial = new THREE.LineBasicMaterial({ color: 0xff8800, transparent: true, opacity: 0.95 });
  const sphereGeometry = new THREE.SphereGeometry(radius, 24, 18);
  const wireGeometry = new THREE.WireframeGeometry(sphereGeometry);
  // Inner core: orange normally, white (0xffffff) while enraged.
  const coreMaterial = new THREE.MeshBasicMaterial({
    color: 0xff8800,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const coreGeometry = new THREE.SphereGeometry(radius * 0.35, 20, 14);

  const bossGroup = new THREE.Group();
  const hull = new THREE.Mesh(sphereGeometry, hullMaterial);
  hull.renderOrder = 0;
  bossGroup.add(hull);
  const core = new THREE.Mesh(coreGeometry, coreMaterial);
  core.renderOrder = 1;
  bossGroup.add(core);
  const wire = new THREE.LineSegments(wireGeometry, wireMaterial);
  wire.renderOrder = 2;
  bossGroup.add(wire);
  bossGroup.visible = false;
  scene.add(bossGroup);

  const mineRadius = config.bossMineRadius;
  const mineHullMaterial = new THREE.MeshBasicMaterial({
    color: 0x1a0505,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mineEdgeMaterial = new THREE.LineBasicMaterial({ color: 0xff2244, transparent: true, opacity: 0.95 });
  const mineSpikeMaterial = new THREE.MeshBasicMaterial({ color: 0xff2244, transparent: true, opacity: 0.9 });
  const mineHullGeometry = new THREE.IcosahedronGeometry(mineRadius, 0);
  const mineEdgeGeometry = new THREE.EdgesGeometry(mineHullGeometry, 1);
  const mineSpikeGeometry = new THREE.ConeGeometry(mineRadius * 0.18, mineRadius * 0.7, 6);
  mineSpikeGeometry.translate(0, mineRadius * 0.7 * 0.5 + mineRadius * 0.55, 0);

  const up = new THREE.Vector3(0, 1, 0);
  const axisDirs: readonly (readonly [number, number, number])[] = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  ];
  const spikeQuats = axisDirs.map((d) => {
    const dir = new THREE.Vector3(d[0], d[1], d[2]).normalize();
    return new THREE.Quaternion().setFromUnitVectors(up, dir);
  });

  const mineGroups: THREE.Group[] = [];
  for (let i = 0; i < config.bossMaxMines; i++) {
    const group = new THREE.Group();
    const mineHull = new THREE.Mesh(mineHullGeometry, mineHullMaterial);
    mineHull.renderOrder = 0;
    group.add(mineHull);
    const edges = new THREE.LineSegments(mineEdgeGeometry, mineEdgeMaterial);
    edges.renderOrder = 1;
    group.add(edges);
    for (const quat of spikeQuats) {
      const spike = new THREE.Mesh(mineSpikeGeometry, mineSpikeMaterial);
      spike.quaternion.copy(quat);
      spike.renderOrder = 1;
      group.add(spike);
    }
    group.visible = false;
    scene.add(group);
    mineGroups.push(group);
  }

  return {
    sync(state: SimState): void {
      const boss = state.boss;
      bossGroup.visible = boss.active;
      if (boss.active) {
        bossGroup.position.set(boss.position.x, boss.position.y, boss.position.z);
        const scale = radius > 0 ? bossCurrentScale(boss, config) : 1;
        bossGroup.scale.set(scale, scale, scale);
        coreMaterial.color.setHex(boss.enraged ? 0xffffff : 0xff8800);
      }
      for (let i = 0; i < mineGroups.length; i++) {
        const group = mineGroups[i];
        const mine = boss.mines[i];
        if (!group || !mine) continue;
        group.visible = boss.active && mine.state !== 'inactive';
        if (!group.visible) continue;
        group.position.set(mine.position.x, mine.position.y, mine.position.z);
        const scale = mineRadius > 0 ? bossMineCurrentRadius(boss, config) / mineRadius : 1;
        group.scale.set(scale, scale, scale);
        // Slow tumble, phase-offset per pool slot so mines do not sync up.
        group.rotation.set(state.time * 0.5 + i * 1.7, state.time * 0.7 + i * 2.3, state.time * 0.3 + i * 0.9);
      }
    },
  };
}
