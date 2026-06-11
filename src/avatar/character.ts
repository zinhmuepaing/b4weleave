import * as THREE from 'three';
import { createCelMaterial } from '../shaders/celShade.glsl';

/**
 * Procedural low-poly avatar in the Messenger reference style (CLAUDE.md
 * §UI Target): white top, dark skirt, yellow shoes, black bob haircut, red
 * satchel. Pure primitives + cel materials — no asset files.
 *
 * The walk cycle is driven by the character controller's actual horizontal
 * speed; limbs swing while moving and ease back to rest when stopped. The
 * controller keeps the render loop animating until `isResting` is true, so
 * the ease-out finishes before on-demand rendering idles.
 */

const SWING_FREQUENCY = 7.2; // limb cycles per meter-ish of travel feel
const SWING_AMPLITUDE = 0.65;
const ARM_AMPLITUDE = 0.45;
const REST_EPSILON = 0.02;

function box(
  width: number,
  height: number,
  depth: number,
  color: number,
  pivotAtTop = false,
): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  if (pivotAtTop) geometry.translate(0, -height / 2, 0);
  return new THREE.Mesh(geometry, createCelMaterial({ color }));
}

export class AvatarCharacter {
  readonly group: THREE.Group;
  private readonly leftLeg: THREE.Group;
  private readonly rightLeg: THREE.Group;
  private readonly leftArm: THREE.Group;
  private readonly rightArm: THREE.Group;
  private readonly torso: THREE.Group;
  private phase = 0;
  private swing = 0; // current swing amount, eases toward target

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'avatar-character';

    const SKIN = 0xeac096;
    const HAIR = 0x2d2a28;
    const SHIRT = 0xf3efe6;
    const SKIRT = 0x3c4a52;
    const SHOES = 0xe8b832;
    const SATCHEL = 0xc2452f;

    const makeLeg = (side: number): THREE.Group => {
      const leg = new THREE.Group();
      leg.position.set(0.11 * side, 0.62, 0);
      const limb = box(0.15, 0.52, 0.17, SKIN, true);
      limb.position.y = -0.02;
      const shoe = box(0.17, 0.12, 0.26, SHOES);
      shoe.position.set(0, -0.56, 0.04);
      leg.add(limb, shoe);
      return leg;
    };
    this.leftLeg = makeLeg(-1);
    this.rightLeg = makeLeg(1);

    this.torso = new THREE.Group();
    this.torso.position.y = 0.62;
    const skirt = box(0.44, 0.2, 0.3, SKIRT);
    skirt.position.y = 0.1;
    const shirt = box(0.42, 0.42, 0.27, SHIRT);
    shirt.position.y = 0.4;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 12, 10),
      createCelMaterial({ color: SKIN }),
    );
    head.position.y = 0.82;
    // Bob haircut: slightly larger upper hemisphere + fringe slab.
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.225, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62),
      createCelMaterial({ color: HAIR }),
    );
    hair.position.y = 0.84;
    const fringe = box(0.34, 0.1, 0.06, HAIR);
    fringe.position.set(0, 0.9, 0.17);
    const satchel = box(0.3, 0.34, 0.12, SATCHEL);
    satchel.position.set(0, 0.42, -0.22);
    this.torso.add(skirt, shirt, head, hair, fringe, satchel);

    const makeArm = (side: number): THREE.Group => {
      const arm = new THREE.Group();
      arm.position.set(0.26 * side, 0.6, 0);
      const limb = box(0.11, 0.46, 0.13, SHIRT, true);
      const hand = box(0.1, 0.1, 0.11, SKIN);
      hand.position.y = -0.5;
      arm.add(limb, hand);
      return arm;
    };
    this.leftArm = makeArm(-1);
    this.rightArm = makeArm(1);
    this.torso.add(this.leftArm, this.rightArm);

    this.group.add(this.leftLeg, this.rightLeg, this.torso);
  }

  /** True when limbs have eased back to the rest pose (loop may idle). */
  get isResting(): boolean {
    return this.swing < REST_EPSILON;
  }

  /** @param speed horizontal speed in m/s (0 when standing). */
  update(delta: number, speed: number): void {
    const target = speed > 0.1 ? 1 : 0;
    this.swing += (target - this.swing) * Math.min(delta * 10, 1);
    if (this.swing < REST_EPSILON && target === 0) {
      this.swing = 0;
      this.phase = 0;
    } else {
      this.phase += delta * SWING_FREQUENCY * Math.max(speed / 8, 0.4);
    }

    const legAngle = Math.sin(this.phase * Math.PI) * SWING_AMPLITUDE * this.swing;
    this.leftLeg.rotation.x = legAngle;
    this.rightLeg.rotation.x = -legAngle;
    this.leftArm.rotation.x = -legAngle * (ARM_AMPLITUDE / SWING_AMPLITUDE);
    this.rightArm.rotation.x = legAngle * (ARM_AMPLITUDE / SWING_AMPLITUDE);
    // Light bob, twice per stride.
    this.torso.position.y = 0.62 + Math.abs(Math.sin(this.phase * Math.PI)) * 0.045 * this.swing;
  }
}
