import * as THREE from 'three';
import { WallFaceId, rippleIntensity } from '../sim/arena';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';

export interface FaceDef {
  id: WallFaceId;
  position: [number, number, number];
  rotation: [number, number, number];
  size: number;
  color: number;
}

const CYAN = 0x00ffff;
const CORE_ORANGE = 0xff4400;

const FACE_DEFS: FaceDef[] = [
  { id: WallFaceId.OuterNegX, position: [-40, 0, 0], rotation: [0, Math.PI / 2, 0], size: 80, color: CYAN },
  { id: WallFaceId.OuterPosX, position: [40, 0, 0], rotation: [0, -Math.PI / 2, 0], size: 80, color: CYAN },
  { id: WallFaceId.OuterNegY, position: [0, -40, 0], rotation: [Math.PI / 2, 0, 0], size: 80, color: CYAN },
  { id: WallFaceId.OuterPosY, position: [0, 40, 0], rotation: [-Math.PI / 2, 0, 0], size: 80, color: CYAN },
  { id: WallFaceId.OuterNegZ, position: [0, 0, -40], rotation: [0, 0, 0], size: 80, color: CYAN },
  { id: WallFaceId.OuterPosZ, position: [0, 0, 40], rotation: [0, Math.PI, 0], size: 80, color: CYAN },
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

function buildGrid(size: number, color: number, baseIntensity: number, spacing = 4): THREE.LineSegments {
  const half = size / 2;
  const steps = Math.round(size / spacing);
  const positions: number[] = [];
  // Split each full-length line into segments between adjacent grid
  // points. Per-vertex flash colors interpolate along segments, so
  // vertices must exist at interior intersections: with only the two
  // endpoints per line, every vertex sits on the face perimeter and
  // the bounce flash (centered in the face interior) would never
  // reach any vertex. Segmenting also lets the laser flash light
  // exactly one cell's four edges without brightening neighbours
  // that share a corner vertex.
  for (let cIndex = 0; cIndex <= steps; cIndex++) {
    const c = -half + cIndex * spacing;
    for (let i = 0; i < steps; i++) {
      const s = -half + i * spacing;
      positions.push(c, s, 0, c, s + spacing, 0);
      positions.push(s, c, 0, s + spacing, c, 0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const base = new THREE.Color(color);
  const colors = new Float32Array(positions.length);
  for (let i = 0; i < colors.length; i += 3) {
    colors[i] = base.r * baseIntensity;
    colors[i + 1] = base.g * baseIntensity;
    colors[i + 2] = base.b * baseIntensity;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Material color stays white and opacity stays 1: vertex colors carry
  // both the face color and the per-vertex intensity. depthWrite is off:
  // adjacent faces share coincident edge lines, and depth-writing
  // transparent lines flicker (shimmer) at those corners as the camera
  // moves; with depthWrite off the second line simply overdraws the first.
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false }));
}

interface OuterFaceRender {
  positionArray: Float32Array;
  colorArray: Float32Array;
  colorAttr: THREE.BufferAttribute;
  baseR: number;
  baseG: number;
  baseB: number;
  facePos: THREE.Vector3;
  quat: THREE.Quaternion;
  invQuat: THREE.Quaternion;
  half: number;
  spacing: number;
  steps: number;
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

// Outer-wall frame as thin quads instead of LineSegments: WebGL ignores
// LineBasicMaterial linewidth (always 1px), so a line border looks
// hairline and breaks up at corners. Quads give a real, continuous
// width and join cleanly at the corners.
function buildBorderFrame(size: number, color: number, width = 0.4): THREE.Mesh {
  const h = size / 2;
  const w = width / 2;
  const quads: [number, number, number, number][] = [
    [-h, -h, h, -h + w], // bottom
    [-h, h - w, h, h], // top
    [-h, -h + w, -h + w, h - w], // left
    [h - w, -h + w, h, h - w], // right
  ];
  const positions: number[] = [];
  for (const [x0, y0, x1, y1] of quads) {
    positions.push(
      x0, y0, 0, x1, y0, 0, x1, y1, 0,
      x0, y0, 0, x1, y1, 0, x0, y1, 0,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
}

export interface ArenaRenderer {
  sync: (state: SimState, landingPulse?: number) => void;
}

export function createArenaRenderer(scene: THREE.Scene, config: SimConfig): ArenaRenderer {
  const materials: THREE.MeshStandardMaterial[] = [];
  const outerFaces: (OuterFaceRender | undefined)[] = [];
  const scratch = new THREE.Vector3();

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
      const grid = buildGrid(def.size, def.color, config.arena.outerGridBaseIntensity);
      grid.position.copy(mesh.position);
      grid.rotation.copy(mesh.rotation);
      scene.add(grid);
      const positionAttr = grid.geometry.getAttribute('position') as THREE.BufferAttribute;
      const colorAttr = grid.geometry.getAttribute('color') as THREE.BufferAttribute;
      const base = new THREE.Color(def.color);
      const quat = mesh.quaternion.clone();
      outerFaces[def.id] = {
        positionArray: positionAttr.array as Float32Array,
        colorArray: colorAttr.array as Float32Array,
        colorAttr,
        baseR: base.r,
        baseG: base.g,
        baseB: base.b,
        facePos: mesh.position.clone(),
        quat,
        invQuat: quat.clone().invert(),
        half: def.size / 2,
        spacing: 4,
        steps: Math.round(def.size / 4),
      };
    }

    // Outer frames use the core orange (not cyan) and sit 0.05 toward
    // the corridor so they clear the grid plane instead of z-fighting.
    const border: THREE.LineSegments | THREE.Mesh = isCore
      ? buildBorder(def.size, def.color)
      : buildBorderFrame(def.size, CORE_ORANGE);
    border.position.copy(mesh.position);
    border.position.addScaledVector(outward, isCore ? 0.05 : -0.05);
    border.rotation.copy(mesh.rotation);
    scene.add(border);
  }

  return {
    sync(state: SimState, landingPulse = 0): void {
      for (let i = 0; i < state.faces.length; i++) {
        const face = state.faces[i];
        const material = materials[i];
        if (!face || !material) continue;
        if (face.id <= WallFaceId.OuterPosZ) {
          // Outer walls: the plane stays black; only grid lines brighten.
          // Per segment (two vertices): base proximity highlight plus an
          // expanding ripple around flashPoint (age-driven via flashAge),
          // plus a laser flash that lights only the four edges of the
          // single grid cell containing laserFlashPoint. Segment-level
          // (not vertex-level) laser detection keeps neighbouring cells
          // sharing a corner vertex dark.
          material.emissiveIntensity = 0;
          const outer = outerFaces[i];
          if (!outer) continue;
          scratch.set(face.flashPoint.x, face.flashPoint.y, face.flashPoint.z)
            .subVectors(scratch, outer.facePos)
            .applyQuaternion(outer.invQuat);
          const fx = scratch.x;
          const fy = scratch.y;
          scratch.set(face.laserFlashPoint.x, face.laserFlashPoint.y, face.laserFlashPoint.z)
            .subVectors(scratch, outer.facePos)
            .applyQuaternion(outer.invQuat);
          const laserX = scratch.x;
          const laserY = scratch.y;
          let cellMinX = 0;
          let cellMaxX = 0;
          let cellMinY = 0;
          let cellMaxY = 0;
          if (face.laserFlash > 0) {
            const ci = Math.min(outer.steps - 1, Math.max(0, Math.floor((laserX + outer.half) / outer.spacing)));
            const cj = Math.min(outer.steps - 1, Math.max(0, Math.floor((laserY + outer.half) / outer.spacing)));
            cellMinX = -outer.half + ci * outer.spacing;
            cellMaxX = cellMinX + outer.spacing;
            cellMinY = -outer.half + cj * outer.spacing;
            cellMaxY = cellMinY + outer.spacing;
          }
          const baseIntensity = config.arena.outerGridBaseIntensity + face.proximity * config.arena.outerGridProximityIntensity;
          const positions = outer.positionArray;
          const colors = outer.colorArray;
          for (let v = 0; v < positions.length; v += 6) {
            const x1 = positions[v]!;
            const y1 = positions[v + 1]!;
            const x2 = positions[v + 3]!;
            const y2 = positions[v + 4]!;
            const inLaserCell = face.laserFlash > 0
              && x1 >= cellMinX && x1 <= cellMaxX && x2 >= cellMinX && x2 <= cellMaxX
              && y1 >= cellMinY && y1 <= cellMaxY && y2 >= cellMinY && y2 <= cellMaxY;
            const laserAdd = inLaserCell ? face.laserFlash * 0.7 : 0;
            let intensity1 = baseIntensity
              + rippleIntensity(Math.hypot(x1 - fx, y1 - fy), face.flashAge, config.arena.rippleSpeed, config.arena.rippleWidth, config.arena.flashRadius, config.arena.rippleFadeRate) * 0.7
              + laserAdd;
            if (intensity1 > 1) intensity1 = 1;
            else if (intensity1 < 0) intensity1 = 0;
            colors[v] = outer.baseR * intensity1;
            colors[v + 1] = outer.baseG * intensity1;
            colors[v + 2] = outer.baseB * intensity1;
            let intensity2 = baseIntensity
              + rippleIntensity(Math.hypot(x2 - fx, y2 - fy), face.flashAge, config.arena.rippleSpeed, config.arena.rippleWidth, config.arena.flashRadius, config.arena.rippleFadeRate) * 0.7
              + laserAdd;
            if (intensity2 > 1) intensity2 = 1;
            else if (intensity2 < 0) intensity2 = 0;
            colors[v + 3] = outer.baseR * intensity2;
            colors[v + 4] = outer.baseG * intensity2;
            colors[v + 5] = outer.baseB * intensity2;
          }
          outer.colorAttr.needsUpdate = true;
        } else {
          const intensity = 0.15 + face.proximity * 1.5 + face.flash * 2.5 + (face.id === WallFaceId.CorePosZ ? landingPulse * 3.0 : 0);
          material.emissiveIntensity = intensity > 4 ? 4 : intensity;
        }
      }
    },
  };
}
