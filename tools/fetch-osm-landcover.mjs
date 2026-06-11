#!/usr/bin/env node
/**
 * Fetches TP campus "dressing" data from Overpass: green spaces, water,
 * sports pitches, parking, the path/road network, and individual mapped
 * trees. Complements fetch-osm.mjs (buildings); consumed by
 * tools/bpy/step2_dress_campus.py.
 */
import { writeFileSync, mkdirSync } from 'node:fs';

const query = `
[out:json][timeout:90];
area["name"="Temasek Polytechnic"]["amenity"="college"]->.tp;
(
  way["landuse"~"grass|recreation_ground|meadow"](area.tp);
  way["leisure"~"park|garden|pitch|track|playground"](area.tp);
  way["natural"~"water|wood|scrub|grassland"](area.tp);
  way["amenity"="parking"](area.tp);
  way["highway"](area.tp);
  node["natural"="tree"](area.tp);
  relation["landuse"~"grass|recreation_ground"](area.tp);
  relation["natural"="water"](area.tp);
);
out geom;
`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

let data = null;
for (const endpoint of ENDPOINTS) {
  const response = await fetch(endpoint, {
    method: 'POST',
    body: `data=${encodeURIComponent(query)}`,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'tp-campus-explorer-asset-pipeline/1.0 (educational project)',
    },
  }).catch((error) => ({ ok: false, status: 0, statusText: String(error) }));
  if (response.ok) {
    data = await response.json();
    break;
  }
  console.error(`${endpoint}: ${response.status} ${response.statusText} — trying next mirror`);
}
if (!data) {
  console.error('all Overpass endpoints failed');
  process.exit(1);
}

mkdirSync('tools/data', { recursive: true });
writeFileSync('tools/data/tp_landcover.json', JSON.stringify(data, null, 1));

const counts = {};
for (const element of data.elements) {
  const tags = element.tags ?? {};
  const kind =
    tags.highway ? `highway=${tags.highway}`
    : tags.landuse ? `landuse=${tags.landuse}`
    : tags.leisure ? `leisure=${tags.leisure}`
    : tags.natural ? `natural=${tags.natural}`
    : tags.amenity ? `amenity=${tags.amenity}`
    : element.type;
  counts[kind] = (counts[kind] ?? 0) + 1;
}
console.log(JSON.stringify(counts, null, 2));
