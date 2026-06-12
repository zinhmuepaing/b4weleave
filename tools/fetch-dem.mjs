#!/usr/bin/env node
/**
 * Fetches a ~25m elevation grid over the TP campus bounds from OpenTopoData
 * (SRTM 30m; `--dataset mapzen` to switch) and stores it for
 * tools/apply-terrain.mjs.
 *
 * The grid is laid out in the app's world coordinates (x east, z south,
 * bbox-center origin — identical to build-minimap.mjs / the bpy pipeline) and
 * converted back to lat/lon only for the API query.
 *
 * Output: tools/data/tp_dem.json
 *   { origin: {lat0, lon0}, minX, minZ, step, cols, rows,
 *     elevations: number[rows*cols]   // meters ASL, row-major, z then x }
 */
import { readFileSync, writeFileSync } from 'node:fs';

const dataset = process.argv.includes('--dataset')
  ? process.argv[process.argv.indexOf('--dataset') + 1]
  : 'srtm30m';

// Same origin as build-minimap.mjs: bbox center of all building rings.
const buildings = JSON.parse(readFileSync('tools/data/tp_buildings.json', 'utf8'));
const rings = [];
for (const element of buildings.elements) {
  if (element.type === 'way' && element.geometry) rings.push(element.geometry);
  else if (element.type === 'relation') {
    for (const member of element.members ?? []) {
      if (member.role === 'outer' && member.geometry) rings.push(member.geometry);
    }
  }
}
const lats = rings.flat().map((p) => p.lat);
const lons = rings.flat().map((p) => p.lon);
const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
const cosLat = Math.cos((lat0 * Math.PI) / 180);

const bounds = JSON.parse(readFileSync('public/assets/campus_map.json', 'utf8'));
const STEP = 25;
// One extra ring of samples beyond the bounds so interpolation never clamps.
const minX = bounds.minX - STEP;
const minZ = bounds.minZ - STEP;
const cols = Math.ceil((bounds.width + 2 * STEP) / STEP) + 1;
const rows = Math.ceil((bounds.height + 2 * STEP) / STEP) + 1;

const toLatLon = (x, z) => ({
  lat: lat0 - z / 110540,
  lon: lon0 + x / (111320 * cosLat),
});

const points = [];
for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    points.push(toLatLon(minX + c * STEP, minZ + r * STEP));
  }
}
console.log(`querying ${points.length} points (${cols}x${rows}) from ${dataset}…`);

const elevations = new Array(points.length);
for (let i = 0; i < points.length; i += 100) {
  const batch = points.slice(i, i + 100);
  const body = `locations=${batch.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('|')}`;
  let data;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`https://api.opentopodata.org/v1/${dataset}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
      data = await response.json();
      break;
    } catch (error) {
      if (attempt >= 4) {
        console.error(`OpenTopoData failed after ${attempt} attempts: ${error.message ?? error}`);
        process.exit(1);
      }
      console.warn(`  retry ${attempt} (${error.message ?? error})`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  data.results.forEach((res, j) => {
    elevations[i + j] = res.elevation;
  });
  process.stdout.write(`  ${Math.min(i + 100, points.length)}/${points.length}\n`);
  // Public API rate limit: 1 call/second.
  if (i + 100 < points.length) await new Promise((r) => setTimeout(r, 1100));
}

const missing = elevations.filter((e) => e === null || e === undefined).length;
const valid = elevations.filter((e) => typeof e === 'number');
console.log(
  `elevation range ${Math.min(...valid).toFixed(1)}–${Math.max(...valid).toFixed(1)}m ASL, ` +
    `${missing} missing samples`,
);

writeFileSync(
  'tools/data/tp_dem.json',
  JSON.stringify({ dataset, origin: { lat0, lon0 }, minX, minZ, step: STEP, cols, rows, elevations }),
);
console.log(`wrote tools/data/tp_dem.json (${cols}x${rows} @ ${STEP}m)`);
