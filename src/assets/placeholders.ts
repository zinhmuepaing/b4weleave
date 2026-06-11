import * as THREE from 'three';
import { createCelMaterial } from '../shaders/celShade.glsl';
import { createOutlineMesh } from '../shaders/outline.glsl';
import { createInstancedTrees } from '../optimization/instancing';
import { wrapInLOD } from '../optimization/lod';

/**
 * Placeholder campus (spec Section 0): primitive stand-ins rendered until the
 * real Blender-produced assets land in /public/assets/. loadCampus.ts falls
 * back to this scene when those files are absent.
 *
 * Mirrors the real asset contract: a `visual` group the player sees and an
 * invisible `collision` group of drastically simple meshes that feeds the BVH
 * (spec Phase 1 Step 2's two-collection rule).
 *
 * Lighting here is debug-only. Real campus assets ship with lighting baked into
 * their textures and render unlit (spec Phase 1 Step 3); the cel shader in
 * Phase 3 replaces these materials entirely.
 */

export interface PlaceholderCampus {
  visual: THREE.Group;
  collision: THREE.Group;
  /** Highlightable building meshes; each has a hidden highlight outline in userData. */
  buildings: THREE.Mesh[];
}

interface PlaceholderBuilding {
  label: string;
  width: number;
  height: number;
  depth: number;
  x: number;
  z: number;
  color: number;
}

const BUILDINGS: PlaceholderBuilding[] = [
  { label: 'Main Block (stand-in)', width: 24, height: 18, depth: 12, x: 0, z: -20, color: 0xb55b4c },
  { label: 'Library (stand-in)', width: 14, height: 12, depth: 14, x: -30, z: 5, color: 0x4c7fb5 },
  { label: 'Engineering (stand-in)', width: 18, height: 9, depth: 10, x: 28, z: 0, color: 0x59a06b },
  { label: 'Student Hub (stand-in)', width: 10, height: 6, depth: 10, x: 8, z: 22, color: 0xc9a04e },
  { label: 'Sports Hall (stand-in)', width: 16, height: 8, depth: 22, x: -18, z: 30, color: 0x8a6cb0 },
];

const GROUND_SIZE = 200;

export function createPlaceholderCampus(): PlaceholderCampus {
  const visual = new THREE.Group();
  visual.name = 'placeholder-visual';
  const collision = new THREE.Group();
  collision.name = 'placeholder-collision';
  collision.visible = false;

  const groundGeometry = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE);
  const ground = new THREE.Mesh(groundGeometry, createCelMaterial({ color: 0x9bb286 }));
  ground.name = 'placeholder-ground';
  ground.rotation.x = -Math.PI / 2;
  visual.add(ground);
  collision.add(cloneForCollision(ground));

  const grid = new THREE.GridHelper(GROUND_SIZE, 40, 0x6b7d5c, 0x869972);
  grid.position.y = 0.01;
  visual.add(grid);

  const buildings: THREE.Mesh[] = [];
  for (const spec of BUILDINGS) {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(spec.width, spec.height, spec.depth),
      createCelMaterial({ color: spec.color }),
    );
    box.name = spec.label;
    box.position.set(spec.x, spec.height / 2, spec.z);
    collision.add(cloneForCollision(box));
    buildings.push(box);

    // Always-on thin dark silhouette — part of the cel look.
    box.add(createOutlineMesh(box, { thickness: 0.08 }));

    // Thicker warm outline toggled for navigation highlighting.
    const highlight = createOutlineMesh(box, { thickness: 0.3, color: 0xffb14d });
    highlight.visible = false;
    box.add(highlight);
    box.userData.highlightOutline = highlight;

    // Distant views render a bounding-box proxy instead of the full mesh
    // (identical for placeholder boxes; meaningful for real Draco buildings).
    visual.add(wrapInLOD(box));

    const label = createLabelSprite(spec.label);
    label.position.set(spec.x, spec.height + 3, spec.z);
    visual.add(label);
  }

  // Ramp up to the Student Hub: Phase 2 acceptance requires the capsule to
  // climb a slope without snagging. A thin rotated box gives ~17 degrees.
  const ramp = new THREE.Mesh(new THREE.BoxGeometry(6, 0.5, 12), createCelMaterial({ color: 0xb8b2a4 }));
  ramp.name = 'placeholder-ramp';
  ramp.position.set(8, 1.5, 32);
  ramp.rotation.x = Math.PI / 10.5; // rises toward the hub (-Z), flush with ground at +Z

  visual.add(ramp);
  collision.add(cloneForCollision(ramp));

  // Instanced forest: hundreds of trees, two draw calls (Phase 4 stress
  // scene). Footprint exclusions keep them off buildings, ramp, and spawn.
  visual.add(
    createInstancedTrees(500, {
      halfSize: GROUND_SIZE / 2 - 5,
      exclusions: [
        ...BUILDINGS.map((b) => ({
          minX: b.x - b.width / 2 - 2,
          maxX: b.x + b.width / 2 + 2,
          minZ: b.z - b.depth / 2 - 2,
          maxZ: b.z + b.depth / 2 + 2,
        })),
        { minX: 4, maxX: 12, minZ: 25, maxZ: 39 }, // ramp
        { minX: -4, maxX: 4, minZ: -14, maxZ: 12 }, // spawn corridor
      ],
    }),
  );

  // These lights only affect the Lambert-shaded avatar; campus surfaces use
  // the unlit cel ShaderMaterial with its own fixed sun direction.
  visual.add(new THREE.HemisphereLight(0xdfeaf5, 0x52614a, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(40, 70, 25);
  visual.add(sun);

  return { visual, collision, buildings };
}

const collisionMaterial = new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true });

function cloneForCollision(mesh: THREE.Mesh): THREE.Mesh {
  const clone = new THREE.Mesh(mesh.geometry, collisionMaterial);
  clone.name = `${mesh.name}-collision`;
  clone.position.copy(mesh.position);
  clone.rotation.copy(mesh.rotation);
  return clone;
}

function createLabelSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(20, 24, 28, 0.7)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
  sprite.scale.set(12, 3, 1);
  return sprite;
}
