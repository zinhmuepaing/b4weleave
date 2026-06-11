/**
 * Movement input (spec Phase 2 Step 5): WASD/arrow keys plus an on-screen
 * joystick for touch devices. Deliberately decoupled from everything network-
 * or engine-related — it only produces a normalized 2D move vector and an
 * activity callback so the render loop can wake up.
 */

export interface MoveVector {
  /** Strafe: -1 left .. 1 right */
  x: number;
  /** -1 backward .. 1 forward */
  y: number;
}

const KEY_MAP: Record<string, keyof typeof keyState> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'backward',
  ArrowDown: 'backward',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
};

const keyState = { forward: false, backward: false, left: false, right: false };

export class MovementInput {
  private readonly move: MoveVector = { x: 0, y: 0 };
  private joystick: MoveVector | null = null;
  private readonly onActivity: () => void;

  /** @param onActivity fired whenever input state changes (wakes the loop). */
  constructor(onActivity: () => void) {
    this.onActivity = onActivity;
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.releaseAll);
    this.createJoystick();
  }

  /** Normalized move vector; zero when no input. */
  get vector(): MoveVector {
    let x = (keyState.right ? 1 : 0) - (keyState.left ? 1 : 0);
    let y = (keyState.forward ? 1 : 0) - (keyState.backward ? 1 : 0);
    if (this.joystick) {
      x = this.joystick.x;
      y = this.joystick.y;
    }
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    this.move.x = x;
    this.move.y = y;
    return this.move;
  }

  get isActive(): boolean {
    const v = this.vector;
    return v.x !== 0 || v.y !== 0;
  }

  private onKey = (event: KeyboardEvent): void => {
    const key = KEY_MAP[event.code];
    if (!key) return;
    const pressed = event.type === 'keydown';
    if (keyState[key] !== pressed) {
      keyState[key] = pressed;
      this.onActivity();
    }
  };

  private releaseAll = (): void => {
    keyState.forward = keyState.backward = keyState.left = keyState.right = false;
    this.joystick = null;
  };

  /**
   * Touch joystick: a touch starting in the left half of the screen anchors a
   * base circle; dragging from it produces the move vector. The right half is
   * left free for the camera-orbit gesture.
   */
  private createJoystick(): void {
    const base = document.createElement('div');
    base.className = 'joystick-base';
    const knob = document.createElement('div');
    knob.className = 'joystick-knob';
    base.appendChild(knob);
    base.style.display = 'none';
    document.body.appendChild(base);

    const RADIUS = 50;
    let pointerId: number | null = null;
    let originX = 0;
    let originY = 0;

    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'touch' || pointerId !== null) return;
      if (event.clientX >= window.innerWidth / 2) return;
      pointerId = event.pointerId;
      originX = event.clientX;
      originY = event.clientY;
      base.style.display = 'block';
      base.style.left = `${originX - RADIUS}px`;
      base.style.top = `${originY - RADIUS}px`;
      knob.style.transform = 'translate(0px, 0px)';
      this.joystick = { x: 0, y: 0 };
      this.onActivity();
    });

    window.addEventListener('pointermove', (event) => {
      if (event.pointerId !== pointerId) return;
      let dx = (event.clientX - originX) / RADIUS;
      let dy = (event.clientY - originY) / RADIUS;
      const length = Math.hypot(dx, dy);
      if (length > 1) {
        dx /= length;
        dy /= length;
      }
      knob.style.transform = `translate(${dx * RADIUS}px, ${dy * RADIUS}px)`;
      this.joystick = { x: dx, y: -dy }; // screen-down = backward
      this.onActivity();
    });

    const end = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId) return;
      pointerId = null;
      base.style.display = 'none';
      this.joystick = null;
      this.onActivity();
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
}
