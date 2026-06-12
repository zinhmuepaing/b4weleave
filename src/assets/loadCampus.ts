import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createPlaceholderCampus } from './placeholders';
import { createCelMaterial } from '../shaders/celShade.glsl';
import { createOutlineMesh } from '../shaders/outline.glsl';
import {
  createPropsFromInstances,
  createTreesFromInstances,
  type PropInstances,
  type TreeInstance,
} from '../optimization/instancing';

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

/**
 * Messenger-palette regrade, applied at load so the Blender pipeline needs no
 * rerun. Hex values are sRGB picks from the `Messenger Gameplay_UI/` reference
 * frames: sage lawns instead of saturated lime, grey-green asphalt, warm
 * granite footways. Building bodies/accents keep their pipeline colors (the
 * real-TP whites already match the reference's cream walls).
 */
const COLOR_OVERRIDES: Record<string, number> = {
  Ground: 0x97b06e, // sage lawn
  GrassPatches: 0x87a25f, // deeper hand-painted patches
  Pitches: 0x8db380, // sports turf, desaturated
  Paths_footway: 0xc7c9bd, // warm granite
  Paths_steps: 0xb4b7ab,
  Paths_service: 0x9aa49d, // grey-green asphalt like the reference street
  Paths_unclassified: 0x9aa49d,
};

export interface CampusAssets {
  /** What the player sees. */
  visual: THREE.Group;
  /** Invisible simplified geometry that feeds the collision BVH. */
  collision: THREE.Group;
  /** Highlightable building meshes (carry a hidden outline in userData). */
  buildings: THREE.Mesh[];
  /** Where the avatar should drop in (clear of collision geometry). */
  spawn: THREE.Vector3;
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
    const visual = visualGltf.scene;
    // The app has no real-time lights (lighting is baked / cel-banded), so
    // glTF PBR materials would render black. Swap each one for the cel
    // material, keeping its base color and baked texture.
    visual.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (object.name === 'Shadows') {
        // Building cast shadows: flat translucent black. depthWrite makes
        // overlapping shadow triangles darken only once. Excluded from the
        // ink pass — painted shadows have no contour lines in the reference.
        object.material = new THREE.MeshBasicMaterial({
          color: 0x1c2a22,
          transparent: true,
          opacity: 0.2,
          depthWrite: true,
          side: THREE.DoubleSide,
        });
        object.userData.noInk = true;
      } else if (object.material instanceof THREE.MeshStandardMaterial) {
        const { map } = object.material;
        const override = COLOR_OVERRIDES[object.name];
        const color = override !== undefined ? new THREE.Color(override) : object.material.color;
        object.material = createCelMaterial({ color, map });
      }
    });
    console.info('[loadCampus] loaded real campus assets from /assets/');

    // Highlightable buildings follow the ASSET_SPEC naming convention:
    // every `Building_*` mesh gets the cel silhouette plus a toggleable
    // navigation outline (same decoration as the placeholder campus).
    // `Building_*_win` are the per-building glazing meshes — not buildings.
    // Collect first — adding outline children mid-traverse would make the
    // traversal visit them, and their names also start with `Building_`.
    const buildings: THREE.Mesh[] = [];
    const glazing = new Map<string, THREE.Mesh>();
    visual.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.startsWith('Building_')) return;
      if (object.name.endsWith('_win')) glazing.set(object.name, object);
      else buildings.push(object);
    });
    for (const building of buildings) {
      // Contour lines come from the screen-space ink pass (src/core/postfx.ts)
      // — no per-building hull. Only the navigation highlight keeps a hull,
      // flagged noInk so the ink pass doesn't re-outline the outline.
      const highlight = createOutlineMesh(building, { thickness: 0.3, color: 0xffb14d });
      highlight.visible = false;
      highlight.userData.noInk = true;
      building.add(highlight);
      building.userData.highlightOutline = highlight;

      // Spec Phase 4 LOD: ribbon glazing renders only near the building.
      // The LOD sits at the footprint center (geometry is in world coords,
      // objects at the origin) and swaps the _win mesh for nothing at 320m.
      const win = glazing.get(`${building.name}_win`);
      if (win) {
        win.geometry.computeBoundingBox();
        const center = win.geometry.boundingBox!.getCenter(new THREE.Vector3());
        const lod = new THREE.LOD();
        lod.position.copy(center);
        win.removeFromParent();
        win.position.copy(center).negate();
        lod.addLevel(win, 0);
        lod.addLevel(new THREE.Object3D(), 320);
        visual.add(lod);
      }
    }
    // OSM-named buildings (label custom prop → glTF extras → userData) sort
    // ahead of the anonymous ones so the UI panel leads with real names.
    buildings.sort((a, b) => {
      const aLabeled = typeof a.userData.label === 'string' ? 0 : 1;
      const bLabeled = typeof b.userData.label === 'string' ? 0 : 1;
      return aLabeled - bLabeled || a.name.localeCompare(b.name);
    });

    // Tree instances come from the asset pipeline as plain positions
    // (public/assets/campus_trees.json) and render as two draw calls via
    // InstancedMesh. Optional: massing-only exports just have no trees.
    try {
      const response = await fetch('/assets/campus_trees.json');
      if (response.ok) {
        const { trees } = (await response.json()) as { trees: TreeInstance[] };
        visual.add(createTreesFromInstances(trees));
        console.info(`[loadCampus] planted ${trees.length} instanced trees`);
      }
    } catch {
      console.info('[loadCampus] no campus_trees.json — skipping trees');
    }

    // Lamps, benches, cones along the path network — same instanced pattern.
    try {
      const response = await fetch('/assets/campus_props.json');
      if (response.ok) {
        const props = (await response.json()) as PropInstances;
        visual.add(createPropsFromInstances(props));
        console.info(
          `[loadCampus] placed ${props.lamps.length} lamps, ` +
            `${props.benches.length} benches, ${props.cones.length} cones`,
        );
      }
    } catch {
      console.info('[loadCampus] no campus_props.json — skipping props');
    }

    // The Blender pipeline ships a `Spawn` empty on clear ground; the offset
    // gives the capsule a short drop-in. Fallback for pre-Spawn exports.
    const spawnNode = visual.getObjectByName('Spawn');
    const spawn = spawnNode
      ? spawnNode.position.clone().add(new THREE.Vector3(0, 3, 0))
      : new THREE.Vector3(0, 4, 40);

    return { visual, collision, buildings, spawn, usingPlaceholders: false };
  } catch (error) {
    console.info(
      '[loadCampus] real assets unavailable — rendering placeholder campus.',
      `(${error instanceof Error ? error.message : String(error)})`,
    );
    const placeholder = createPlaceholderCampus();
    return { ...placeholder, spawn: new THREE.Vector3(0, 4, 8), usingPlaceholders: true };
  } finally {
    dracoLoader.dispose();
  }
}
