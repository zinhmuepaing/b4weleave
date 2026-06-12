import type * as THREE from 'three';

type TickCallback = (deltaSeconds: number) => void;

/**
 * On-demand render scheduler (spec Section 1).
 *
 * Nothing is drawn unless something changed. There are two ways to cause a frame:
 *
 * - `invalidate()` — a one-shot "scene changed, draw once" signal (camera moved,
 *   object added, window resized).
 * - `startAnimating(source)` / `stopAnimating(source)` — continuous animation
 *   (a uTime shader uniform, avatar movement). While any source is registered,
 *   the loop runs every animation frame and tick callbacks receive a delta.
 *
 * When the dirty flag is clear and no animation sources are active, no
 * requestAnimationFrame is scheduled at all, so an idle page costs ~zero CPU.
 */
export class RenderLoop {
  /**
   * Optional render delegate. When set (e.g. the ink post-processing pipeline),
   * it is invoked instead of the plain `renderer.render` call; the on-demand
   * scheduling above it is unchanged.
   */
  renderFrame: (() => void) | null = null;

  private needsRender = false;
  private animationSources = new Set<string>();
  private tickCallbacks = new Set<TickCallback>();
  private frameHandle: number | null = null;
  private lastFrameTime: number | null = null;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
  }

  /** Request a single redraw. Safe to call redundantly. */
  invalidate(): void {
    this.needsRender = true;
    this.schedule();
  }

  /** Keep rendering every frame until stopAnimating(source) is called. */
  startAnimating(source: string): void {
    this.animationSources.add(source);
    this.schedule();
  }

  stopAnimating(source: string): void {
    this.animationSources.delete(source);
  }

  /** Runs every animated frame (not on one-shot invalidations). */
  onTick(callback: TickCallback): () => void {
    this.tickCallbacks.add(callback);
    return () => this.tickCallbacks.delete(callback);
  }

  /** True when a frame is scheduled — used by the acceptance check for idling. */
  get isRunning(): boolean {
    return this.frameHandle !== null;
  }

  private schedule(): void {
    if (this.frameHandle === null) {
      this.frameHandle = requestAnimationFrame(this.frame);
    }
  }

  private frame = (now: number): void => {
    this.frameHandle = null;

    // After an idle gap there is no meaningful delta; treat it as zero so
    // physics/animation never integrate across the pause.
    const delta = this.lastFrameTime === null ? 0 : (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;

    if (this.animationSources.size > 0) {
      for (const callback of this.tickCallbacks) callback(delta);
      this.needsRender = true;
    }

    if (this.needsRender) {
      if (this.renderFrame) this.renderFrame();
      else this.renderer.render(this.scene, this.camera);
      this.needsRender = false;
    }

    if (this.animationSources.size > 0) {
      this.schedule();
    } else {
      this.lastFrameTime = null;
    }
  };
}
