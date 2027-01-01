import * as THREE from 'three';
import {
  LOGO_ANCHOR_Y,
  LOGO_CORE_HALF,
  LOGO_FLY_DURATION,
  LOGO_LETTER_HEIGHT_FRACTION,
  LOGO_PLANE_DISTANCE,
  LOGO_TARGET_WIDTH_FRACTION,
  apparentToLogoLocal,
  computeLogoLanding,
  computeLogoLayout,
  letterFlyDepth,
  letterFlyY,
  letterProgress,
  logoTextTopFraction,
  pausedLogoLanding,
  projectPointToLogoPlane,
  settlePulse,
} from './logoMath';
import type { LogoLayout, LogoLayoutInput, LogoLanding, LogoLocalPose } from './logoMath';
import { GLYPH_ADVANCE, GLYPH_HEIGHT, GLYPH_WIDTH_FACTOR, glyphStrokes } from './vectorFont';
import type { GlyphStroke } from './vectorFont';

export interface Logo {
  sync: (visible: boolean, dt: number, animate?: boolean) => number;
  settlePulse: () => number;
  takeLanding: () => boolean;
}

const TEXT = 'STARMINES 3D';

const GLYPH_WIDTH = GLYPH_HEIGHT * GLYPH_WIDTH_FACTOR;
// Extruded prism letters: each stroke is thickened into a ribbon polygon
// (half-width below, in glyph units) and extruded EXTRUDE_DEPTH forward.
// Edges are LineBasic wireframe; no glow shells, so corners stay sharp.
const STROKE_HALF_WIDTH = 0.12;
const EXTRUDE_DEPTH = 0.6;
const EDGE_BASE_OPACITY = 0.85;
// All-cyan lettering: every letter uses the same bright front edge
// and deeper extruded depth/back edge so the whole title pops against
// the red core face. The front reads first; depth stays subordinate.
const FRONT_EDGE_COLOR = 0x55ffff;
const DEPTH_EDGE_COLOR = 0x0088aa;
// Warm gold for the mini-mine inside the D, contrasting the cyan row.
const EMBLEM_GOLD = 0xffaa22;
const FILL_COLOR = 0x05030a;
// Mine inside the D's hollow counter: total extent (hull + spikes) is
// 45% of the counter's inner height (GLYPH_HEIGHT minus both ribbon
// half-widths), so a thin gap remains on every side when it rotates.
// EMBLEM_RADIUS below is the hull radius; spikes reach 1.25x that.
const D_INNER_HEIGHT = GLYPH_HEIGHT - 2 * STROKE_HALF_WIDTH;
const EMBLEM_DIAMETER = 0.45 * D_INNER_HEIGHT;
// Extra advance between N and E so their extruded ribbon edges keep a
// clear gap instead of touching (glyph units, on top of GLYPH_ADVANCE).
const N_E_EXTRA_ADVANCE = 0.3;
// "3D" tilt around the glyph's vertical axis only: a Y rotation
// preserves each glyph's y, so baseline and cap height stay identical
// to STARMINES. No forward Z offset — that would lift and enlarge "3D"
// through perspective.
const ACCENT_TILT_Y = -10; // degrees, for "3D" only

export function createLogo(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Logo {
  scene.add(camera);

  const group = new THREE.Group();
  group.position.z = -LOGO_PLANE_DISTANCE;
  group.visible = false;
  camera.add(group);

  // Shared materials: one solid opaque dark fill for every letter, plus
  // bright front-edge and darker depth-edge pairs per word, so the
  // settling pulse writes opacity only a few times per frame. No lights
  // exist in this scene, so fills/edges are unlit Mesh/LineBasic.
  // Opaque + depthWrite (with polygonOffset pushing the fill back a
  // hair) makes front faces cleanly occlude back wireframe edges and
  // hides internal faces where extruded strokes overlap.
  const fillMaterial = new THREE.MeshBasicMaterial({
    color: FILL_COLOR,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const frontEdgeMaterial = new THREE.LineBasicMaterial({
    color: FRONT_EDGE_COLOR,
    transparent: true,
    opacity: EDGE_BASE_OPACITY,
    depthWrite: false,
  });
  const depthEdgeMaterial = new THREE.LineBasicMaterial({
    color: DEPTH_EDGE_COLOR,
    transparent: true,
    opacity: EDGE_BASE_OPACITY,
    depthWrite: false,
  });
  const emblemHullMaterial = new THREE.MeshBasicMaterial({
    color: EMBLEM_GOLD,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const emblemEdgeMaterial = new THREE.LineBasicMaterial({
    color: EMBLEM_GOLD,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const emblemSpikeMaterial = new THREE.MeshBasicMaterial({
    color: EMBLEM_GOLD,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  // Thicken a centreline stroke into a closed ribbon polygon: offset
  // each vertex along the averaged adjacent-segment normal by
  // halfWidth / cos(half-turn), clamped so sharp turns bevel instead of
  // spiking. Left offsets forward, then right offsets reversed.
  function ribbonPolygon(stroke: GlyphStroke): [number, number][] {
    if (stroke.length < 2) return [];
    const pts: [number, number][] = stroke.map(([u, v]) => [
      (u - 0.5) * GLYPH_WIDTH,
      (v - 0.5) * GLYPH_HEIGHT,
    ]);
    const normals: [number, number][] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const dx = (pts[i + 1] as [number, number])[0] - (pts[i] as [number, number])[0];
      const dy = (pts[i + 1] as [number, number])[1] - (pts[i] as [number, number])[1];
      const len = Math.hypot(dx, dy) || 1;
      normals.push([-dy / len, dx / len]);
    }
    const left: [number, number][] = [];
    const right: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      let nx: number;
      let ny: number;
      let dist: number;
      if (i === 0 || i === pts.length - 1) {
        const n = normals[i === 0 ? 0 : normals.length - 1] as [number, number];
        nx = n[0];
        ny = n[1];
        dist = STROKE_HALF_WIDTH;
      } else {
        const a = normals[i - 1] as [number, number];
        const b = normals[i] as [number, number];
        const sx = a[0] + b[0];
        const sy = a[1] + b[1];
        const sumLen = Math.hypot(sx, sy);
        if (sumLen < 1e-6) {
          nx = a[0];
          ny = a[1];
          dist = STROKE_HALF_WIDTH;
        } else {
          nx = sx / sumLen;
          ny = sy / sumLen;
          dist = STROKE_HALF_WIDTH * Math.min(2.2, 2 / sumLen);
        }
      }
      // Snap ribbon corners on the glyph baseline / cap to the exact
      // edge: a mitered diagonal turn (e.g. N's bottom-right vertex,
      // centreline already at y = 0) would otherwise dip below y = 0
      // and break the shared baseline.
      const cx = (pts[i] as [number, number])[0];
      const cy = (pts[i] as [number, number])[1];
      let ly = cy + ny * dist;
      let ry = cy - ny * dist;
      if (Math.abs(cy + GLYPH_HEIGHT / 2) < 1e-9) {
        ly = Math.max(ly, -GLYPH_HEIGHT / 2);
        ry = Math.max(ry, -GLYPH_HEIGHT / 2);
      } else if (Math.abs(cy - GLYPH_HEIGHT / 2) < 1e-9) {
        ly = Math.min(ly, GLYPH_HEIGHT / 2);
        ry = Math.min(ry, GLYPH_HEIGHT / 2);
      }
      left.push([cx + nx * dist, ly]);
      right.push([cx - nx * dist, ry]);
    }
    return [...left, ...right.reverse()];
  }

  function buildStroke(
    letterGroup: THREE.Group,
    stroke: GlyphStroke,
    frontMaterial: THREE.LineBasicMaterial,
    depthMaterial: THREE.LineBasicMaterial,
  ): void {
    const polygon = ribbonPolygon(stroke);
    if (polygon.length < 3) return;
    const shape = new THREE.Shape(polygon.map(([x, y]) => new THREE.Vector2(x, y)));
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: EXTRUDE_DEPTH,
      bevelEnabled: false,
    });
    const fill = new THREE.Mesh(geometry, fillMaterial);
    fill.renderOrder = 10;
    fill.frustumCulled = false;
    letterGroup.add(fill);
    // EdgesGeometry threshold 1 deg drops the coplanar triangulation
    // diagonals on flat faces. Split segments by z: both endpoints at
    // the front plane get the bright front material; back-face and
    // side-wall (depth) segments get the darker material. The opaque
    // fill's depth buffer then occludes the back segments head-on.
    const allEdges = new THREE.EdgesGeometry(geometry, 1);
    const edgePos = allEdges.getAttribute('position') as THREE.BufferAttribute;
    const frontVerts: number[] = [];
    const depthVerts: number[] = [];
    for (let i = 0; i + 1 < edgePos.count; i += 2) {
      const isFront =
        Math.abs(edgePos.getZ(i) - EXTRUDE_DEPTH) < 1e-4 &&
        Math.abs(edgePos.getZ(i + 1) - EXTRUDE_DEPTH) < 1e-4;
      const target = isFront ? frontVerts : depthVerts;
      target.push(
        edgePos.getX(i), edgePos.getY(i), edgePos.getZ(i),
        edgePos.getX(i + 1), edgePos.getY(i + 1), edgePos.getZ(i + 1),
      );
    }
    const addEdges = (verts: number[], material: THREE.LineBasicMaterial): void => {
      if (verts.length === 0) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
      const lines = new THREE.LineSegments(geo, material);
      lines.renderOrder = 20;
      lines.frustumCulled = false;
      letterGroup.add(lines);
    };
    addEdges(frontVerts, frontMaterial);
    addEdges(depthVerts, depthMaterial);
  }

  // Slowly rotating spiked StarMine wireframe emblem, centred inside
  // the hollow counter of the "D". Mirrors the pooled mines in
  // src/render/mines.ts: dark icosahedron hull, cyan edges, 12 vertex
  // spikes. Built here, parented to the D entry below so it inherits
  // the letter's position, scale, tilt, and Z offset.
  const EMBLEM_RADIUS = 1.1;
  const emblemGroup = new THREE.Group();
  const emblemHullGeometry = new THREE.IcosahedronGeometry(EMBLEM_RADIUS, 0);
  const emblemHull = new THREE.Mesh(emblemHullGeometry, emblemHullMaterial);
  emblemHull.renderOrder = 5;
  emblemHull.frustumCulled = false;
  emblemGroup.add(emblemHull);
  const emblemEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(emblemHullGeometry, 1),
    emblemEdgeMaterial,
  );
  emblemEdges.renderOrder = 6;
  emblemEdges.frustumCulled = false;
  emblemGroup.add(emblemEdges);
  const emblemSpikeGeometry = new THREE.ConeGeometry(
    EMBLEM_RADIUS * 0.18,
    EMBLEM_RADIUS * 0.7,
    6,
  );
  emblemSpikeGeometry.translate(0, EMBLEM_RADIUS * 0.7 * 0.5 + EMBLEM_RADIUS * 0.55, 0);
  const t = (1 + Math.sqrt(5)) / 2;
  const emblemVertexDirs: readonly (readonly [number, number, number])[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const emblemUp = new THREE.Vector3(0, 1, 0);
  for (const dir of emblemVertexDirs) {
    const spike = new THREE.Mesh(
      emblemSpikeGeometry,
      emblemSpikeMaterial,
    );
    spike.quaternion.setFromUnitVectors(
      emblemUp,
      new THREE.Vector3(dir[0], dir[1], dir[2]).normalize(),
    );
    spike.renderOrder = 6;
    spike.frustumCulled = false;
    emblemGroup.add(spike);
  }
  // Total extent (spike tips at 1.25x hull radius) = EMBLEM_DIAMETER
  // glyph units, ~45% of the D counter's inner height. D's counter is
  // centred on the glyph origin (stem inner edge -0.65, bowl inner
  // edge +0.65, top/bottom inner edges +-0.98), so the emblem sits at
  // local (0, 0) at mid-depth, with a gap on every side.
  emblemGroup.scale.setScalar(EMBLEM_DIAMETER / (2.5 * EMBLEM_RADIUS));
  emblemGroup.position.set(0, 0, EXTRUDE_DEPTH / 2);

  const entries: THREE.Group[] = new Array(TEXT.length);
  for (let i = 0; i < TEXT.length; i++) {
    const letterGroup = new THREE.Group();
    const glyph = glyphStrokes(TEXT[i] as string);
    if (glyph) {
      for (const stroke of glyph) {
        buildStroke(letterGroup, stroke, frontEdgeMaterial, depthEdgeMaterial);
      }
    }
    group.add(letterGroup);
    entries[i] = letterGroup;
  }
  (entries[11] as THREE.Group).add(emblemGroup);

  let wasVisible = false;
  let wasAnimating = false;
  let elapsed = 0;
  let emblemAge = 0;
  let prevProgress = 0;
  // Infinity => settlePulse() is 0 and the edge opacity stays at base.
  let settleAge = Infinity;
  let landingPending = false;

  const advances: number[] = new Array(TEXT.length).fill(0);
  const layout: LogoLayout = { scale: 1, positions: [] };
  const layoutInput: LogoLayoutInput = {
    aspect: 1,
    visibleHeight: 0,
    advances,
    letterHeight: 0,
  };
  // Preallocated scratch for projecting the +Z core-face anchor and
  // its left/right edges from world into camera space each frame.
  const anchorCam = new THREE.Vector3();
  const leftCam = new THREE.Vector3();
  const rightCam = new THREE.Vector3();
  const flyPose: LogoLocalPose = { x: 0, y: 0, z: 0 };

  return {
    sync(visible: boolean, dt: number, animate = true): number {
      if (visible && animate && (!wasVisible || !wasAnimating)) elapsed = 0;
      wasVisible = visible;
      wasAnimating = visible && animate;
      const visibleHeight =
        2 * LOGO_PLANE_DISTANCE * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      if (!visible) {
        group.visible = false;
        landingPending = false;
        settleAge = Infinity;
        frontEdgeMaterial.opacity = EDGE_BASE_OPACITY;
        depthEdgeMaterial.opacity = EDGE_BASE_OPACITY;
        return logoTextTopFraction(
          -0.5 * LOGO_LETTER_HEIGHT_FRACTION * visibleHeight,
          visibleHeight,
        );
      }

      if (dt > 0 && animate) elapsed += dt;
      if (dt > 0) emblemAge += dt;
      group.visible = true;

      const letterHeight = LOGO_LETTER_HEIGHT_FRACTION * visibleHeight;
      const unitScale = letterHeight / GLYPH_HEIGHT;

      for (let i = 0; i < TEXT.length; i++) {
        advances[i] =
          GLYPH_ADVANCE * unitScale +
          (i + 1 < TEXT.length && TEXT[i] === 'N' && TEXT[i + 1] === 'E'
            ? N_E_EXTRA_ADVANCE * unitScale
            : 0);
      }

      let landing: LogoLanding;
      if (animate) {
        // Project the +Z core-face anchor (midway between the SCORE
        // glyphs and the face top) and the face's left/right edges onto
        // the logo plane. chaseCamera.update() does not refresh
        // matrixWorldInverse, so refresh it before transforming.
        camera.updateMatrixWorld();
        const faceInFront = camera.position.z > LOGO_CORE_HALF;
        if (faceInFront) {
          anchorCam.set(0, LOGO_ANCHOR_Y, LOGO_CORE_HALF).applyMatrix4(camera.matrixWorldInverse);
          leftCam.set(-LOGO_CORE_HALF, LOGO_ANCHOR_Y, LOGO_CORE_HALF).applyMatrix4(camera.matrixWorldInverse);
          rightCam.set(LOGO_CORE_HALF, LOGO_ANCHOR_Y, LOGO_CORE_HALF).applyMatrix4(camera.matrixWorldInverse);
        }
        const anchor = faceInFront ? projectPointToLogoPlane(anchorCam.x, anchorCam.y, anchorCam.z, LOGO_PLANE_DISTANCE) : null;
        const left = faceInFront ? projectPointToLogoPlane(leftCam.x, leftCam.y, leftCam.z, LOGO_PLANE_DISTANCE) : null;
        const right = faceInFront ? projectPointToLogoPlane(rightCam.x, rightCam.y, rightCam.z, LOGO_PLANE_DISTANCE) : null;
        landing = computeLogoLanding(
          anchor,
          left,
          right,
          visibleHeight * camera.aspect,
          visibleHeight,
          LOGO_TARGET_WIDTH_FRACTION * visibleHeight * camera.aspect,
        );
      } else {
        // Static pause pose: always screen-centred at a fixed fraction
        // of the viewport width, ignoring the core-face anchor.
        landing = pausedLogoLanding(visibleHeight * camera.aspect);
      }

      layoutInput.aspect = camera.aspect;
      layoutInput.visibleHeight = visibleHeight;
      layoutInput.letterHeight = letterHeight;
      layoutInput.targetWidth = landing.targetWidth;
      computeLogoLayout(layoutInput, layout);

      // One shared progress value for every letter: the row centre stays
      // screen-fixed while letter offsets/spacing are uncompressed, so the
      // overall width falls 2.4x -> 1x as depth recedes 5 -> 12 u; the
      // apparent baseline position follows letterFlyY, and glyph size
      // magnifies via depth alone. They stay on one horizontal line.
      // Static (paused) pose: progress forced to 1, the landed pose.
      const progress = animate ? letterProgress(elapsed, LOGO_FLY_DURATION) : 1;
      const depth = letterFlyDepth(progress);

      let landedThisFrame = false;
      if (animate && prevProgress < 1 && progress >= 1) {
        settleAge = 0;
        landingPending = true;
        landedThisFrame = true;
      } else if (!animate || progress < 1) {
        // Pause forces progress 1 but never pulses; flying keeps the
        // pulse at 0 via settleAge = Infinity.
        settleAge = Infinity;
      }
      if (!landedThisFrame && animate && progress >= 1 && dt > 0) {
        settleAge += dt;
      }
      const landed = animate && progress >= 1;
      const pulse = landed ? settlePulse(settleAge) : 0;
      frontEdgeMaterial.opacity = EDGE_BASE_OPACITY + 0.15 * pulse;
      depthEdgeMaterial.opacity = EDGE_BASE_OPACITY + 0.15 * pulse;

      const meshScale = unitScale * layout.scale;
      const landY = landing.centerY;
      // One shared flyY and meshScale for every letter, so "3D" sits
      // on exactly the same baseline and cap-height scale as STARMINES.
      const flyY = letterFlyY(progress, visibleHeight, letterHeight, landY);

      // Mine emblem is parented to the D entry, so only its in-place
      // rotation needs updating here.
      emblemGroup.rotation.set(emblemAge * 0.5, emblemAge * 0.7, emblemAge * 0.3);

      let textTopFraction = logoTextTopFraction(
        -0.5 * LOGO_LETTER_HEIGHT_FRACTION * visibleHeight,
        visibleHeight,
      );
      for (let i = 0; i < TEXT.length; i++) {
        const letterGroup = entries[i] as THREE.Group;
        // layout.positions are left edges; glyph geometry is centred
        // on x = 0, so shift by half the glyph width. Geometry is
        // already vertically centred on y = 0.
        const x = (layout.positions[i] as number) + landing.centerX + 0.5 * GLYPH_WIDTH * meshScale;
        apparentToLogoLocal(x, flyY, depth, LOGO_PLANE_DISTANCE, flyPose, landing.centerX);
        // Y-axis tilt only for "3D" — it preserves y, so the shared
        // flyY baseline and meshScale cap height are untouched.
        letterGroup.rotation.y =
          TEXT[i] === '3' || TEXT[i] === 'D'
            ? THREE.MathUtils.degToRad(ACCENT_TILT_Y)
            : 0;
        letterGroup.position.set(flyPose.x, flyPose.y, flyPose.z);
        letterGroup.scale.setScalar(meshScale);
        textTopFraction = logoTextTopFraction(landY, visibleHeight);
      }
      prevProgress = progress;
      return textTopFraction;
    },
    settlePulse(): number {
      return settlePulse(settleAge);
    },
    takeLanding(): boolean {
      const pending = landingPending;
      landingPending = false;
      return pending;
    },
  };
}
