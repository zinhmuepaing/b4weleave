/**
 * Shared campus height field: DEM sampling + building-plateau flattening.
 * Used by apply-terrain.mjs (drapes the GLBs) and build-street-props.mjs
 * (drapes generated street props) so every consumer agrees on heights.
 *
 * The returned `height(x, z)` is in app world units, re-based to 0 at the
 * world origin and exaggerated; constant inside each building footprint.
 */
import { readFileSync } from 'node:fs';

export const EXAGGERATION = 1.15; // campus has ~20m of genuine relief; just a nudge
export const FALLOFF = 14; // m — plateau blend distance outside building footprints

const smooth = (t) => t * t * (3 - 2 * t);

export function buildHeightField() {
  const dem = JSON.parse(readFileSync('tools/data/tp_dem.json', 'utf8'));

  // SRTM is a surface model: tall buildings and tree canopy contaminate it
  // (the raw grid spikes to 97m ASL — eastern Singapore has no such hills).
  // Clamp to a sane band, median-filter the spikes, then blur to rolling form.
  {
    const sorted = [...dem.elevations].sort((a, b) => a - b);
    const cap = sorted[Math.floor(0.9 * sorted.length)];
    const floor = sorted[Math.floor(0.02 * sorted.length)];
    let grid = dem.elevations.map((e) => Math.min(Math.max(e ?? floor, floor), cap));
    const at = (g, r, c) =>
      g[Math.min(Math.max(r, 0), dem.rows - 1) * dem.cols + Math.min(Math.max(c, 0), dem.cols - 1)];
    const median = new Array(grid.length);
    for (let r = 0; r < dem.rows; r++) {
      for (let c = 0; c < dem.cols; c++) {
        const window = [];
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) window.push(at(grid, r + dr, c + dc));
        window.sort((a, b) => a - b);
        median[r * dem.cols + c] = window[4];
      }
    }
    grid = median;
    for (let pass = 0; pass < 2; pass++) {
      const blurred = new Array(grid.length);
      for (let r = 0; r < dem.rows; r++) {
        for (let c = 0; c < dem.cols; c++) {
          let sum = 0;
          for (let dr = -1; dr <= 1; dr++)
            for (let dc = -1; dc <= 1; dc++) sum += at(grid, r + dr, c + dc);
          blurred[r * dem.cols + c] = sum / 9;
        }
      }
      grid = blurred;
    }
    dem.elevations = grid;
  }

  function rawElevation(x, z) {
    const fx = Math.min(Math.max((x - dem.minX) / dem.step, 0), dem.cols - 1.001);
    const fz = Math.min(Math.max((z - dem.minZ) / dem.step, 0), dem.rows - 1.001);
    const c = Math.floor(fx);
    const r = Math.floor(fz);
    const tx = smooth(fx - c);
    const tz = smooth(fz - r);
    const at = (rr, cc) => dem.elevations[rr * dem.cols + cc] ?? 0;
    return (
      at(r, c) * (1 - tx) * (1 - tz) +
      at(r, c + 1) * tx * (1 - tz) +
      at(r + 1, c) * (1 - tx) * tz +
      at(r + 1, c + 1) * tx * tz
    );
  }

  const baseElevation = rawElevation(0, 0);
  const terrain = (x, z) => (rawElevation(x, z) - baseElevation) * EXAGGERATION;

  // Building plateaus (same origin as the bpy pipeline / build-minimap.mjs).
  const buildings = JSON.parse(readFileSync('tools/data/tp_buildings.json', 'utf8'));
  const rawRings = [];
  for (const element of buildings.elements) {
    if (element.type === 'way' && element.geometry) rawRings.push(element.geometry);
    else if (element.type === 'relation') {
      for (const member of element.members ?? []) {
        if (member.role === 'outer' && member.geometry) rawRings.push(member.geometry);
      }
    }
  }
  const { lat0, lon0 } = dem.origin;
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  const project = (p) => ({
    x: (p.lon - lon0) * 111320 * cosLat,
    z: -(p.lat - lat0) * 110540,
  });

  const plateaus = rawRings.map((ring) => {
    const pts = ring.map(project);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let cx = 0, cz = 0;
    for (const p of pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      cx += p.x; cz += p.z;
    }
    cx /= pts.length; cz /= pts.length;
    return {
      pts,
      minX: minX - FALLOFF, maxX: maxX + FALLOFF,
      minZ: minZ - FALLOFF, maxZ: maxZ + FALLOFF,
      height: terrain(cx, cz),
    };
  });

  function pointInPolygon(x, z, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) {
        inside = !inside;
      }
    }
    return inside;
  }

  function distToPolygon(x, z, pts) {
    let best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      const dx = b.x - a.x, dz = b.z - a.z;
      const t = Math.min(Math.max(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0), 1);
      const px = a.x + t * dx - x, pz = a.z + t * dz - z;
      best = Math.min(best, px * px + pz * pz);
    }
    return Math.sqrt(best);
  }

  /** Terrain height with building plateaus blended in. */
  function height(x, z) {
    const h = terrain(x, z);
    let blended = h;
    let bestW = 0;
    for (const p of plateaus) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      const w = pointInPolygon(x, z, p.pts)
        ? 1
        : Math.max(0, 1 - distToPolygon(x, z, p.pts) / FALLOFF);
      if (w > bestW) {
        bestW = w;
        blended = h + (p.height - h) * smooth(w);
      }
    }
    return blended;
  }

  return { height, terrain, project, origin: { lat0, lon0 } };
}

/**
 * Piecewise-linear sampler over the rebuilt ground grid (apply-terrain.mjs
 * writes tools/data/ground_grid.json). Replicates the exact triangle split of
 * the rendered mesh, so anything draped with it sits flush on the visible
 * ground — the analytic field deviates from the mesh by up to ~0.3m between
 * grid nodes at plateau falloffs, which buried road decals.
 */
export function makeGridSampler(grid) {
  const { minX, maxX, minZ, maxZ, cols, rows, heights } = grid;
  const dx = (maxX - minX) / (cols - 1);
  const dz = (maxZ - minZ) / (rows - 1);
  return function sample(x, z) {
    const fx = Math.min(Math.max((x - minX) / dx, 0), cols - 1.000001);
    const fz = Math.min(Math.max((z - minZ) / dz, 0), rows - 1.000001);
    const c = Math.floor(fx);
    const r = Math.floor(fz);
    const u = fx - c;
    const v = fz - r;
    const hA = heights[r * cols + c]; // (c, r)
    const hB = heights[(r + 1) * cols + c]; // (c, r+1)
    const hC = heights[r * cols + c + 1]; // (c+1, r)
    const hD = heights[(r + 1) * cols + c + 1]; // (c+1, r+1)
    // Same diagonal as rebuildGround's index pattern: triangles (A,B,C) / (C,B,D).
    return u + v <= 1
      ? hA + (hC - hA) * u + (hB - hA) * v
      : hD + (hB - hD) * (1 - u) + (hC - hD) * (1 - v);
  };
}
