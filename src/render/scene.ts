import * as THREE from 'three';
import { verticalFovForAspect } from './cameraFraming';

export interface RenderScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  resize: (width: number, height: number) => void;
}

export function createScene(container: HTMLElement): RenderScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.FogExp2(0x000000, 0.008);

  const camera = new THREE.PerspectiveCamera(
    verticalFovForAspect(window.innerWidth / Math.max(1, window.innerHeight)),
    window.innerWidth / Math.max(1, window.innerHeight),
    0.1,
    500,
  );

  const resize = (width: number, height: number): void => {
    camera.aspect = width / Math.max(1, height);
    camera.fov = verticalFovForAspect(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };

  return { renderer, scene, camera, resize };
}
