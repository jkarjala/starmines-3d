import * as THREE from 'three';
import { WallFaceId } from '../sim/arena';
import type { SimState } from '../sim/game';

export interface FaceDef {
  id: WallFaceId;
  position: [number, number, number];
  rotation: [number, number, number];
  size: number;
  color: number;
}

const CYAN = 0x00ffff;
const MAGENTA = 0xff00ff;
const WALL_BLUE = 0x0088ff;
const CORE_ORANGE = 0xff4400;

const FACE_DEFS: FaceDef[] = [
  { id: WallFaceId.OuterNegX, position: [-40, 0, 0], rotation: [0, Math.PI / 2, 0], size: 80, color: WALL_BLUE },
  { id: WallFaceId.OuterPosX, position: [40, 0, 0], rotation: [0, -Math.PI / 2, 0], size: 80, color: WALL_BLUE },
  { id: WallFaceId.OuterNegY, position: [0, -40, 0], rotation: [Math.PI / 2, 0, 0], size: 80, color: CYAN },
  { id: WallFaceId.OuterPosY, position: [0, 40, 0], rotation: [-Math.PI / 2, 0, 0], size: 80, color: MAGENTA },
  { id: WallFaceId.OuterNegZ, position: [0, 0, -40], rotation: [0, 0, 0], size: 80, color: WALL_BLUE },
  { id: WallFaceId.OuterPosZ, position: [0, 0, 40], rotation: [0, Math.PI, 0], size: 80, color: WALL_BLUE },
  { id: WallFaceId.CoreNegX, position: [-10, 0, 0], rotation: [0, Math.PI / 2, 0], size: 20, color: CORE_ORANGE },
  { id: WallFaceId.CorePosX, position: [10, 0, 0], rotation: [0, -Math.PI / 2, 0], size: 20, color: CORE_ORANGE },
  { id: WallFaceId.CoreNegY, position: [0, -10, 0], rotation: [Math.PI / 2, 0, 0], size: 20, color: CORE_ORANGE },
  { id: WallFaceId.CorePosY, position: [0, 10, 0], rotation: [-Math.PI / 2, 0, 0], size: 20, color: CORE_ORANGE },
  { id: WallFaceId.CoreNegZ, position: [0, 0, -10], rotation: [0, 0, 0], size: 20, color: CORE_ORANGE },
  { id: WallFaceId.CorePosZ, position: [0, 0, 10], rotation: [0, Math.PI, 0], size: 20, color: CORE_ORANGE },
];

// Single source of truth for the 6 inner-core faces (used by coreHud).
export const CORE_FACE_DEFS: readonly FaceDef[] = FACE_DEFS.filter(
  (def) => def.id >= WallFaceId.CoreNegX,
);

function buildGrid(size: number, color: number, spacing = 4): THREE.LineSegments {
  const half = size / 2;
  const positions: number[] = [];
  for (let c = -half; c <= half; c += spacing) {
    positions.push(c, -half, 0, c, half, 0);
    positions.push(-half, c, 0, half, c, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35 }));
}

function buildBorder(size: number, color: number): THREE.LineSegments {
  const h = size / 2;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -h, -h, 0, h, -h, 0,
    h, -h, 0, h, h, 0,
    h, h, 0, -h, h, 0,
    -h, h, 0, -h, -h, 0,
  ], 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color }));
}

export interface ArenaRenderer {
  sync: (state: SimState) => void;
}

export function createArenaRenderer(scene: THREE.Scene): ArenaRenderer {
  const materials: THREE.MeshStandardMaterial[] = [];
  const gridMaterials: THREE.LineBasicMaterial[] = [];

  for (const def of FACE_DEFS) {
    const isCore = def.id >= WallFaceId.CoreNegX;
    const material = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: def.color,
      emissiveIntensity: 0.15,
      // Core faces are solid obstacles: opaque and depth-writing so they
      // occlude mines/ship behind them. Outer walls stay transparent.
      transparent: !isCore,
      opacity: isCore ? 1 : 0.12,
      side: THREE.DoubleSide,
      depthWrite: isCore,
    });
    materials[def.id] = material;
    // Outer wall planes stay black; only their grid lines brighten.
    if (def.id <= WallFaceId.OuterPosZ) material.emissiveIntensity = 0;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(def.size, def.size), material);
    mesh.position.set(def.position[0], def.position[1], def.position[2]);
    mesh.rotation.set(def.rotation[0], def.rotation[1], def.rotation[2]);
    scene.add(mesh);

    // Core faces have no grid; only the border is lifted off the now
    // depth-writing plane toward the corridor (away from the core
    // center) to avoid z-fighting. The face's local +Z is not reliable
    // for this: for X/Z faces it points into the core, which would
    // hide the border behind the opaque plane.
    const outward = new THREE.Vector3(def.position[0], def.position[1], def.position[2]).normalize();

    if (!isCore) {
      const grid = buildGrid(def.size, def.color);
      grid.position.copy(mesh.position);
      grid.rotation.copy(mesh.rotation);
      scene.add(grid);
      const gridMaterial = grid.material as THREE.LineBasicMaterial;
      gridMaterials[def.id] = gridMaterial;
      // Outer grids start dim; sync() brightens them as the ship approaches.
      gridMaterial.opacity = 0.08;
    }

    const border = buildBorder(def.size, def.color);
    border.position.copy(mesh.position);
    if (isCore) border.position.addScaledVector(outward, 0.05);
    border.rotation.copy(mesh.rotation);
    scene.add(border);
  }

  return {
    sync(state: SimState): void {
      for (let i = 0; i < state.faces.length; i++) {
        const face = state.faces[i];
        const material = materials[i];
        if (!face || !material) continue;
        if (face.id <= WallFaceId.OuterPosZ) {
          // Outer walls: the plane stays black (area between lines never
          // glows). The grid alone carries the approach warning and the
          // impact flash: dim at range, brighter as proximity rises,
          // full opacity on flash.
          material.emissiveIntensity = 0;
          const gridMaterial = gridMaterials[i];
          if (gridMaterial) {
            const opacity = 0.08 + face.proximity * 0.55 + face.flash * 0.37;
            gridMaterial.opacity = opacity > 1 ? 1 : opacity;
          }
        } else {
          const intensity = 0.15 + face.proximity * 1.5 + face.flash * 2.5;
          material.emissiveIntensity = intensity > 4 ? 4 : intensity;
        }
      }
    },
  };
}
