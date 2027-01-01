import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import type { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import {
  LOGO_ANCHOR_Y,
  LOGO_CORE_HALF,
  LOGO_EXTRUDE_DEPTH_FRACTION,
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
} from './logoMath';
import type { LogoLayout, LogoLayoutInput, LogoLanding, LogoLocalPose } from './logoMath';

declare global {
  interface ImportMeta {
    readonly env: { readonly BASE_URL: string };
  }
}

export interface Logo {
  sync: (visible: boolean, dt: number, animate?: boolean) => number;
}

const TEXT = 'StarMines 3D';

interface LetterEntry {
  mesh: THREE.Mesh;
  centerX100: number;
}

export function createLogo(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Logo {
  scene.add(camera);

  const group = new THREE.Group();
  group.position.z = -LOGO_PLANE_DISTANCE;
  group.visible = false;
  camera.add(group);

  let built = false;
  let wasVisible = false;
  let wasAnimating = false;
  let elapsed = 0;

  const advances100: number[] = new Array(TEXT.length).fill(0);
  const entries: (LetterEntry | undefined)[] = new Array(TEXT.length).fill(undefined);
  const advances: number[] = new Array(TEXT.length).fill(0);
  // Tallest glyph top (size-100 units) across the string; the landed
  // baseline sits half that below the landing centre so cap letters
  // centre vertically on it while every letter shares one baseline.
  let capTop100 = 0;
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

  function onLoad(font: Font): void {
    // TextGeometry/ExtrudeGeometry groups: 0 = front/back lids, 1 = side
    // (extrusion) walls. Solid red front face, solid white extrusion.
    // transparent: true (opacity 1) puts the logo in the transparent
    // pass, after the arena's transparent grid lines; renderOrder 20
    // draws it last. The front lid depth-tests and depth-writes (it is
    // in front of the arena), so the extrusion walls behind it are
    // occluded wherever the front face covers them instead of showing
    // through as white lines inside the red letters.
    const frontMaterial = new THREE.MeshBasicMaterial({
      color: 0xff2244,
      transparent: true,
      depthWrite: true,
      depthTest: true,
    });
    // DoubleSide: the extrusion walls are edge-on from the camera, so
    // FrontSide culling intermittently drops their triangles and leaves
    // dashed white lines in the letter borders. With depth testing they
    // only survive as a rim beyond the front silhouette.
    const sideMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: true,
    });

    const unit = 100 / font.data.resolution;
    for (let i = 0; i < TEXT.length; i++) {
      const ch = TEXT[i] as string;
      const glyph = font.data.glyphs[ch];
      advances100[i] = glyph ? glyph.ha * unit : 0;
      if (ch === ' ' || !glyph) continue;

      const geometry = new TextGeometry(ch, {
        font,
        size: 100,
        depth: 100 * LOGO_EXTRUDE_DEPTH_FRACTION,
        curveSegments: 8,
        bevelEnabled: false,
      });
      geometry.computeBoundingBox();
      const bbox = geometry.boundingBox;
      if (!bbox) continue;

      const centerX100 = (bbox.min.x + bbox.max.x) / 2;
      const centerZ100 = (bbox.min.z + bbox.max.z) / 2;
      // Centre horizontally/depth only: leave Y untouched so geometry
      // y = 0 stays the shared font baseline for every letter.
      geometry.translate(-centerX100, 0, -centerZ100);
      if (bbox.max.y > capTop100) capTop100 = bbox.max.y;

      const mesh = new THREE.Mesh(geometry, [frontMaterial, sideMaterial]);
      mesh.renderOrder = 20;
      mesh.frustumCulled = false;
      group.add(mesh);

      entries[i] = { mesh, centerX100 };
    }

    built = true;
    if (wasVisible) elapsed = 0;
  }

  function onError(err: unknown): void {
    console.error('Failed to load logo font:', err);
  }

  new FontLoader().load(
    `${import.meta.env.BASE_URL}fonts/audiowide.typeface.json`,
    onLoad,
    undefined,
    onError,
  );

  return {
    sync(visible: boolean, dt: number, animate = true): number {
      if (visible && animate && (!wasVisible || !wasAnimating)) elapsed = 0;
      wasVisible = visible;
      wasAnimating = visible && animate;
      const visibleHeight =
        2 * LOGO_PLANE_DISTANCE * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      if (!built || !visible) {
        group.visible = false;
        return logoTextTopFraction(
          -0.5 * LOGO_LETTER_HEIGHT_FRACTION * visibleHeight,
          visibleHeight,
        );
      }

      if (dt > 0 && animate) elapsed += dt;
      group.visible = true;

      const letterHeight = LOGO_LETTER_HEIGHT_FRACTION * visibleHeight;
      const unitScale = letterHeight / 100;

      for (let i = 0; i < TEXT.length; i++) {
        advances[i] = (advances100[i] as number) * unitScale;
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
      let textTopFraction = logoTextTopFraction(
        -0.5 * LOGO_LETTER_HEIGHT_FRACTION * visibleHeight,
        visibleHeight,
      );
      for (let i = 0; i < TEXT.length; i++) {
        const entry = entries[i];
        if (!entry) continue;
        const meshScale = unitScale * layout.scale;
        const x = (layout.positions[i] as number) + landing.centerX + entry.centerX100 * meshScale;
        // Common baseline: half the cap height below the landing centre.
        const landY = landing.centerY - 0.5 * capTop100 * meshScale;
        textTopFraction = logoTextTopFraction(landY, visibleHeight);
        const y = letterFlyY(progress, visibleHeight, letterHeight, landY);
        apparentToLogoLocal(x, y, depth, LOGO_PLANE_DISTANCE, flyPose, landing.centerX);
        entry.mesh.position.set(flyPose.x, flyPose.y, flyPose.z);
        entry.mesh.scale.setScalar(meshScale);
      }
      return textTopFraction;
    },
  };
}
