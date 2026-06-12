import * as THREE from 'three';
import type { CollisionWorld } from './bvh';
import { AvatarCharacter } from '../avatar/character';

/**
 * Custom kinematic capsule controller (spec Phase 2 Step 3, locked decision:
 * no physics library). Each step: apply constant downward gravity, move, then
 * resolve penetration with `bvh.shapecast` — the capsule segment is tested
 * against nearby triangles and pushed out along the contact normal. The
 * capsule shape lets the avatar glide over the ramp and curbs without
 * snagging. Spherical gravity is explicitly out of scope: campus is flat.
 */

const GRAVITY = -30; // m/s^2, slightly heavy for a game-feel fall
const WALK_SPEED = 8; // m/s
const CAPSULE_RADIUS = 0.4;
const CAPSULE_HEIGHT = 1.7; // total height including both hemispheres
const MAX_PHYSICS_STEP = 1 / 30; // clamp tab-switch deltas so we never tunnel
const RESPAWN_Y = -30;

const upVector = new THREE.Vector3(0, 1, 0);
const tempVector = new THREE.Vector3();
const tempVector2 = new THREE.Vector3();
const tempBox = new THREE.Box3();
const tempMat = new THREE.Matrix4();
const tempSegment = new THREE.Line3();
const triPoint = new THREE.Vector3();
const capsulePoint = new THREE.Vector3();

export class CharacterController {
  /** Avatar root; position is the capsule's bottom-sphere center. */
  readonly object: THREE.Group;
  private readonly character: AvatarCharacter;
  private readonly velocity = new THREE.Vector3();
  private readonly world: CollisionWorld;
  private readonly spawn: THREE.Vector3;
  private grounded = false;

  constructor(world: CollisionWorld, spawn: THREE.Vector3) {
    this.world = world;
    this.spawn = spawn.clone();
    this.object = new THREE.Group();
    this.object.name = 'avatar';

    // Visual: procedural Messenger-style character. The capsule remains the
    // physics shape only; object.position stays the bottom-sphere center.
    this.character = new AvatarCharacter();
    this.character.group.position.y = -CAPSULE_RADIUS;
    this.object.add(this.character.group);

    // Blob contact shadow — sits above the ground decals (paths at y≤0.15).
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 16),
      new THREE.MeshBasicMaterial({
        color: 0x1c2a22,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
      }),
    );
    shadow.name = 'avatar-shadow';
    shadow.userData.noInk = true; // painted shadows carry no ink contour
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.22;
    this.object.add(shadow);

    this.respawn();
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  /** True when standing still on the ground with the walk animation eased
   * back to rest — lets the render loop idle. */
  get isSettled(): boolean {
    return this.grounded && this.velocity.lengthSq() < 1e-6 && this.character.isResting;
  }

  respawn(): void {
    this.object.position.copy(this.spawn);
    this.velocity.set(0, 0, 0);
    this.grounded = false;
  }

  /**
   * @param moveInput x = strafe right, y = forward; already normalized.
   * @param cameraYaw radians; input is camera-relative.
   */
  update(delta: number, moveInput: { x: number; y: number }, cameraYaw: number): void {
    let remaining = Math.min(delta, 0.25); // ignore monster deltas entirely
    while (remaining > 0) {
      const step = Math.min(remaining, MAX_PHYSICS_STEP);
      this.step(step, moveInput, cameraYaw);
      remaining -= step;
    }

    // Walk-cycle animation driven by intended horizontal speed.
    const speed = Math.hypot(moveInput.x, moveInput.y) * WALK_SPEED;
    this.character.update(delta, this.grounded ? speed : 0);

    if (this.object.position.y < RESPAWN_Y) this.respawn();
  }

  private step(delta: number, moveInput: { x: number; y: number }, cameraYaw: number): void {
    // Static rest (terrain slopes): a kinematic capsule under gravity gets
    // pushed out along the slope normal each frame, whose horizontal
    // component creeps the idle avatar downhill forever. When standing still
    // on the ground, skip gravity and resolution entirely — no force, no
    // drift, no BVH work. Any input or loss of ground re-enters physics.
    const walking = moveInput.x !== 0 || moveInput.y !== 0;
    if (this.grounded && !walking && this.velocity.lengthSq() < 1e-8) return;

    this.velocity.y += GRAVITY * delta;

    // Camera-relative walk vector on the ground plane.
    tempVector
      .set(moveInput.x, 0, -moveInput.y)
      .applyAxisAngle(upVector, cameraYaw)
      .multiplyScalar(WALK_SPEED);
    const position = this.object.position;
    position.addScaledVector(tempVector, delta);
    position.y += this.velocity.y * delta;

    if (walking) {
      // Face the walk direction.
      this.object.rotation.y = Math.atan2(tempVector.x, tempVector.z);
    }

    this.collide(delta);
  }

  private collide(delta: number): void {
    const { collider, bvh } = this.world;
    const position = this.object.position;

    // Capsule segment between sphere centers, in the collider's local space.
    tempSegment.start.copy(position);
    tempSegment.end.copy(position).addScaledVector(upVector, CAPSULE_HEIGHT - 2 * CAPSULE_RADIUS);
    tempMat.copy(collider.matrixWorld).invert();
    tempSegment.start.applyMatrix4(tempMat);
    tempSegment.end.applyMatrix4(tempMat);

    tempBox.makeEmpty();
    tempBox.expandByPoint(tempSegment.start);
    tempBox.expandByPoint(tempSegment.end);
    tempBox.min.addScalar(-CAPSULE_RADIUS);
    tempBox.max.addScalar(CAPSULE_RADIUS);

    const originalStart = tempVector2.copy(tempSegment.start);

    bvh.shapecast({
      intersectsBounds: (box) => box.intersectsBox(tempBox),
      intersectsTriangle: (tri) => {
        const distance = tri.closestPointToSegment(tempSegment, triPoint, capsulePoint);
        if (distance < CAPSULE_RADIUS) {
          const depth = CAPSULE_RADIUS - distance;
          const direction = capsulePoint.sub(triPoint).normalize();
          tempSegment.start.addScaledVector(direction, depth);
          tempSegment.end.addScaledVector(direction, depth);
        }
      },
    });

    // Total push-out applied by the triangles this step (collider is static
    // and unscaled, so local-space delta equals world-space delta).
    const deltaVector = tempVector.subVectors(tempSegment.start, originalStart);

    // Grounded when the resolver pushed us up by more than incidental jitter.
    this.grounded = deltaVector.y > Math.abs(delta * this.velocity.y * 0.25);

    const offset = Math.max(0, deltaVector.length() - 1e-5);
    deltaVector.normalize().multiplyScalar(offset);
    position.add(deltaVector);

    if (this.grounded) {
      this.velocity.set(0, 0, 0);
    } else {
      // Sliding along a wall/ceiling: remove the velocity component pointing
      // into the surface so we don't accumulate speed against it.
      deltaVector.normalize();
      this.velocity.addScaledVector(deltaVector, -deltaVector.dot(this.velocity));
    }
  }
}
