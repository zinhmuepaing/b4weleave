import * as THREE from 'three';

/**
 * Painted sky dome — matches the Messenger reference frames: a flat teal sky
 * with lighter and slightly darker hand-painted horizontal wisps, paling
 * toward the horizon. One BackSide sphere, one draw call, fully static (the
 * noise is evaluated per-fragment from the view direction; nothing animates,
 * so the on-demand loop never needs to run for it).
 *
 * Flagged `noInk` so the ink post-pass treats it as background: building
 * silhouettes against the sky still get contour lines (depth discontinuity vs
 * the far plane), but the sky itself never produces edges.
 */

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vDir;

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
    vec3 dir = normalize(vDir);
    float elevation = clamp(dir.y, 0.0, 1.0);
    float azimuth = atan(dir.z, dir.x);

    // Base wash: pale mint horizon up to the Messenger teal.
    // Values are linear RGB (sRGB picks from the reference, converted):
    // horizon ~#cce9dc, zenith ~#7ccbc2.
    vec3 horizon = vec3(0.60, 0.82, 0.71);
    vec3 zenith = vec3(0.20, 0.60, 0.54);
    vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.55, elevation));

    // Hand-painted wisps: stretched value noise, two tones like the
    // reference (lighter strokes plus slightly deeper teal patches).
    vec2 streakUv = vec2(azimuth * 2.2, elevation * 11.0);
    float light = vnoise(streakUv + vnoise(streakUv * 2.1) * 0.7);
    float deep = vnoise(streakUv * vec2(1.6, 1.2) + 31.7);
    float band = smoothstep(0.04, 0.16, elevation) * (1.0 - smoothstep(0.45, 0.8, elevation));

    sky = mix(sky, vec3(0.64, 0.87, 0.79), smoothstep(0.62, 0.78, light) * band * 0.85);
    sky = mix(sky, vec3(0.15, 0.49, 0.45), smoothstep(0.68, 0.85, deep) * band * 0.5);

    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
  }
`;

export function createSky(): THREE.Mesh {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 32, 16),
    new THREE.ShaderMaterial({
      name: 'painted-sky',
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  sky.name = 'sky';
  sky.userData.noInk = true;
  // Render before everything; never frustum-culled (the camera is inside it).
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}
