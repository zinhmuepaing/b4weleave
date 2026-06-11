import * as THREE from 'three';
import { createCelMaterial } from '../shaders/celShade.glsl';

/**
 * Instanced prop rendering (spec Phase 4 Step 2): every copy of a prop type is
 * drawn in a single GPU call via InstancedMesh. The placeholder forest is two
 * draw calls total — one for all trunks, one for all canopies — regardless of
 * tree count. Props deliberately have no collision geometry (spec Phase 1
 * Step 2: collision stays minimal — floors, ramps, walls only).
 */

export interface ScatterArea {
  /** Half-size of the square scatter region, centered on origin. */
  halfSize: number;
  /** Axis-aligned exclusion rectangles (building footprints, paths). */
  exclusions: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
}

/** One tree placement; `s` is a uniform scale factor. */
export interface TreeInstance {
  x: number;
  z: number;
  s: number;
}

const tempMatrix = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();
const tempScale = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);

// Deterministic LCG so reloads look identical.
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/** Trees at explicit positions (e.g. the asset pipeline's campus_trees.json). */
export function createTreesFromInstances(instances: TreeInstance[]): THREE.Group {
  const group = new THREE.Group();
  group.name = `instanced-trees(${instances.length})`;

  const trunkGeometry = new THREE.CylinderGeometry(0.15, 0.22, 1.6, 5);
  trunkGeometry.translate(0, 0.8, 0);
  const canopyGeometry = new THREE.ConeGeometry(1.1, 2.6, 7);
  canopyGeometry.translate(0, 2.6, 0);

  const trunks = new THREE.InstancedMesh(
    trunkGeometry,
    createCelMaterial({ color: 0x7a5b3a }),
    instances.length,
  );
  const canopies = new THREE.InstancedMesh(
    canopyGeometry,
    createCelMaterial({ color: 0x4f9655 }),
    instances.length,
  );
  trunks.name = 'tree-trunks';
  canopies.name = 'tree-canopies';

  const random = makeRandom(7919);
  instances.forEach((tree, index) => {
    tempPosition.set(tree.x, 0, tree.z);
    tempQuaternion.setFromAxisAngle(upAxis, random() * Math.PI * 2);
    tempScale.setScalar(tree.s);
    tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
    trunks.setMatrixAt(index, tempMatrix);
    canopies.setMatrixAt(index, tempMatrix);
  });
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;

  group.add(trunks, canopies);
  return group;
}

/** Random scatter inside a square region (placeholder campus). */
export function createInstancedTrees(count: number, area: ScatterArea): THREE.Group {
  const random = makeRandom(1337);
  const instances: TreeInstance[] = [];
  let attempts = 0;
  while (instances.length < count && attempts < count * 20) {
    attempts++;
    const x = (random() * 2 - 1) * area.halfSize;
    const z = (random() * 2 - 1) * area.halfSize;
    const blocked = area.exclusions.some(
      (e) => x > e.minX && x < e.maxX && z > e.minZ && z < e.maxZ,
    );
    if (blocked) continue;
    instances.push({ x, z, s: 0.7 + random() * 0.8 });
  }
  return createTreesFromInstances(instances);
}
