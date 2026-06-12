import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Ink post-processing — the Messenger (Abeto) signature look.
 *
 * The reference frames in `Messenger Gameplay_UI/` read as hand-drawn because
 * every edge carries a dark contour line with a slight wobble and breakup, and
 * the whole image sits under a gentle desaturated paper grade. This pass
 * reproduces that in screen space:
 *
 * 1. Scene color  → MSAA render target (the normal cel-shaded frame).
 * 2. Scene normals + depth → second target via `scene.overrideMaterial`.
 * 3. Full-screen composite: edge detection on depth (second-derivative, so
 *    grazing floors don't false-positive), normals, and color — perturbed by
 *    value noise for the wobbly ink line — plus a paper-tone color grade.
 *
 * Static (no uTime): rendering stays fully on-demand. The pass renders only
 * when the RenderLoop asks for a frame.
 *
 * Objects flagged `userData.noInk = true` (sky dome, highlight hulls, shadow
 * sheets) are hidden during the normal/depth pass so they never produce lines.
 */

const compositeFragment = /* glsl */ `
  #include <packing>

  uniform sampler2D uColor;
  uniform sampler2D uNormal;
  uniform sampler2D uDepth;
  uniform vec2 uTexel;
  uniform float uNear;
  uniform float uFar;
  uniform vec3 uInk;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float viewDepth(vec2 uv) {
    return -perspectiveDepthToViewZ(texture2D(uDepth, uv).x, uNear, uFar);
  }

  void main() {
    // Hand wobble: ink lines waver instead of tracing pixel-perfect edges.
    vec2 wobble = vec2(
      vnoise(vUv * vec2(180.0, 140.0)),
      vnoise(vUv * vec2(150.0, 190.0) + 7.31)
    ) - 0.5;
    vec2 uv = vUv + wobble * uTexel * 2.2;
    vec2 px = uTexel * 1.4;

    // Normals first: the depth test below needs the view-facing factor.
    vec3 nC = texture2D(uNormal, uv).xyz * 2.0 - 1.0;
    vec3 nL = texture2D(uNormal, uv - vec2(px.x, 0.0)).xyz * 2.0 - 1.0;
    vec3 nR = texture2D(uNormal, uv + vec2(px.x, 0.0)).xyz * 2.0 - 1.0;
    vec3 nU = texture2D(uNormal, uv + vec2(0.0, px.y)).xyz * 2.0 - 1.0;
    vec3 nD = texture2D(uNormal, uv - vec2(0.0, px.y)).xyz * 2.0 - 1.0;

    // Depth edges. The second derivative is ~zero across flat surfaces and
    // spikes at true silhouettes. BUT depth along a grazing plane (ground
    // near the horizon) curves hyperbolically in screen space, so the test
    // false-positives there — the "grainy band" artifact. Scale the
    // threshold by the view-facing factor (|view-space normal z|): grazing
    // surfaces need a far bigger spike to ink, true silhouettes against
    // sky/far geometry exceed any threshold anyway.
    float dC = viewDepth(uv);
    float dL = viewDepth(uv - vec2(px.x, 0.0));
    float dR = viewDepth(uv + vec2(px.x, 0.0));
    float dU = viewDepth(uv + vec2(0.0, px.y));
    float dD = viewDepth(uv - vec2(0.0, px.y));
    float secondDiff = abs(dL + dR - 2.0 * dC) + abs(dU + dD - 2.0 * dC);
    float facing = clamp(abs(nC.z), 0.06, 1.0);
    float depthEdge = smoothstep(1.0, 1.8, secondDiff * facing / (0.05 + dC * 0.012));

    // Normal edges catch creases (wall meets wall, roof meets parapet).
    float normalDiff =
      (1.0 - dot(nC, nL)) + (1.0 - dot(nC, nR)) +
      (1.0 - dot(nC, nU)) + (1.0 - dot(nC, nD));
    float normalEdge = smoothstep(0.4, 0.9, normalDiff);

    // Color edges draw the painted details — window frames against walls,
    // path borders, accent bands — like the reference's lines over flat fills.
    vec3 cL = texture2D(uColor, uv - vec2(px.x, 0.0)).rgb;
    vec3 cR = texture2D(uColor, uv + vec2(px.x, 0.0)).rgb;
    vec3 cU = texture2D(uColor, uv + vec2(0.0, px.y)).rgb;
    vec3 cD = texture2D(uColor, uv - vec2(0.0, px.y)).rgb;
    float colorDiff = length(cR - cL) + length(cU - cD);
    float colorEdge = smoothstep(0.42, 0.72, colorDiff) * 0.45;

    // Distance fades. Normal/color lines trace sub-pixel detail far away
    // (distant trees shimmer as the camera moves), so they extinguish fully
    // by ~260m; depth silhouettes survive further, then the horizon melts
    // into a painted backdrop with no ink at all.
    float fadeSilhouette = clamp(1.1 - dC / 450.0, 0.0, 1.0);
    float fadeDetail = clamp(1.05 - dC / 260.0, 0.0, 1.0);
    float edge = max(
      depthEdge * fadeSilhouette,
      max(normalEdge * 0.95, colorEdge) * fadeDetail
    );

    // Sketchy breakup: line weight varies along its length.
    float grain = vnoise(vUv * vec2(900.0, 720.0));
    edge *= 0.72 + 0.42 * grain;

    // Paper grade: gentle desaturation, warm tint, faint paint grain.
    vec3 col = texture2D(uColor, vUv).rgb;
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(luma), col, 0.86);
    col *= vec3(1.012, 1.0, 0.982);
    col += (vnoise(vUv * vec2(640.0, 480.0)) - 0.5) * 0.016;

    col = mix(col, uInk, clamp(edge, 0.0, 1.0) * 0.82);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const compositeVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export class InkPostFX {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly colorTarget: THREE.WebGLRenderTarget;
  private readonly normalTarget: THREE.WebGLRenderTarget;
  private readonly normalMaterial = new THREE.MeshNormalMaterial();
  private readonly quad: FullScreenQuad;
  private readonly material: THREE.ShaderMaterial;

  /** Reused per frame to restore visibility of `noInk` objects. */
  private readonly hidden: THREE.Object3D[] = [];

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.colorTarget = new THREE.WebGLRenderTarget(size.x, size.y, {
      samples: 4,
      depthBuffer: true,
    });
    this.normalTarget = new THREE.WebGLRenderTarget(size.x, size.y, {
      depthTexture: new THREE.DepthTexture(size.x, size.y),
    });

    this.material = new THREE.ShaderMaterial({
      name: 'ink-composite',
      vertexShader: compositeVertex,
      fragmentShader: compositeFragment,
      uniforms: {
        uColor: { value: this.colorTarget.texture },
        uNormal: { value: this.normalTarget.texture },
        uDepth: { value: this.normalTarget.depthTexture },
        uTexel: { value: new THREE.Vector2(1 / size.x, 1 / size.y) },
        uNear: { value: camera.near },
        uFar: { value: camera.far },
        uInk: { value: new THREE.Color(0x2c2a26) },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);

    // Multiple passes per frame: manage the stats reset ourselves so the
    // debug HUD reports whole-frame draw/triangle counts.
    renderer.info.autoReset = false;
  }

  setSize(width: number, height: number): void {
    const dpr = this.renderer.getPixelRatio();
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    this.colorTarget.setSize(w, h);
    this.normalTarget.setSize(w, h);
    (this.material.uniforms.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
  }

  render(): void {
    const { renderer, scene, camera } = this;
    renderer.info.reset();

    // 1 — the cel-shaded frame.
    renderer.setRenderTarget(this.colorTarget);
    renderer.render(scene, camera);

    // 2 — normals + depth, skipping flagged objects (sky, hulls, shadows).
    this.hidden.length = 0;
    scene.traverse((object) => {
      if (object.userData.noInk === true && object.visible) {
        object.visible = false;
        this.hidden.push(object);
      }
    });
    const background = scene.background;
    scene.background = null;
    renderer.setClearColor(0x8080ff, 1); // "facing the camera" normal

    scene.overrideMaterial = this.normalMaterial;
    renderer.setRenderTarget(this.normalTarget);
    renderer.render(scene, camera);
    scene.overrideMaterial = null;

    scene.background = background;
    for (const object of this.hidden) object.visible = true;

    // 3 — composite to the canvas.
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }
}
