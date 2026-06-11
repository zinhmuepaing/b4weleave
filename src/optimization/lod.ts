import * as THREE from 'three';

/**
 * LOD wrapping (spec Phase 4 Step 3): large buildings render a cheap proxy at
 * distance and the full mesh up close. For placeholder boxes proxy and full
 * mesh look identical; for real Draco-compressed TP buildings the proxy is the
 * mesh's bounding box (~12 tris), which preserves the silhouette of low-poly
 * massing well. Three.js selects the level automatically during render —
 * with on-demand rendering this updates on every invalidated frame.
 */
export function wrapInLOD(mesh: THREE.Mesh, proxyDistance = 80): THREE.LOD {
  const lod = new THREE.LOD();
  lod.name = `${mesh.name}-lod`;

  // The LOD object takes over the mesh's transform.
  lod.position.copy(mesh.position);
  lod.rotation.copy(mesh.rotation);
  lod.scale.copy(mesh.scale);
  mesh.position.set(0, 0, 0);
  mesh.rotation.set(0, 0, 0);
  mesh.scale.set(1, 1, 1);

  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox!;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const proxyGeometry = new THREE.BoxGeometry(size.x, size.y, size.z);
  proxyGeometry.translate(center.x, center.y, center.z);
  const proxy = new THREE.Mesh(proxyGeometry, mesh.material);
  proxy.name = `${mesh.name}-proxy`;

  lod.addLevel(mesh, 0);
  lod.addLevel(proxy, proxyDistance);
  return lod;
}
