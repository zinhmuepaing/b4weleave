import * as THREE from 'three';

export function createCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    2000,
  );
  // Debug start position: high enough to see the whole placeholder campus.
  camera.position.set(60, 45, 60);
  camera.lookAt(0, 0, 0);
  return camera;
}
