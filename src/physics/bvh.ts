import * as THREE from 'three';
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
  StaticGeometryGenerator,
  type MeshBVH,
} from 'three-mesh-bvh';
import { GenerateMeshBVHWorker } from 'three-mesh-bvh/worker';

// Accelerate every raycast in the app (camera collision, future picking).
THREE.Mesh.prototype.raycast = acceleratedRaycast;
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;

export interface CollisionWorld {
  /** Single merged mesh holding the BVH; invisible, world-space. */
  collider: THREE.Mesh;
  bvh: MeshBVH;
}

/**
 * Merges every mesh under `collisionRoot` into one world-space geometry and
 * builds its BVH on a web worker so the main thread never freezes
 * (spec Phase 2 Step 2).
 */
export async function buildCollisionWorld(collisionRoot: THREE.Object3D): Promise<CollisionWorld> {
  // StaticGeometryGenerator collects meshes with traverseVisible() in its
  // constructor — the collision group is intentionally invisible, so visibility
  // must be flipped on while the generator walks it.
  collisionRoot.updateMatrixWorld(true);
  const wasVisible = collisionRoot.visible;
  collisionRoot.visible = true;
  const generator = new StaticGeometryGenerator(collisionRoot);
  collisionRoot.visible = wasVisible;
  generator.attributes = ['position'];
  const geometry = generator.generate();

  const worker = new GenerateMeshBVHWorker();
  try {
    const bvh = await worker.generate(geometry);
    geometry.boundsTree = bvh;

    const collider = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true }),
    );
    collider.name = 'collision-world';
    collider.visible = false;
    return { collider, bvh };
  } finally {
    worker.dispose();
  }
}
