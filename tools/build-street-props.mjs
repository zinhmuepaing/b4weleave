#!/usr/bin/env node
/**
 * Messenger street-detail generator. The reference frames are full of small
 * road furniture — painted center dashes, directional signs, bollards — that
 * the bare OSM path network lacks. This derives them from the path data and
 * merges them into public/assets/campus_props.json (rendered as InstancedMesh
 * by src/optimization/instancing.ts):
 *
 * - `dashes`: white center-line dashes every DASH_SPACING m along roads.
 * - `signs`: pole + orange panel every SIGN_SPACING m, offset to the verge.
 * - `bollards`: pairs where footways cross roads.
 *
 * Heights come from the shared terrain field, so rerun this after
 * apply-terrain.mjs whenever the DEM changes. Idempotent: regenerated keys
 * are replaced wholesale; lamps/benches/cones are untouched.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildHeightField, makeGridSampler } from './lib/heightfield.mjs';

const DASH_SPACING = 7;
const SIGN_SPACING = 115;
const ROAD_LIFT = 0.17; // sits above the road decal (≤0.15)

const { project } = buildHeightField();
// Heights come from the rendered ground grid (apply-terrain.mjs), not the
// analytic field, so props sit flush on the visible mesh.
const height = makeGridSampler(JSON.parse(readFileSync('tools/data/ground_grid.json', 'utf8')));
const landcover = JSON.parse(readFileSync('tools/data/tp_landcover.json', 'utf8'));

const roads = [];
const footways = [];
for (const element of landcover.elements) {
  if (element.type !== 'way' || !element.geometry) continue;
  const tags = element.tags ?? {};
  const line = element.geometry.map(project);
  if (tags.highway === 'service' || tags.highway === 'unclassified') roads.push(line);
  else if (tags.highway === 'footway') footways.push(line);
}

/** Walk a polyline emitting a point every `spacing` meters. */
function* alongLine(line, spacing, startOffset = 0) {
  let next = startOffset;
  let travelled = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    while (next <= travelled + len) {
      const t = (next - travelled) / len;
      yield { x: a.x + dx * t, z: a.z + dz * t, dirX: dx / len, dirZ: dz / len };
      next += spacing;
    }
    travelled += len;
  }
}

const dashes = [];
for (const road of roads) {
  for (const p of alongLine(road, DASH_SPACING, DASH_SPACING / 2)) {
    dashes.push({
      x: +p.x.toFixed(2),
      z: +p.z.toFixed(2),
      y: +(height(p.x, p.z) + ROAD_LIFT).toFixed(2),
      ry: +Math.atan2(p.dirX, p.dirZ).toFixed(3),
    });
  }
}

const signs = [];
for (const road of roads) {
  for (const p of alongLine(road, SIGN_SPACING, 40)) {
    // Offset to the right verge; panel faces back along the road.
    const x = p.x + -p.dirZ * 3.4;
    const z = p.z + p.dirX * 3.4;
    signs.push({
      x: +x.toFixed(2),
      z: +z.toFixed(2),
      y: +height(x, z).toFixed(2),
      ry: +Math.atan2(p.dirX, p.dirZ).toFixed(3),
    });
  }
}

/** 2D segment intersection (XZ). */
function segmentHit(a, b, c, d) {
  const r = { x: b.x - a.x, z: b.z - a.z };
  const s = { x: d.x - c.x, z: d.z - c.z };
  const denom = r.x * s.z - r.z * s.x;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * s.z - (c.z - a.z) * s.x) / denom;
  const u = ((c.x - a.x) * r.z - (c.z - a.z) * r.x) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + r.x * t, z: a.z + r.z * t, dirX: r.x, dirZ: r.z };
}

const bollards = [];
const taken = [];
for (const footway of footways) {
  for (let i = 0; i < footway.length - 1; i++) {
    for (const road of roads) {
      for (let j = 0; j < road.length - 1; j++) {
        const hit = segmentHit(footway[i], footway[i + 1], road[j], road[j + 1]);
        if (!hit) continue;
        if (taken.some((p) => Math.hypot(p.x - hit.x, p.z - hit.z) < 8)) continue;
        taken.push(hit);
        const len = Math.hypot(hit.dirX, hit.dirZ) || 1;
        const ux = hit.dirX / len, uz = hit.dirZ / len;
        for (const side of [-3.2, 3.2]) {
          const x = hit.x + ux * side;
          const z = hit.z + uz * side;
          bollards.push({ x: +x.toFixed(2), z: +z.toFixed(2), y: +height(x, z).toFixed(2) });
        }
      }
    }
  }
}

const propsPath = 'public/assets/campus_props.json';
const props = JSON.parse(readFileSync(propsPath, 'utf8'));
props.dashes = dashes;
props.signs = signs;
props.bollards = bollards;
writeFileSync(propsPath, JSON.stringify(props));
console.log(
  `campus_props.json += ${dashes.length} dashes, ${signs.length} signs, ${bollards.length} bollards`,
);
