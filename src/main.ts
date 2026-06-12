import './style.css';
import * as THREE from 'three';
import { createRenderer } from './core/renderer';
import { createCamera } from './core/camera';
import { RenderLoop } from './core/loop';
import { ThirdPersonCamera } from './core/thirdPersonCamera';
import { InkPostFX } from './core/postfx';
import { loadCampus } from './assets/loadCampus';
import { createSky } from './assets/sky';
import { buildCollisionWorld } from './physics/bvh';
import { CharacterController } from './physics/characterController';
import { MovementInput } from './controls/input';
import { createOverlay } from './ui/overlay';
import { createMinimap } from './ui/minimap';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const hud = document.querySelector<HTMLDivElement>('#hud')!;
const renderer = createRenderer(canvas);
const camera = createCamera();

const scene = new THREE.Scene();
// Messenger reference sky: painted teal dome with hand-brushed wisps
// (src/assets/sky.ts). The flat background color only shows if the dome is
// ever clipped; matched to its horizon tone.
scene.background = new THREE.Color(0xa8d8c6);
scene.add(createSky());

// These lights only affect the Lambert-shaded avatar; campus surfaces use the
// unlit cel ShaderMaterial with its own fixed sun direction.
scene.add(new THREE.HemisphereLight(0xdfeaf5, 0x52614a, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(40, 70, 25);
scene.add(sun);

const loop = new RenderLoop(renderer, scene, camera);
// Messenger ink look: every frame goes through the hand-drawn-outline +
// paper-grade composite instead of a direct render.
const postfx = new InkPostFX(renderer, scene, camera);
loop.renderFrame = () => postfx.render();

async function init(): Promise<void> {
  hud.textContent = 'loading campus…';
  const campus = await loadCampus(renderer);
  scene.add(campus.visual);
  scene.add(campus.collision);

  hud.textContent = 'building collision BVH…';
  // Built on a web worker — the page stays responsive during construction.
  const world = await buildCollisionWorld(campus.collision);
  scene.add(world.collider);

  const avatar = new CharacterController(world, campus.spawn);
  scene.add(avatar.object);

  const rig = new ThirdPersonCamera(camera, avatar.object, world, canvas, () => loop.invalidate());

  // Walking/falling animates the loop; standing still lets it idle
  // (on-demand rendering, spec Section 1).
  const input = new MovementInput(() => loop.startAnimating('player'));

  loop.onTick((delta) => {
    avatar.update(delta, input.vector, rig.yaw);
    rig.update();
    if (!input.isActive && avatar.isSettled) {
      loop.stopAnimating('player');
    }
  });

  const highlightOf = (building: THREE.Object3D): THREE.Mesh | null =>
    (building.userData.highlightOutline ?? null) as THREE.Mesh | null;
  const toggleHighlight = (building: THREE.Object3D): void => {
    const outline = highlightOf(building);
    if (outline) {
      outline.visible = !outline.visible;
      loop.invalidate();
    }
  };

  // Click/tap a building to toggle its navigation highlight outline.
  const picker = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  canvas.addEventListener('pointerdown', (event) => {
    downX = event.clientX;
    downY = event.clientY;
  });
  canvas.addEventListener('pointerup', (event) => {
    // A real click, not the tail end of a camera drag.
    if (Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return;
    pointer.set(
      (event.clientX / window.innerWidth) * 2 - 1,
      -(event.clientY / window.innerHeight) * 2 + 1,
    );
    picker.setFromCamera(pointer, camera);
    const hit = picker.intersectObjects(campus.buildings, false)[0];
    if (hit) toggleHighlight(hit.object);
  });

  void createMinimap(avatar.object, loop);

  createOverlay({
    buildings: campus.buildings,
    isHighlighted: (building) => highlightOf(building)?.visible ?? false,
    toggleHighlight,
    respawn: () => {
      avatar.respawn();
      // The avatar drops back in at spawn; animate until it settles again.
      loop.startAnimating('player');
    },
  });

  // The avatar spawns in the air and needs to fall to the ground.
  loop.startAnimating('player');

  if (import.meta.env.DEV) {
    // Debug/test handle, dev server only.
    Object.assign(window, { __tp: { avatar, rig, loop } });
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    postfx.setSize(window.innerWidth, window.innerHeight);
    loop.invalidate();
  });

  // Debug HUD: the frame counter freezes while the loop idles — visible proof
  // of the on-demand render acceptance criterion. Dev-only (or ?debug): the
  // real UI keeps the viewport free of text chrome (CLAUDE.md §UI Target).
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
    const mode = campus.usingPlaceholders ? 'placeholders' : 'campus';
    setInterval(() => {
      const { frame, calls, triangles } = renderer.info.render;
      hud.textContent =
        `${mode} · frame ${frame} — ${loop.isRunning ? 'rendering' : 'idle'} · ` +
        `${calls} draws · ${triangles.toLocaleString()} tris`;
    }, 250);
  } else {
    hud.hidden = true;
  }

  loop.invalidate();
}

void init();
