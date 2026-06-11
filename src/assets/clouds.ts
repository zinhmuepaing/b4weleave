import * as THREE from 'three';

/**
 * Flat blob clouds over the campus — Messenger's sky is a solid teal with
 * lighter flat cloud shapes. Each cloud is three squashed sphere blobs; the
 * whole sky is one InstancedMesh (one draw call). Static, unlit, no loop
 * involvement.
 */

const CLOUD_COUNT = 8;
const BLOBS_PER_CLOUD = 3;

export function createClouds(): THREE.InstancedMesh {
  const geometry = new THREE.SphereGeometry(1, 12, 8);
  const material = new THREE.MeshBasicMaterial({ color: 0xddf1ec });
  const clouds = new THREE.InstancedMesh(geometry, material, CLOUD_COUNT * BLOBS_PER_CLOUD);
  clouds.name = 'clouds';

  let seed = 4242;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };

  const matrix = new THREE.Matrix4();
  let index = 0;
  for (let cloud = 0; cloud < CLOUD_COUNT; cloud++) {
    const cx = (random() * 2 - 1) * 700;
    const cz = (random() * 2 - 1) * 650;
    const cy = 170 + random() * 80;
    const size = 22 + random() * 22;
    for (let blob = 0; blob < BLOBS_PER_CLOUD; blob++) {
      const offset = (blob - 1) * size * 0.8;
      const blobScale = size * (blob === 1 ? 1 : 0.62 + random() * 0.18);
      matrix.makeScale(blobScale, blobScale * 0.28, blobScale * 0.55);
      matrix.setPosition(cx + offset, cy + (blob === 1 ? 2 : 0), cz + (random() - 0.5) * 8);
      clouds.setMatrixAt(index++, matrix);
    }
  }
  clouds.instanceMatrix.needsUpdate = true;
  return clouds;
}
