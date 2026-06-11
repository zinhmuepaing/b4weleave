import './style.css';
import * as THREE from 'three';
import { createRenderer } from './core/renderer';
import { createCamera } from './core/camera';
import { RenderLoop } from './core/loop';
import { ThirdPersonCamera } from './core/thirdPersonCamera';
import { loadCampus } from './assets/loadCampus';
import { buildCollisionWorld } from './physics/bvh';
import { CharacterController } from './physics/characterController';
import { MovementInput } from './controls/input';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const hud = document.querySelector<HTMLDivElement>('#hud')!;
const renderer = createRenderer(canvas);
const camera = createCamera();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfd9e8);

const loop = new RenderLoop(renderer, scene, camera);

async function init(): Promise<void> {
  hud.textContent = 'loading campus…';
  const campus = await loadCampus(renderer);
  scene.add(campus.visual);
  scene.add(campus.collision);

  hud.textContent = 'building collision BVH…';
  // Built on a web worker — the page stays responsive during construction.
  const world = await buildCollisionWorld(campus.collision);
  scene.add(world.collider);

  const avatar = new CharacterController(world);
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
    loop.invalidate();
  });

  // Debug HUD: the frame counter freezes while the loop idles — visible proof
  // of the on-demand render acceptance criterion.
  const mode = campus.usingPlaceholders ? 'placeholders' : 'campus';
  setInterval(() => {
    hud.textContent =
      `${mode} · frame ${renderer.info.render.frame} — ${loop.isRunning ? 'rendering' : 'idle'}`;
  }, 250);

  loop.invalidate();
}

void init();
