import * as THREE from 'three';
import type { SimState } from '../sim/game';
import { CORE_FACE_DEFS } from './arena';
import {
  GLYPH_ADVANCE,
  GLYPH_HEIGHT,
  LINE_SPACING,
  TITLE_GLYPH_ADVANCE,
  TITLE_GLYPH_HEIGHT,
  buildLabelValueSegments,
  buildShipSegments,
} from './vectorFont';

export interface CoreHud {
  sync: (state: SimState) => void;
}

const CYAN = 0x00ffff;

// One shared geometry per line, reused by all 6 core faces. The bottom
// line is not text: one miniature ship icon per hull point.
const LINE_COLORS = [CYAN, CYAN, CYAN];
const LINE_Y_OFFSETS = [LINE_SPACING, 0, -LINE_SPACING];
const SHIP_ICON_SPACING = 0.5;

export function createCoreHud(scene: THREE.Scene): CoreHud {
  const geometries: THREE.BufferGeometry[] = [];
  const lineObjects: THREE.LineSegments[][] = [];
  const materials: THREE.LineBasicMaterial[] = [];

  for (let line = 0; line < 3; line++) {
    geometries.push(new THREE.BufferGeometry());
    lineObjects.push([]);
    materials.push(new THREE.LineBasicMaterial({ color: LINE_COLORS[line] }));
  }

  for (const def of CORE_FACE_DEFS) {
    // Outward from the core center toward the corridor. FACE_DEFS
    // rotations point local +Z into the core on X/Z faces, so reusing
    // them would put the text behind the opaque plane and mirrored;
    // instead rotate local +Z onto the outward axis, keeping local Y
    // up on side faces (floor reads from -Z, ceiling from +Z).
    const outward = new THREE.Vector3(def.position[0], def.position[1], def.position[2]).normalize();
    const group = new THREE.Group();
    group.position.set(def.position[0], def.position[1], def.position[2]);
    group.position.addScaledVector(outward, 0.1);
    if (outward.y !== 0) {
      group.rotation.set(outward.y > 0 ? -Math.PI / 2 : Math.PI / 2, 0, 0);
    } else {
      group.rotation.set(0, Math.atan2(outward.x, outward.z), 0);
    }
    for (let line = 0; line < 3; line++) {
      const segments = new THREE.LineSegments(geometries[line], materials[line]);
      segments.position.y = LINE_Y_OFFSETS[line];
      segments.frustumCulled = false;
      group.add(segments);
      lineObjects[line]?.push(segments);
    }
    scene.add(group);
  }

  function setLineGeometry(line: number, pairs: number[]): void {
    // Builders return 2D endpoint pairs (x, y, x, y, ...); expand to 3D
    // positions with z = 0 in the face plane. Feeding the pairs directly
    // to a 3-component attribute would reinterpret them as xyz triplets
    // and scatter the glyphs out of the plane.
    const positions: number[] = [];
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      positions.push(pairs[i] ?? 0, pairs[i + 1] ?? 0, 0);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const old = geometries[line];
    if (old) old.dispose();
    geometries[line] = geometry;
    const objects = lineObjects[line];
    if (objects) {
      for (const obj of objects) obj.geometry = geometry;
    }
  }

  // Titles render at the smaller title size; the number keeps the
  // full glyph size, so a 6-digit score fits cleanly on the face.
  function rebuildLabelValueLine(line: number, label: string, value: number): void {
    setLineGeometry(
      line,
      buildLabelValueSegments(label, String(value), TITLE_GLYPH_HEIGHT, TITLE_GLYPH_ADVANCE, GLYPH_HEIGHT, GLYPH_ADVANCE),
    );
  }

  function rebuildHullLine(hull: number): void {
    // One ship icon per hull point; hull decreases on hits and can
    // increase again via Repair Cell pickups (capped at startHull),
    // so icons appear/disappear as hull changes.
    setLineGeometry(2, buildShipSegments(Math.max(0, hull), GLYPH_HEIGHT, SHIP_ICON_SPACING));
  }

  // Cache last written values so geometry is only rebuilt on change.
  let lastScore = -1;
  let lastWave = -1;
  let lastHull = -1;

  return {
    sync(state: SimState): void {
      if (state.score !== lastScore) {
        rebuildLabelValueLine(0, 'SCORE', state.score);
        lastScore = state.score;
      }
      if (state.wave !== lastWave) {
        rebuildLabelValueLine(1, 'WAVE', state.wave);
        lastWave = state.wave;
      }
      if (state.hull !== lastHull) {
        rebuildHullLine(state.hull);
        lastHull = state.hull;
      }
    },
  };
}
