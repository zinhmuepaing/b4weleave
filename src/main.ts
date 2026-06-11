import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRenderer } from './core/renderer';
import { createCamera } from './core/camera';
import { RenderLoop } from './core/loop';
import { createPlaceholderCampus } from './assets/placeholders';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const renderer = createRenderer(canvas);
const camera = createCamera();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfd9e8);
scene.add(createPlaceholderCampus());

const loop = new RenderLoop(renderer, scene, camera);

// Phase 0 debug camera; the third-person rig replaces it in Phase 2.
// Damping stays off so frames are only needed while the user actually drags —
// each control change marks the loop dirty (on-demand rendering, spec Section 1).
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;
controls.target.set(0, 5, 0);
controls.update();
controls.addEventListener('change', () => loop.invalidate());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  loop.invalidate();
});

// Debug HUD: the frame counter freezes while the loop idles — visible proof of
// the on-demand acceptance criterion without opening devtools.
const hud = document.querySelector<HTMLDivElement>('#hud')!;
setInterval(() => {
  hud.textContent = `frame ${renderer.info.render.frame} — ${loop.isRunning ? 'rendering' : 'idle'}`;
}, 250);

loop.invalidate();
