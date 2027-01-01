import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import type { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import {
  LOGO_EXTRUDE_DEPTH_FRACTION,
  LOGO_FLY_DURATION,
  LOGO_FLY_STAGGER,
  LOGO_LETTER_HEIGHT_FRACTION,
  LOGO_PLANE_DISTANCE,
  computeLogoLayout,
  letterFlyY,
  letterProgress,
} from './logoMath';
import type { LogoLayout, LogoLayoutInput } from './logoMath';

declare global {
  interface ImportMeta {
    readonly env: { readonly BASE_URL: string };
  }
}

export interface Logo {
  sync: (visible: boolean, dt: number) => void;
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
  let elapsed = 0;

  const advances100: number[] = new Array(TEXT.length).fill(0);
  const entries: (LetterEntry | undefined)[] = new Array(TEXT.length).fill(undefined);
  const advances: number[] = new Array(TEXT.length).fill(0);
  // Tallest glyph top (size-100 units) across the string; the landed
  // baseline sits half that above the viewport centre so cap letters
  // centre vertically while every letter shares one baseline.
  let capTop100 = 0;
  const layout: LogoLayout = { scale: 1, positions: [] };
  const layoutInput: LogoLayoutInput = {
    aspect: 1,
    visibleHeight: 0,
    advances,
    letterHeight: 0,
  };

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
    sync(visible: boolean, dt: number): void {
      if (visible && !wasVisible) elapsed = 0;
      wasVisible = visible;
      if (!built || !visible) {
        group.visible = false;
        return;
      }

      if (dt > 0) elapsed += dt;
      group.visible = true;

      const visibleHeight =
        2 * LOGO_PLANE_DISTANCE * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const letterHeight = LOGO_LETTER_HEIGHT_FRACTION * visibleHeight;
      const unitScale = letterHeight / 100;

      for (let i = 0; i < TEXT.length; i++) {
        advances[i] = (advances100[i] as number) * unitScale;
      }

      layoutInput.aspect = camera.aspect;
      layoutInput.visibleHeight = visibleHeight;
      layoutInput.letterHeight = letterHeight;
      computeLogoLayout(layoutInput, layout);

      for (let i = 0; i < TEXT.length; i++) {
        const entry = entries[i];
        if (!entry) continue;
        const meshScale = unitScale * layout.scale;
        const x = (layout.positions[i] as number) + entry.centerX100 * meshScale;
        // Common baseline: half the cap height above the viewport centre.
        const landY = -0.5 * capTop100 * meshScale;
        const y = letterFlyY(
          letterProgress(elapsed, i, LOGO_FLY_DURATION, LOGO_FLY_STAGGER),
          visibleHeight,
          letterHeight,
          landY,
        );
        entry.mesh.position.set(x, y, 0);
        entry.mesh.scale.setScalar(meshScale);
      }
    },
  };
}
