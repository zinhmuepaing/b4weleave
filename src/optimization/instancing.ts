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

  // Soft contact-shadow disc under each tree (flat translucent black;
  // depthWrite stops overlapping discs from double-darkening).
  const shadowGeometry = new THREE.CircleGeometry(1.25, 12);
  shadowGeometry.rotateX(-Math.PI / 2);
  shadowGeometry.translate(0, 0.19, 0);
  const shadows = new THREE.InstancedMesh(shadowGeometry, groundShadowMaterial(), instances.length);
  shadows.name = 'tree-shadows';

  const random = makeRandom(7919);
  instances.forEach((tree, index) => {
    tempPosition.set(tree.x, 0, tree.z);
    tempQuaternion.setFromAxisAngle(upAxis, random() * Math.PI * 2);
    tempScale.setScalar(tree.s);
    tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
    trunks.setMatrixAt(index, tempMatrix);
    canopies.setMatrixAt(index, tempMatrix);
    shadows.setMatrixAt(index, tempMatrix);
  });
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  shadows.instanceMatrix.needsUpdate = true;

  group.add(trunks, canopies, shadows);
  return group;
}

export function groundShadowMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: 0x1c2a22,
    transparent: true,
    opacity: 0.2,
    depthWrite: true,
  });
}

export interface PropInstances {
  lamps: Array<{ x: number; z: number }>;
  /** ry: yaw so the bench back faces away from its path. */
  benches: Array<{ x: number; z: number; ry: number }>;
  cones: Array<{ x: number; z: number }>;
}

/**
 * Path-side props (lamps, benches, cones) from the asset pipeline's
 * campus_props.json. Six draw calls total regardless of prop count.
 */
export function createPropsFromInstances(props: PropInstances): THREE.Group {
  const group = new THREE.Group();
  group.name = 'instanced-props';

  const poleGeometry = new THREE.CylinderGeometry(0.07, 0.1, 4.0, 6);
  poleGeometry.translate(0, 2.0, 0);
  const headGeometry = new THREE.SphereGeometry(0.27, 10, 8);
  headGeometry.translate(0, 4.1, 0);
  const poles = new THREE.InstancedMesh(
    poleGeometry,
    createCelMaterial({ color: 0x59606b }),
    props.lamps.length,
  );
  // Unlit basic material = the head reads as glowing, Messenger-style.
  const heads = new THREE.InstancedMesh(
    headGeometry,
    new THREE.MeshBasicMaterial({ color: 0xf7e8b0 }),
    props.lamps.length,
  );
  poles.name = 'lamp-poles';
  heads.name = 'lamp-heads';
  props.lamps.forEach((lamp, index) => {
    tempMatrix.makeTranslation(lamp.x, 0, lamp.z);
    poles.setMatrixAt(index, tempMatrix);
    heads.setMatrixAt(index, tempMatrix);
  });

  const seatGeometry = new THREE.BoxGeometry(1.7, 0.1, 0.45);
  seatGeometry.translate(0, 0.45, 0);
  const backGeometry = new THREE.BoxGeometry(1.7, 0.45, 0.08);
  backGeometry.translate(0, 0.72, -0.21);
  const seats = new THREE.InstancedMesh(
    seatGeometry,
    createCelMaterial({ color: 0x9c7350 }),
    props.benches.length,
  );
  const backs = new THREE.InstancedMesh(
    backGeometry,
    createCelMaterial({ color: 0x8a6444 }),
    props.benches.length,
  );
  seats.name = 'bench-seats';
  backs.name = 'bench-backs';
  props.benches.forEach((bench, index) => {
    tempPosition.set(bench.x, 0, bench.z);
    tempQuaternion.setFromAxisAngle(upAxis, bench.ry);
    tempScale.setScalar(1);
    tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
    seats.setMatrixAt(index, tempMatrix);
    backs.setMatrixAt(index, tempMatrix);
  });

  const coneGeometry = new THREE.ConeGeometry(0.22, 0.55, 9);
  coneGeometry.translate(0, 0.275, 0);
  const cones = new THREE.InstancedMesh(
    coneGeometry,
    createCelMaterial({ color: 0xe8702c }),
    props.cones.length,
  );
  cones.name = 'traffic-cones';
  props.cones.forEach((cone, index) => {
    tempMatrix.makeTranslation(cone.x, 0, cone.z);
    cones.setMatrixAt(index, tempMatrix);
  });

  for (const mesh of [poles, heads, seats, backs, cones]) {
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }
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
