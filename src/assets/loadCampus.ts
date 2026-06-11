import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createPlaceholderCampus } from './placeholders';

/**
 * Campus loader (spec Phase 1 deliverable, built in Phase 2).
 *
 * Contract: the Blender pipeline drops `campus_visual.glb` and
 * `campus_collision.glb` (Draco-compressed, KTX2 textures) into
 * /public/assets/. When present they load with NO code change; when absent the
 * placeholder campus renders instead. The console logs which path was taken.
 */

const VISUAL_URL = '/assets/campus_visual.glb';
const COLLISION_URL = '/assets/campus_collision.glb';

export interface CampusAssets {
  /** What the player sees. */
  visual: THREE.Group;
  /** Invisible simplified geometry that feeds the collision BVH. */
  collision: THREE.Group;
  /** Highlightable building meshes (carry a hidden outline in userData). */
  buildings: THREE.Mesh[];
  usingPlaceholders: boolean;
}

export async function loadCampus(renderer: THREE.WebGLRenderer): Promise<CampusAssets> {
  const dracoLoader = new DRACOLoader().setDecoderPath('/draco/');
  const ktx2Loader = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer);
  const gltfLoader = new GLTFLoader()
    .setDRACOLoader(dracoLoader)
    .setKTX2Loader(ktx2Loader);

  try {
    const [visualGltf, collisionGltf] = await Promise.all([
      gltfLoader.loadAsync(VISUAL_URL),
      gltfLoader.loadAsync(COLLISION_URL),
    ]);
    const collision = collisionGltf.scene;
    collision.visible = false;
    console.info('[loadCampus] loaded real campus assets from /assets/');
    // Building list/highlights for real assets follow the naming convention
    // defined in docs/ASSET_SPEC.md (Phase 1); none are tagged yet.
    return { visual: visualGltf.scene, collision, buildings: [], usingPlaceholders: false };
  } catch (error) {
    console.info(
      '[loadCampus] real assets unavailable — rendering placeholder campus.',
      `(${error instanceof Error ? error.message : String(error)})`,
    );
    const placeholder = createPlaceholderCampus();
    return { ...placeholder, usingPlaceholders: true };
  } finally {
    dracoLoader.dispose();
  }
}
