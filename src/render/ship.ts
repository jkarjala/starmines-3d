import * as THREE from 'three';
import type { InputState } from '../sim/input';

const NEON_CYAN = 0x00ffcc;

// Build a non-indexed BufferGeometry from vertex triples and triangle faces.
function buildGeometry(vertices: readonly (readonly [number, number, number])[], faces: readonly (readonly [number, number, number])[]): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const [a, b, c] of faces) {
    const va = vertices[a];
    const vb = vertices[b];
    const vc = vertices[c];
    if (!va || !vb || !vc) continue;
    positions.push(va[0], va[1], va[2], vb[0], vb[1], vb[2], vc[0], vc[1], vc[2]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

// Low-profile delta fuselage: pointed nose at -Z, flat tail at +Z.
// Max |x| 0.88, max |y| 0.30, nose -1.6, tail +1.3.
function fuselageGeometry(): THREE.BufferGeometry {
  const vertices: readonly (readonly [number, number, number])[] = [
    [0, 0, -1.6], // 0 nose
    [0, 0.3, -0.45], // 1 top-front
    [0, 0.24, 1.3], // 2 top-tail
    [0, -0.22, -0.45], // 3 bottom-front
    [0, -0.26, 1.3], // 4 bottom-tail
    [-0.55, 0, -0.45], // 5 left-front
    [-0.88, 0, 0.45], // 6 left-mid
    [-0.88, 0, 1.3], // 7 left-tail
    [0.55, 0, -0.45], // 8 right-front
    [0.88, 0, 0.45], // 9 right-mid
    [0.88, 0, 1.3], // 10 right-tail
  ];
  const faces: readonly (readonly [number, number, number])[] = [
    // Nose
    [0, 1, 5], [0, 8, 1], [0, 3, 8], [0, 5, 3],
    // Top fan from 1
    [1, 8, 9], [1, 9, 10], [1, 10, 2], [1, 2, 7], [1, 7, 6], [1, 6, 5],
    // Bottom fan from 3
    [3, 8, 9], [3, 9, 10], [3, 10, 4], [3, 4, 7], [3, 7, 6], [3, 6, 5],
    // Vertical side planes
    [5, 6, 7], [8, 9, 10],
    // Tail
    [2, 7, 4], [2, 4, 10],
  ];
  return buildGeometry(vertices, faces);
}

// Swept triangular wing-pod: root inside the fuselage, pointed tip at
// |x| = 1.2 (visual radius), tip swept back toward +Z.
function wingPodGeometry(sign: 1 | -1): THREE.BufferGeometry {
  const top: readonly (readonly [number, number, number])[] = [
    [sign * 0.45, 0.09, -0.3], // root-front
    [sign * 0.45, 0.09, 1.3], // root-rear
    [sign * 1.2, 0.09, 1.05], // tip
  ];
  const bottom: readonly (readonly [number, number, number])[] = [
    [sign * 0.45, -0.09, -0.3],
    [sign * 0.45, -0.09, 1.3],
    [sign * 1.2, -0.09, 1.05],
  ];
  const vertices = [...top, ...bottom] as const;
  const faces: readonly (readonly [number, number, number])[] = [
    [0, 1, 2], // top
    [3, 5, 4], // bottom
    [0, 2, 5], [0, 5, 3], // front edge
    [1, 2, 5], [1, 5, 4], // rear edge
    [0, 1, 4], [0, 4, 3], // root edge (inside fuselage)
  ];
  return buildGeometry(vertices, faces);
}

// Small central dorsal fin on top of the fuselage, swept back.
function dorsalFinGeometry(): THREE.BufferGeometry {
  const vertices: readonly (readonly [number, number, number])[] = [
    [-0.06, 0.22, -0.45], // 0 left base-front
    [0.06, 0.22, -0.45], // 1 right base-front
    [-0.06, 0.22, 1.25], // 2 left base-rear
    [0.06, 0.22, 1.25], // 3 right base-rear
    [-0.06, 0.85, 0.85], // 4 left tip
    [0.06, 0.85, 0.85], // 5 right tip
  ];
  const faces: readonly (readonly [number, number, number])[] = [
    [0, 2, 4], // left side
    [1, 5, 3], // right side
    [0, 1, 5], [0, 5, 4], // front edge
    [2, 3, 5], [2, 5, 4], // rear edge
    [0, 2, 3], [0, 3, 1], // base (inside fuselage)
  ];
  return buildGeometry(vertices, faces);
}

export interface ShipRenderer {
  sync: (position: THREE.Vector3, orientation: THREE.Quaternion, input?: InputState, visible?: boolean) => void;
}

export function createShipRenderer(scene: THREE.Scene): ShipRenderer {
  const group = new THREE.Group();

  const hullMaterial = new THREE.MeshBasicMaterial({
    color: 0x03181d,
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const edgeMaterial = new THREE.LineBasicMaterial({ color: NEON_CYAN, transparent: true, opacity: 0.95 });

  function addPart(geometry: THREE.BufferGeometry): void {
    const hull = new THREE.Mesh(geometry, hullMaterial);
    hull.renderOrder = 0;
    group.add(hull);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 15), edgeMaterial);
    edges.renderOrder = 1;
    group.add(edges);
  }

  addPart(fuselageGeometry());
  addPart(wingPodGeometry(1));
  addPart(wingPodGeometry(-1));
  addPart(dorsalFinGeometry());

  // Thrusters: one nozzle per thrust direction. Each nozzle always shows a
  // round dark hole (disc + neon ring) on the hull; a flame cone only appears
  // while that direction is thrusting, pointing opposite the thrust.
  // Flame direction is the local axis the exhaust exits along.
  type ThrustKey = 'forward' | 'back' | 'strafeLeft' | 'strafeRight' | 'up' | 'down' | 'rollLeft' | 'rollRight';
  const nozzleDefs: readonly { pos: readonly [number, number, number]; dir: readonly [number, number, number]; key: ThrustKey }[] = [
    // Rear pair: forward thrust (-Z), flame exits +Z.
    { pos: [0.55, 0, 1.3], dir: [0, 0, 1], key: 'forward' },
    { pos: [-0.55, 0, 1.3], dir: [0, 0, 1], key: 'forward' },
    // Front pair: back thrust (+Z), flame exits -Z.
    { pos: [0.4, 0, -0.45], dir: [0, 0, -1], key: 'back' },
    { pos: [-0.4, 0, -0.45], dir: [0, 0, -1], key: 'back' },
    // Left side: strafe-right thrust (+X), flame exits -X.
    { pos: [-0.88, 0, 0.45], dir: [-1, 0, 0], key: 'strafeRight' },
    // Right side: strafe-left thrust (-X), flame exits +X.
    { pos: [0.88, 0, 0.45], dir: [1, 0, 0], key: 'strafeLeft' },
    // Bottom pair: up thrust (+Y), flame exits -Y.
    { pos: [0.35, -0.14, 0.6], dir: [0, -1, 0], key: 'up' },
    { pos: [-0.35, -0.14, 0.6], dir: [0, -1, 0], key: 'up' },
    // Top pair: down thrust (-Y), flame exits +Y.
    { pos: [0.35, 0.17, 0.6], dir: [0, 1, 0], key: 'down' },
    { pos: [-0.35, 0.17, 0.6], dir: [0, 1, 0], key: 'down' },
    // Wing-tip roll thrusters: roll right drops the right wing and lifts
    // the left, so the right tip pushes down (flame +Y) and the left tip
    // pushes up (flame -Y); roll left is the mirror image.
    { pos: [1.0, 0.09, 0.9], dir: [0, 1, 0], key: 'rollRight' },
    { pos: [-1.0, -0.09, 0.9], dir: [0, -1, 0], key: 'rollRight' },
    { pos: [-1.0, 0.09, 0.9], dir: [0, 1, 0], key: 'rollLeft' },
    { pos: [1.0, -0.09, 0.9], dir: [0, -1, 0], key: 'rollLeft' },
  ];

  const holeMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, depthWrite: false });
  const ringMaterial = new THREE.MeshBasicMaterial({ color: NEON_CYAN, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false });
  const flameIdle = new THREE.Color(0x2a8a99);
  const flameBright = new THREE.Color(0xbfffff);

  const holeGeometry = new THREE.CircleGeometry(0.09, 16);
  const ringGeometry = new THREE.RingGeometry(0.09, 0.105, 16);
  const flameGeometry = new THREE.ConeGeometry(0.08, 0.6, 8);
  flameGeometry.rotateX(Math.PI / 2); // tip toward +Z
  flameGeometry.translate(0, 0, 0.3); // base at origin, tip at z=0.6

  const Z_AXIS = new THREE.Vector3(0, 0, 1);
  const thrusters: { flame: THREE.Mesh; material: THREE.MeshBasicMaterial; key: ThrustKey; level: number }[] = [];
  for (const def of nozzleDefs) {
    const dir = new THREE.Vector3(def.dir[0], def.dir[1], def.dir[2]);
    const quat = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dir);

    // Round hole + ring, always visible, nudged just off the hull surface.
    const holePos = new THREE.Vector3(def.pos[0], def.pos[1], def.pos[2]).addScaledVector(dir, 0.02);
    const hole = new THREE.Mesh(holeGeometry, holeMaterial);
    hole.position.copy(holePos);
    hole.quaternion.copy(quat);
    hole.renderOrder = 1;
    group.add(hole);
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.position.copy(holePos);
    ring.quaternion.copy(quat);
    ring.renderOrder = 1;
    group.add(ring);

    // Flame cone, hidden until this direction thrusts.
    const material = new THREE.MeshBasicMaterial({ color: flameIdle.clone() });
    const flame = new THREE.Mesh(flameGeometry, material);
    flame.position.copy(holePos);
    flame.quaternion.copy(quat);
    flame.visible = false;
    flame.renderOrder = 2;
    group.add(flame);
    thrusters.push({ flame, material, key: def.key, level: 0 });
  }

  scene.add(group);

  return {
    sync(position: THREE.Vector3, orientation: THREE.Quaternion, input?: InputState, visible = true): void {
      group.visible = visible;
      group.position.copy(position);
      group.quaternion.copy(orientation);

      for (const thruster of thrusters) {
        const target = input?.[thruster.key] ? 1 : 0;
        thruster.level += (target - thruster.level) * 0.4;
        if (Math.abs(target - thruster.level) < 0.01) thruster.level = target;
        thruster.flame.visible = thruster.level > 0.02;
        thruster.material.color.lerpColors(flameIdle, flameBright, thruster.level);
        thruster.flame.scale.set(1, 1, 1 + thruster.level * 0.6);
      }
    },
  };
}
