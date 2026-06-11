import * as THREE from 'three';
import type { CollisionWorld } from '../physics/bvh';

/**
 * Third-person follow camera (spec Phase 2 Step 4). Orbits the avatar's head
 * with pointer drag; a BVH raycast from the head toward the desired camera
 * position pulls the camera in so it never clips through buildings.
 */

const HEAD_HEIGHT = 1.6;
const DISTANCE_MIN = 2;
const DISTANCE_MAX = 14;
const PITCH_MIN = -0.2; // slightly below horizontal
const PITCH_MAX = 1.35; // nearly top-down
const COLLISION_PADDING = 0.3;

const desired = new THREE.Vector3();
const head = new THREE.Vector3();
const rayDirection = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true; // accelerated by the BVH

export class ThirdPersonCamera {
  yaw = Math.PI; // camera starts on the -Z side, behind the avatar (faces +Z)
  private pitch = 0.45;
  private distance = 8;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly target: THREE.Object3D;
  private readonly world: CollisionWorld;
  private readonly onChange: () => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    target: THREE.Object3D,
    world: CollisionWorld,
    domElement: HTMLElement,
    onChange: () => void,
  ) {
    this.camera = camera;
    this.target = target;
    this.world = world;
    this.onChange = onChange;
    this.bindPointer(domElement);
    this.update();
  }

  /** Recompute the camera position from the avatar and orbit angles. */
  update(): void {
    head.copy(this.target.position);
    head.y += HEAD_HEIGHT;

    desired.set(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    );

    // Pull the camera in if geometry sits between head and desired position.
    rayDirection.copy(desired);
    raycaster.set(head, rayDirection);
    raycaster.far = this.distance;
    const hit = raycaster.intersectObject(this.world.collider, false)[0];
    const distance = hit ? Math.max(DISTANCE_MIN * 0.5, hit.distance - COLLISION_PADDING) : this.distance;

    this.camera.position.copy(head).addScaledVector(desired, distance);
    this.camera.lookAt(head);
  }

  private bindPointer(domElement: HTMLElement): void {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    domElement.addEventListener('pointerdown', (event) => {
      // Left half of touch screens belongs to the movement joystick.
      if (event.pointerType === 'touch' && event.clientX < window.innerWidth / 2) return;
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      domElement.setPointerCapture(event.pointerId);
    });

    domElement.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      this.yaw -= (event.clientX - lastX) * 0.005;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch + (event.clientY - lastY) * 0.005,
        PITCH_MIN,
        PITCH_MAX,
      );
      lastX = event.clientX;
      lastY = event.clientY;
      this.update();
      this.onChange();
    });

    const stop = (event: PointerEvent) => {
      dragging = false;
      if (domElement.hasPointerCapture(event.pointerId)) {
        domElement.releasePointerCapture(event.pointerId);
      }
    };
    domElement.addEventListener('pointerup', stop);
    domElement.addEventListener('pointercancel', stop);

    domElement.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.distance = THREE.MathUtils.clamp(
          this.distance + event.deltaY * 0.01,
          DISTANCE_MIN,
          DISTANCE_MAX,
        );
        this.update();
        this.onChange();
      },
      { passive: false },
    );
  }
}
