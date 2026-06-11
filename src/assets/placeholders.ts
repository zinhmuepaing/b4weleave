import * as THREE from 'three';

/**
 * Placeholder campus (spec Section 0): primitive stand-ins rendered until the
 * real Blender-produced assets land in /public/assets/. Phase 2's loadCampus.ts
 * falls back to this scene when those files are absent.
 *
 * Lighting here is debug-only. Real campus assets ship with lighting baked into
 * their textures and render unlit (spec Phase 1 Step 3); the cel shader in
 * Phase 3 replaces these materials entirely.
 */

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

export function createPlaceholderCampus(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'placeholder-campus';

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshLambertMaterial({ color: 0x9bb286 }),
  );
  ground.name = 'placeholder-ground';
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  const grid = new THREE.GridHelper(200, 40, 0x6b7d5c, 0x869972);
  grid.position.y = 0.01;
  group.add(grid);

  for (const spec of BUILDINGS) {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(spec.width, spec.height, spec.depth),
      new THREE.MeshLambertMaterial({ color: spec.color }),
    );
    box.name = spec.label;
    box.position.set(spec.x, spec.height / 2, spec.z);
    group.add(box);

    const label = createLabelSprite(spec.label);
    label.position.set(spec.x, spec.height + 3, spec.z);
    group.add(label);
  }

  group.add(new THREE.HemisphereLight(0xdfeaf5, 0x52614a, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(40, 70, 25);
  group.add(sun);

  return group;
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
