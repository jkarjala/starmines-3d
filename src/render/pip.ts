import * as THREE from 'three';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

export interface Pip {
  sync: (state: SimState, input: InputState) => void;
}

// PIP 2: the predicted intercept position of the shootable mover
// selected in main.ts:updateAim, shown independently of the L debug
// sightline toggle. A small fixed-size hollow cone at the predicted
// centre (input.pipPosition) — deliberately NOT scaled to
// input.pipRadius, which would duplicate the target's own silhouette
// — with its tip oriented along the target's velocity, plus a dashed
// line from the target's current centre (input.pipCurrentPosition)
// to the predicted centre — the lead vector. Always cyan while
// unlocked and red when input.pipLocked (dim opacity 0.35 unlocked,
// bright 0.9 locked), regardless of pipKind.
export function createPip(scene: THREE.Scene, config: SimConfig): Pip {
  const lineGeometry = new THREE.BufferGeometry();
  const linePositions = new Float32Array(6);
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  const lineMaterial = new THREE.LineDashedMaterial({
    color: 0x00ffff,
    dashSize: 1.5,
    gapSize: 1.0,
    transparent: true,
    opacity: 0.35,
    depthTest: false,
  });
  const line = new THREE.Line(lineGeometry, lineMaterial);
  line.frustumCulled = false;
  line.renderOrder = 10;
  line.visible = false;
  scene.add(line);

  // Small fixed-size hollow cone at the predicted centre: open-ended
  // (no base cap), wireframe, tip along +Y. Oriented in sync() so the
  // tip points along the target's velocity.
  const markerGeometry = new THREE.ConeGeometry(0.35, 0.9, 12, 1, true);
  const markerMaterial = new THREE.MeshBasicMaterial({
    color: 0x00ffff,
    wireframe: true,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.35,
    depthTest: false,
    depthWrite: false,
  });
  const marker = new THREE.Mesh(markerGeometry, markerMaterial);
  marker.frustumCulled = false;
  marker.renderOrder = 10;
  marker.visible = false;
  scene.add(marker);

  // Preallocated orientation scratch (no hot-loop allocations). The
  // lead vector pipPosition - pipCurrentPosition is velocity * t
  // (computeLeadTarget), so its direction is the velocity direction.
  const coneDir = new THREE.Vector3();
  const coneQuat = new THREE.Quaternion();
  const coneUp = new THREE.Vector3(0, 1, 0);

  // Accepted for symmetry with the other renderers; PIP endpoints and
  // radii come entirely from InputState, so no config value is needed.
  void config;

  return {
    sync(state: SimState, input: InputState): void {
      if (!input.locked || state.dying || state.gameOver || !input.pipActive) {
        line.visible = false;
        marker.visible = false;
        return;
      }

      const color = input.pipLocked ? 0xff2244 : 0x00ffff;
      const opacity = input.pipLocked ? 0.9 : 0.35;

      marker.position.set(input.pipPosition.x, input.pipPosition.y, input.pipPosition.z);
      coneDir.set(
        input.pipPosition.x - input.pipCurrentPosition.x,
        input.pipPosition.y - input.pipCurrentPosition.y,
        input.pipPosition.z - input.pipCurrentPosition.z,
      );
      if (coneDir.lengthSq() > 1e-12) {
        coneDir.normalize();
        coneQuat.setFromUnitVectors(coneUp, coneDir);
        marker.quaternion.copy(coneQuat);
      }
      markerMaterial.color.setHex(color);
      markerMaterial.opacity = opacity;
      marker.visible = true;

      linePositions[0] = input.pipCurrentPosition.x;
      linePositions[1] = input.pipCurrentPosition.y;
      linePositions[2] = input.pipCurrentPosition.z;
      linePositions[3] = input.pipPosition.x;
      linePositions[4] = input.pipPosition.y;
      linePositions[5] = input.pipPosition.z;
      const lineAttr = lineGeometry.attributes.position;
      if (lineAttr) lineAttr.needsUpdate = true;
      line.computeLineDistances();
      lineMaterial.color.setHex(color);
      lineMaterial.opacity = opacity;
      line.visible = true;
    },
  };
}
