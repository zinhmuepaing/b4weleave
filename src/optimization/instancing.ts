import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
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

/** Stylized palm crown: radiating squashed cones merged into one geometry. */
function buildPalmCrownGeometry(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const FROND_COUNT = 6;
  for (let i = 0; i < FROND_COUNT; i++) {
    const frond = new THREE.ConeGeometry(0.35, 2.4, 4);
    frond.scale(1, 1, 0.28); // flatten into a blade
    frond.rotateX(Math.PI / 2 + 0.55); // lay outward, drooping
    frond.translate(0, 0, 1.0);
    frond.rotateY((i / FROND_COUNT) * Math.PI * 2);
    frond.translate(0, 5.3, 0);
    fronds.push(frond);
  }
  return mergeGeometries(fronds);
}

/**
 * Trees at explicit positions (e.g. the asset pipeline's campus_trees.json).
 * ~40% render as palms (real TP is full of them — docs/TP_AESTHETIC.md);
 * the rest as broadleaf cones. Five draw calls total.
 */
export function createTreesFromInstances(instances: TreeInstance[]): THREE.Group {
  const group = new THREE.Group();
  group.name = `instanced-trees(${instances.length})`;

  const palms: TreeInstance[] = [];
  const broadleaf: TreeInstance[] = [];
  instances.forEach((tree, index) => (index % 5 < 2 ? palms : broadleaf).push(tree));

  const trunkGeometry = new THREE.CylinderGeometry(0.15, 0.22, 1.6, 5);
  trunkGeometry.translate(0, 0.8, 0);
  const canopyGeometry = new THREE.ConeGeometry(1.1, 2.6, 7);
  canopyGeometry.translate(0, 2.6, 0);
  const trunks = new THREE.InstancedMesh(
    trunkGeometry,
    createCelMaterial({ color: 0x7a5b3a }),
    broadleaf.length,
  );
  const canopies = new THREE.InstancedMesh(
    canopyGeometry,
    createCelMaterial({ color: 0x4f9655 }),
    broadleaf.length,
  );
  trunks.name = 'tree-trunks';
  canopies.name = 'tree-canopies';

  const palmTrunkGeometry = new THREE.CylinderGeometry(0.09, 0.16, 5.4, 5);
  palmTrunkGeometry.translate(0, 2.7, 0);
  const palmTrunks = new THREE.InstancedMesh(
    palmTrunkGeometry,
    createCelMaterial({ color: 0x8a7355 }),
    palms.length,
  );
  const palmCrowns = new THREE.InstancedMesh(
    buildPalmCrownGeometry(),
    createCelMaterial({ color: 0x3e8a4d }),
    palms.length,
  );
  palmTrunks.name = 'palm-trunks';
  palmCrowns.name = 'palm-crowns';

  // Soft contact-shadow disc under every tree (flat translucent black;
  // depthWrite stops overlapping discs from double-darkening).
  const shadowGeometry = new THREE.CircleGeometry(1.25, 12);
  shadowGeometry.rotateX(-Math.PI / 2);
  shadowGeometry.translate(0, 0.19, 0);
  const shadows = new THREE.InstancedMesh(shadowGeometry, groundShadowMaterial(), instances.length);
  shadows.name = 'tree-shadows';

  const random = makeRandom(7919);
  const place = (
    tree: TreeInstance,
    index: number,
    shadowIndex: number,
    ...meshes: THREE.InstancedMesh[]
  ): void => {
    tempPosition.set(tree.x, 0, tree.z);
    tempQuaternion.setFromAxisAngle(upAxis, random() * Math.PI * 2);
    tempScale.setScalar(tree.s);
    tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
    for (const mesh of meshes) mesh.setMatrixAt(index, tempMatrix);
    shadows.setMatrixAt(shadowIndex, tempMatrix);
  };
  let shadowIndex = 0;
  broadleaf.forEach((tree, index) => place(tree, index, shadowIndex++, trunks, canopies));
  palms.forEach((tree, index) => place(tree, index, shadowIndex++, palmTrunks, palmCrowns));

  for (const mesh of [trunks, canopies, palmTrunks, palmCrowns, shadows]) {
    mesh.instanceMatrix.needsUpdate = true;
  }
  group.add(trunks, canopies, palmTrunks, palmCrowns, shadows);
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
