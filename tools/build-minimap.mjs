#!/usr/bin/env node
/**
 * Generates the in-game minimap from the same OSM data the Blender pipeline
 * uses: a stylized flat SVG (Messenger-ish: pale fills, dark building
 * outlines) plus a bounds JSON so the web app can place the live avatar
 * marker. Coordinates match the app exactly: same bbox-center origin,
 * x = three.js x (east), y = three.js z (south).
 *
 * Outputs: public/assets/campus_map.svg, public/assets/campus_map.json
 */
import { readFileSync, writeFileSync } from 'node:fs';

const buildings = JSON.parse(readFileSync('tools/data/tp_buildings.json', 'utf8'));
const landcover = JSON.parse(readFileSync('tools/data/tp_landcover.json', 'utf8'));

function* ringsOf(element) {
  if (element.type === 'way' && element.geometry) yield element.geometry;
  else if (element.type === 'relation') {
    for (const member of element.members ?? []) {
      if (member.role === 'outer' && member.geometry) yield member.geometry;
    }
  }
}

const rawRings = [];
for (const element of buildings.elements) {
  for (const ring of ringsOf(element)) {
    rawRings.push({ ring, named: !!element.tags?.name });
  }
}

const lats = rawRings.flatMap(({ ring }) => ring.map((p) => p.lat));
const lons = rawRings.flatMap(({ ring }) => ring.map((p) => p.lon));
const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
const cosLat = Math.cos((lat0 * Math.PI) / 180);

// three.js coords: x east, z south (= -north).
const project = (p) => ({
  x: (p.lon - lon0) * 111320 * cosLat,
  z: -(p.lat - lat0) * 110540,
});

const points = (geometry) =>
  geometry.map((p) => {
    const { x, z } = project(p);
    return `${x.toFixed(1)},${z.toFixed(1)}`;
  }).join(' ');

const buildingPolys = rawRings.map(({ ring, named }) => ({ pts: points(ring), named }));

const roads = [];
const footways = [];
const pitches = [];
for (const element of landcover.elements) {
  if (element.type !== 'way' || !element.geometry) continue;
  const tags = element.tags ?? {};
  if (tags.leisure === 'pitch') pitches.push(points(element.geometry));
  else if (tags.highway === 'service' || tags.highway === 'unclassified')
    roads.push(points(element.geometry));
  else if (tags.highway === 'footway' || tags.highway === 'steps')
    footways.push(points(element.geometry));
}

const allXZ = rawRings.flatMap(({ ring }) => ring.map(project));
const MARGIN = 25;
const minX = Math.min(...allXZ.map((p) => p.x)) - MARGIN;
const maxX = Math.max(...allXZ.map((p) => p.x)) + MARGIN;
const minZ = Math.min(...allXZ.map((p) => p.z)) - MARGIN;
const maxZ = Math.max(...allXZ.map((p) => p.z)) + MARGIN;
const width = maxX - minX;
const height = maxZ - minZ;

// Colors mirror the Messenger-regraded world palette (src/assets/loadCampus.ts
// COLOR_OVERRIDES): sage lawn, grey-green asphalt, granite footways, white
// buildings, TP-red landmark fills.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(1)} ${minZ.toFixed(1)} ${width.toFixed(1)} ${height.toFixed(1)}">
<rect x="${minX.toFixed(1)}" y="${minZ.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}" fill="#b2c08c"/>
<g stroke="#9aa49d" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round">
${roads.map((pts) => `<polyline points="${pts}"/>`).join('\n')}
</g>
<g stroke="#cfd1c5" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
${footways.map((pts) => `<polyline points="${pts}"/>`).join('\n')}
</g>
<g fill="#9cb98f">
${pitches.map((pts) => `<polygon points="${pts}"/>`).join('\n')}
</g>
<g fill="#f6f4f0" stroke="#454b52" stroke-width="1.6" stroke-linejoin="round">
${buildingPolys.filter((b) => !b.named).map((b) => `<polygon points="${b.pts}"/>`).join('\n')}
</g>
<g fill="#cd5454" stroke="#454b52" stroke-width="1.6" stroke-linejoin="round">
${buildingPolys.filter((b) => b.named).map((b) => `<polygon points="${b.pts}"/>`).join('\n')}
</g>
</svg>
`;

writeFileSync('public/assets/campus_map.svg', svg);
writeFileSync(
  'public/assets/campus_map.json',
  JSON.stringify({ minX, minZ, width, height }),
);
console.log(
  `campus_map.svg: ${buildingPolys.length} buildings, ${roads.length} roads, ` +
    `${footways.length} footways, ${pitches.length} pitches; ` +
    `bounds ${width.toFixed(0)}x${height.toFixed(0)}m`,
);
