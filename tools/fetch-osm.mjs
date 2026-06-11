#!/usr/bin/env node
/**
 * Fetches Temasek Polytechnic building footprints (with height tags where
 * available) from the OpenStreetMap Overpass API and stores the raw result.
 * Replaces the blosm addon import for the Claude-driven pipeline; same data.
 */
import { writeFileSync, mkdirSync } from 'node:fs';

const query = `
[out:json][timeout:60];
area["name"="Temasek Polytechnic"]["amenity"="college"]->.tp;
(
  way["building"](area.tp);
  relation["building"](area.tp);
);
out geom;
`;

const response = await fetch('https://overpass-api.de/api/interpreter', {
  method: 'POST',
  body: `data=${encodeURIComponent(query)}`,
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': 'tp-campus-explorer-asset-pipeline/1.0 (educational project)',
  },
});
if (!response.ok) {
  console.error(`Overpass error: ${response.status} ${response.statusText}`);
  process.exit(1);
}
const data = await response.json();

mkdirSync('tools/data', { recursive: true });
writeFileSync('tools/data/tp_buildings.json', JSON.stringify(data, null, 1));

const summary = data.elements
  .filter((e) => e.type === 'way' && e.geometry)
  .map((way) => {
    // Rough footprint area via shoelace on equirectangular-projected coords.
    const lat0 = (way.geometry[0].lat * Math.PI) / 180;
    const pts = way.geometry.map((g) => ({
      x: g.lon * 111320 * Math.cos(lat0),
      y: g.lat * 110540,
    }));
    let area = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      area += pts[i].x * pts[i + 1].y - pts[i + 1].x * pts[i].y;
    }
    area = Math.abs(area / 2);
    return {
      id: way.id,
      name: way.tags?.name ?? null,
      building: way.tags?.building,
      levels: way.tags?.['building:levels'] ?? null,
      height: way.tags?.height ?? null,
      nodes: way.geometry.length,
      areaM2: Math.round(area),
    };
  })
  .sort((a, b) => b.areaM2 - a.areaM2);

console.log(JSON.stringify({ total: summary.length, buildings: summary.slice(0, 25) }, null, 2));
