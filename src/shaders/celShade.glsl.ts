import * as THREE from 'three';

/**
 * Cel / toon shading (spec Phase 3 Step 1). A custom ShaderMaterial samples the
 * base color (or baked texture once real assets exist) and snaps a fixed
 * directional-light dot product into three hard bands via smoothstep. There are
 * no real-time Three.js lights involved — the light direction is a constant
 * uniform, matching the baked-lighting philosophy of the project.
 *
 * No uniform here animates. If a future material animates (e.g. uTime), it must
 * call loop.startAnimating(...) while visible so on-demand rendering keeps
 * drawing frames (spec Phase 3 requirement).
 */

/** Single fixed "sun" direction shared by all cel materials (world space). */
export const SUN_DIRECTION = new THREE.Vector3(0.5, 0.8, 0.35).normalize();

const vertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  varying vec2 vUv;

  void main() {
    vec4 localPosition = vec4(position, 1.0);
    vec3 localNormal = normal;
    // Three defines USE_INSTANCING when this material renders an InstancedMesh
    // (Phase 4 prop instancing).
    #ifdef USE_INSTANCING
    localPosition = instanceMatrix * localPosition;
    localNormal = mat3(instanceMatrix) * localNormal;
    #endif

    vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
    vWorldPosition = (modelMatrix * localPosition).xyz;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * localPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uLightDirection;
  #ifdef USE_BAKED_MAP
  uniform sampler2D uMap;
  #endif

  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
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

  void main() {
    vec3 base = uColor;
    #ifdef USE_BAKED_MAP
    base *= texture2D(uMap, vUv).rgb;
    #endif

    // Half-Lambert remapped to [0,1], then snapped into 3 bands:
    // shadow 0.58, mid 0.80, lit 1.0. Lifted shadow floor keeps shaded walls
    // pastel rather than murky, matching the Messenger reference's bright
    // flat planes. Narrow smoothsteps keep edges hard but anti-aliased.
    float d = dot(normalize(vWorldNormal), uLightDirection) * 0.5 + 0.5;
    float band = 0.58
      + 0.22 * smoothstep(0.45, 0.47, d)
      + 0.20 * smoothstep(0.72, 0.74, d);

    // Painterly variation (Messenger look): surfaces are hand-filled washes,
    // never mathematically flat. Two octaves of world-space value noise nudge
    // the tone a few percent; walls mix height in so strokes drift vertically.
    // Procedural noise has no mipmaps, so it aliases into gritty speckle at
    // distance — fade each octave out before its features reach pixel size.
    vec2 p = vWorldPosition.xz + vWorldPosition.y * vec2(0.7, 0.4);
    float viewDist = distance(vWorldPosition, cameraPosition);
    float coarseFade = 1.0 - smoothstep(150.0, 500.0, viewDist);
    float fineFade = 1.0 - smoothstep(40.0, 140.0, viewDist);
    float wash = (vnoise(p * 0.16) - 0.5) * 0.6 * coarseFade
      + (vnoise(p * 0.9) - 0.5) * 0.4 * fineFade;
    band *= 1.0 + 0.08 * wash;

    // Shaded planes lean slightly cool, lit planes slightly warm — the
    // reference's watercolor-ish split.
    vec3 tint = mix(vec3(0.93, 0.99, 1.05), vec3(1.01, 1.0, 0.97), smoothstep(0.45, 0.74, d));

    gl_FragColor = vec4(base * band * tint, 1.0);
    #include <colorspace_fragment>
  }
`;

export interface CelMaterialOptions {
  color?: THREE.ColorRepresentation;
  /** Baked diffuse map (Phase 1 output); lighting is already painted into it. */
  map?: THREE.Texture | null;
}

export function createCelMaterial(options: CelMaterialOptions = {}): THREE.ShaderMaterial {
  const useMap = !!options.map;
  return new THREE.ShaderMaterial({
    name: 'cel-shade',
    vertexShader,
    fragmentShader,
    defines: useMap ? { USE_BAKED_MAP: '' } : {},
    uniforms: {
      uColor: { value: new THREE.Color(options.color ?? 0xffffff) },
      uLightDirection: { value: SUN_DIRECTION.clone() },
      ...(useMap ? { uMap: { value: options.map } } : {}),
    },
  });
}
