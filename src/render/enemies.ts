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
const ELITE_CORE_COLOR = 0xffffff;
const ELITE_HALO_COLOR = 0xffd700;

// Pooled hunter wireframes, built at each kind's radius (groups are
// scaled by enemyCurrentRadius / kindRadius in sync, so spawn growth
// scales the whole model). Skirmishers (orange, the bolt-firing
// kind) use the L3 test-page shape: a thin disc in the XY plane
// (axis along forward -Z) with neon edges, a uniform-radius sphere
// dome on the front (-Z) face, and 12 rim spikes radial in the XY
// plane. Lancers (magenta, the dashing kind) use the S5 test-page
// shape: a sphere at half the kind radius with a neon wireframe
// overlay and spike cones on the 8 cube-corner directions. The two
// kinds use parallel group arrays toggled per enemy, mirroring the
// mine renderer's normal/gold split. Enemy bolts are
// pooled neon boxes oriented along their velocity. Positions and
// orientations are interpolated between sim ticks by `alpha`
// (accumulator / dt, clamped to [0, 1]); a slot inactive in the
// previous tick renders at its current pose.
export function createEnemyRenderer(scene: THREE.Scene, config: SimConfig): EnemyRenderer {
  function makeHullMaterial(): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color: 0x1a051a,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  function makeEdgeMaterial(color: number): THREE.LineBasicMaterial {
    return new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
  }

  function makeSpikeMaterial(color: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
  }

  function makeWireframeMaterial(color: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color, wireframe: true, transparent: true, opacity: 0.9, depthWrite: false,
    });
  }

  // Spike cone translated so its base sits slightly inside the hull
  // surface (same recipe as src/render/mines.ts).
  function makeSpikeGeometry(radius: number): THREE.ConeGeometry {
    const geometry = new THREE.ConeGeometry(radius * 0.18, radius * 0.7, 6);
    geometry.translate(0, radius * 0.7 * 0.5 + radius * 0.55, 0);
    return geometry;
  }

  function spikeQuatsFor(dirs: readonly (readonly [number, number, number])[]): THREE.Quaternion[] {
    const up = new THREE.Vector3(0, 1, 0);
    return dirs.map((d) => new THREE.Quaternion().setFromUnitVectors(
      up, new THREE.Vector3(d[0], d[1], d[2]).normalize(),
    ));
  }

  function addSpikes(
    group: THREE.Group,
    spikeGeometry: THREE.ConeGeometry,
    spikeMaterial: THREE.MeshBasicMaterial,
    spikeQuats: readonly THREE.Quaternion[],
  ): void {
    for (const quat of spikeQuats) {
      const spike = new THREE.Mesh(spikeGeometry, spikeMaterial);
      spike.quaternion.copy(quat);
      spike.renderOrder = 1;
      group.add(spike);
    }
  }

  function makeEliteCoreMaterial(): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color: ELITE_CORE_COLOR, transparent: true, opacity: 0.95, depthWrite: false,
    });
  }

  function makeHaloMaterial(): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color: ELITE_HALO_COLOR,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  function makeHaloGeometry(radius: number): THREE.RingGeometry {
    return new THREE.RingGeometry(radius * 1.15, radius * 1.35, 48);
  }

  interface HunterGroup {
    group: THREE.Group;
    coreMeshes: THREE.Object3D[];
    eliteCore: THREE.Mesh | null;
    halo: THREE.Mesh | null;
  }

  function buildBallGroups(color: number, radius: number): HunterGroup[] {
    const hullMaterial = makeHullMaterial();
    const wireframeMaterial = makeWireframeMaterial(color);
    const spikeMaterial = makeSpikeMaterial(color);
    const eliteCoreMaterial = makeEliteCoreMaterial();
    const haloMaterial = makeHaloMaterial();
    const hullGeometry = new THREE.SphereGeometry(radius * 0.5, 24, 18);
    const eliteCoreGeometry = new THREE.SphereGeometry(radius * 0.25, 24, 18);
    const haloGeometry = makeHaloGeometry(radius);
    const spikeGeometry = makeSpikeGeometry(radius);
    const dirs: (readonly [number, number, number])[] = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) dirs.push([sx, sy, sz]);
      }
    }
    const spikeQuats = spikeQuatsFor(dirs);
    const groups: HunterGroup[] = [];
    for (let i = 0; i < config.enemyPoolSize; i++) {
      const group = new THREE.Group();
      const hull = new THREE.Mesh(hullGeometry, hullMaterial);
      hull.renderOrder = 0;
      group.add(hull);
      // EdgesGeometry yields almost no edges on a smooth sphere.
      const wireframe = new THREE.Mesh(hullGeometry, wireframeMaterial);
      wireframe.renderOrder = 1;
      group.add(wireframe);
      addSpikes(group, spikeGeometry, spikeMaterial, spikeQuats);
      const eliteCore = new THREE.Mesh(eliteCoreGeometry, eliteCoreMaterial);
      eliteCore.renderOrder = 2;
      eliteCore.visible = false;
      group.add(eliteCore);
      const halo = new THREE.Mesh(haloGeometry, haloMaterial);
      halo.renderOrder = 2;
      halo.visible = false;
      group.add(halo);
      group.visible = false;
      scene.add(group);
      groups.push({ group, coreMeshes: [hull, wireframe], eliteCore, halo });
    }
    return groups;
  }

  function buildDiscGroups(color: number, radius: number): HunterGroup[] {
    const hullMaterial = makeHullMaterial();
    const edgeMaterial = makeEdgeMaterial(color);
    const wireframeMaterial = makeWireframeMaterial(color);
    const spikeMaterial = makeSpikeMaterial(color);
    const eliteCoreMaterial = makeEliteCoreMaterial();
    const haloMaterial = makeHaloMaterial();
    const haloGeometry = makeHaloGeometry(radius);
    // Disc/dome proportions from the L3 test-page shape (thickness 0.3,
    // dome radius 0.8 at radius 1.7), scaled to the kind's radius.
    const discThickness = (radius * 0.3) / 1.7;
    const domeRadius = (radius * 0.8) / 1.7;
    // CylinderGeometry's axis is Y; rotate X by 90 deg to put it along
    // Z, so the disc lies in the XY plane with forward -Z.
    const discGeometry = new THREE.CylinderGeometry(radius, radius, discThickness, 32);
    discGeometry.rotateX(Math.PI / 2);
    const discEdgeGeometry = new THREE.EdgesGeometry(discGeometry, 1);
    const domeGeometry = new THREE.SphereGeometry(domeRadius, 24, 18);
    const spikeGeometry = makeSpikeGeometry(radius);
    const rimDirs: (readonly [number, number, number])[] = [];
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      rimDirs.push([Math.cos(angle), Math.sin(angle), 0]);
    }
    const spikeQuats = spikeQuatsFor(rimDirs);
    const groups: HunterGroup[] = [];
    for (let i = 0; i < config.enemyPoolSize; i++) {
      const group = new THREE.Group();
      const disc = new THREE.Mesh(discGeometry, hullMaterial);
      disc.renderOrder = 0;
      group.add(disc);
      const edges = new THREE.LineSegments(discEdgeGeometry, edgeMaterial);
      edges.renderOrder = 1;
      group.add(edges);
      const dome = new THREE.Mesh(domeGeometry, hullMaterial);
      dome.position.z = -discThickness / 2;
      dome.renderOrder = 0;
      group.add(dome);
      const domeWireframe = new THREE.Mesh(domeGeometry, wireframeMaterial);
      domeWireframe.position.z = -discThickness / 2;
      domeWireframe.renderOrder = 1;
      group.add(domeWireframe);
      addSpikes(group, spikeGeometry, spikeMaterial, spikeQuats);
      const eliteCore = new THREE.Mesh(domeGeometry, eliteCoreMaterial);
      eliteCore.position.z = -discThickness / 2;
      eliteCore.renderOrder = 2;
      eliteCore.visible = false;
      group.add(eliteCore);
      const halo = new THREE.Mesh(haloGeometry, haloMaterial);
      halo.renderOrder = 2;
      halo.visible = false;
      group.add(halo);
      group.visible = false;
      scene.add(group);
      groups.push({ group, coreMeshes: [dome, domeWireframe], eliteCore, halo });
    }
    return groups;
  }

  const skirmisherGroups = buildDiscGroups(SKIRMISHER_COLOR, config.skirmisherRadius);
  const lancerGroups = buildBallGroups(LANCER_COLOR, config.lancerRadius);

  interface LancerLockLine {
    line: THREE.Line;
    positions: Float32Array;
    attribute: THREE.BufferAttribute;
  }

  const lockLineMaterial = new THREE.LineDashedMaterial({
    color: ELITE_HALO_COLOR,
    dashSize: 1,
    gapSize: 0.7,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const lockLines: LancerLockLine[] = [];
  for (let i = 0; i < lancerGroups.length; i++) {
    const positions = new Float32Array(6);
    const attribute = new THREE.BufferAttribute(positions, 3);
    attribute.setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', attribute);
    const line = new THREE.Line(geometry, lockLineMaterial);
    line.visible = false;
    line.frustumCulled = false;
    scene.add(line);
    lockLines.push({ line, positions, attribute });
  }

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
        const skirmisherEntry = skirmisherGroups[i];
        const lancerEntry = lancerGroups[i];
        const enemy = state.enemies[i];
        if (!skirmisherEntry || !lancerEntry || !enemy) continue;
        const isSkirmisher = enemy.kind === 'skirmisher';
        const lockLineEntry = lockLines[i];
        if (lockLineEntry) lockLineEntry.line.visible = false;
        skirmisherEntry.group.visible = enemy.active && isSkirmisher;
        lancerEntry.group.visible = enemy.active && !isSkirmisher;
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
        const entry = isSkirmisher ? skirmisherEntry : lancerEntry;
        const group = entry.group;
        group.position.copy(scratchPos);
        group.quaternion.copy(scratchQuat);
        const kindRadius = isSkirmisher ? config.skirmisherRadius : config.lancerRadius;
        const scale = kindRadius > 0 ? enemyCurrentRadius(enemy, config) / kindRadius : 1;
        group.scale.set(scale, scale, scale);
        for (const coreMesh of entry.coreMeshes) {
          coreMesh.visible = !enemy.coreDestroyed;
        }
        if (entry.eliteCore) {
          entry.eliteCore.visible = enemy.tier === 3 && !enemy.coreDestroyed;
        }
        if (entry.halo) {
          entry.halo.visible = enemy.tier === 3;
        }
        if (lockLineEntry && !isSkirmisher && enemy.tier === 3 && enemy.state === 'lock') {
          const positions = lockLineEntry.positions;
          positions[0] = scratchPos.x;
          positions[1] = scratchPos.y;
          positions[2] = scratchPos.z;
          positions[3] = enemy.lockedTarget.x;
          positions[4] = enemy.lockedTarget.y;
          positions[5] = enemy.lockedTarget.z;
          lockLineEntry.attribute.needsUpdate = true;
          lockLineEntry.line.computeLineDistances();
          lockLineEntry.line.visible = true;
        }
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
