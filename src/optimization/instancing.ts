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

const tempMatrix = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();
const tempScale = new THREE.Vector3();

export function createInstancedTrees(count: number, area: ScatterArea): THREE.Group {
  const group = new THREE.Group();
  group.name = `instanced-trees(${count})`;

  const trunkGeometry = new THREE.CylinderGeometry(0.15, 0.22, 1.6, 5);
  trunkGeometry.translate(0, 0.8, 0);
  const canopyGeometry = new THREE.ConeGeometry(1.1, 2.6, 7);
  canopyGeometry.translate(0, 2.6, 0);

  const trunks = new THREE.InstancedMesh(
    trunkGeometry,
    createCelMaterial({ color: 0x7a5b3a }),
    count,
  );
  const canopies = new THREE.InstancedMesh(
    canopyGeometry,
    createCelMaterial({ color: 0x3f7d46 }),
    count,
  );
  trunks.name = 'tree-trunks';
  canopies.name = 'tree-canopies';

  // Deterministic placement (seeded LCG) so reloads look identical.
  let seed = 1337;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };

  let placed = 0;
  let attempts = 0;
  while (placed < count && attempts < count * 20) {
    attempts++;
    const x = (random() * 2 - 1) * area.halfSize;
    const z = (random() * 2 - 1) * area.halfSize;
    const blocked = area.exclusions.some(
      (e) => x > e.minX && x < e.maxX && z > e.minZ && z < e.maxZ,
    );
    if (blocked) continue;

    const scale = 0.7 + random() * 0.8;
    tempPosition.set(x, 0, z);
    tempQuaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), random() * Math.PI * 2);
    tempScale.setScalar(scale);
    tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
    trunks.setMatrixAt(placed, tempMatrix);
    canopies.setMatrixAt(placed, tempMatrix);
    placed++;
  }
  trunks.count = placed;
  canopies.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;

  group.add(trunks, canopies);
  return group;
}
