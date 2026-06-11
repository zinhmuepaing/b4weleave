import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Inverted-hull outline (spec Phase 3 Step 2): the mesh is drawn a second time
 * with vertices pushed out along their normals and front faces culled, so only
 * the dark expanded backside shows around the silhouette. No post-processing
 * pass needed.
 *
 * Hard-edged geometry (boxes) has split per-face normals — pushing along those
 * tears holes at the corners. The hull therefore uses a welded copy of the
 * geometry with recomputed smooth normals, which closes the corners.
 */

const vertexShader = /* glsl */ `
  uniform float uThickness;

  void main() {
    vec3 displaced = position + normal * uThickness;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;

  void main() {
    gl_FragColor = vec4(uColor, 1.0);
    #include <colorspace_fragment>
  }
`;

export interface OutlineOptions {
  /** World-units offset along the normal. */
  thickness?: number;
  color?: THREE.ColorRepresentation;
}

/**
 * Builds the outline hull for a mesh. Add the result as a child of the source
 * mesh so it inherits the transform; toggle `.visible` to highlight.
 */
export function createOutlineMesh(source: THREE.Mesh, options: OutlineOptions = {}): THREE.Mesh {
  const { thickness = 0.08, color = 0x16181c } = options;

  // Weld duplicate verts and recompute smooth normals for a watertight hull.
  const hullGeometry = mergeVertices(source.geometry.clone());
  hullGeometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    name: 'outline-hull',
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    uniforms: {
      uThickness: { value: thickness },
      uColor: { value: new THREE.Color(color) },
    },
  });

  const outline = new THREE.Mesh(hullGeometry, material);
  outline.name = `${source.name}-outline`;
  return outline;
}
