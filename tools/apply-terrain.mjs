#!/usr/bin/env node
/**
 * Drapes the flat campus onto real terrain (CLAUDE.md "Pending work" #1).
 *
 * Reads tools/data/tp_dem.json (tools/fetch-dem.mjs) and rewrites
 * public/assets/campus_visual.glb + campus_collision.glb + the instance JSONs
 * so everything sits on the DEM-derived height field:
 *
 * - Height function: smoothstep-bilinear DEM sample, re-based to 0 at the
 *   world origin, times EXAGGERATION — then **plateau-flattened under every
 *   building footprint** (constant height inside the polygon, blending back
 *   to terrain over FALLOFF meters) so buildings stay rigid even though the
 *   detail meshes (Windows/Doors/Roofs/...) are merged across buildings and
 *   are displaced per-vertex.
 * - `Ground` / `Ground_col` (single quads) are rebuilt as displaced grids.
 * - Flat ground decals (Paths_*, Pitches, GrassPatches, Shadows) are
 *   subdivided until no edge exceeds a cap, then draped. `Paths_steps` is
 *   subdivided finely and its heights quantized into 0.17m treads — visual
 *   staircases over the smooth collision ramp (the classic stairs trick).
 * - Everything else gets per-vertex `y += h(x,z)`.
 * - The Spawn empty and campus_trees.json / campus_props.json gain heights.
 *
 * Idempotence: this reads the *flat* exports, so rerun the Blender pipeline
 * (or restore the flat GLBs) before re-applying — do not run twice in a row.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { draco, prune } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { buildHeightField, makeGridSampler, EXAGGERATION } from './lib/heightfield.mjs';

const GROUND_STEP = 12; // m — rebuilt ground grid spacing
const DECAL_MAX_EDGE = 6; // m — subdivision cap for ground decals (≤ grid step)
const SHADOW_MAX_EDGE = 11; // m — translucent shadows tolerate small burial; save tris
const STEPS_MAX_EDGE = 1.0; // m — fine subdivision for staircases
const TREAD = 0.17; // m — stair tread height

// Height field shared with build-street-props.mjs (tools/lib/heightfield.mjs).
const { height, terrain } = buildHeightField();

// Everything except the ground itself drapes via this sampler over the
// rebuilt ground grid — set once the visual Ground is processed — so decals
// and props sit flush on the rendered mesh, not on the analytic field
// (which deviates up to ~0.3m between grid nodes at plateau falloffs).
let sampleGround = null;

// ---------- glb processing ----------

const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});

const DECAL = /^(Paths_|Pitches$|GrassPatches$|Shadows$)/;

function nodeWorldOffset(node) {
  // The pipeline exports geometry in world coords with identity transforms;
  // tolerate plain translations, reject anything else.
  let x = 0, y = 0, z = 0;
  for (let n = node; n; n = n.getParentNode?.() ?? null) {
    const r = n.getRotation();
    const s = n.getScale();
    if (r.some((v, i) => v !== (i === 3 ? 1 : 0)) || s.some((v) => v !== 1)) {
      throw new Error(`node ${n.getName()} has rotation/scale — unsupported`);
    }
    const t = n.getTranslation();
    x += t[0]; y += t[1]; z += t[2];
  }
  return { x, y, z };
}

function drapePrimitive(prim, offset, quantize) {
  const pos = prim.getAttribute('POSITION');
  const arr = pos.getArray();
  for (let i = 0; i < arr.length; i += 3) {
    let h = sampleGround(arr[i] + offset.x, arr[i + 2] + offset.z);
    if (quantize) h = Math.round(h / TREAD) * TREAD;
    arr[i + 1] += h;
  }
  pos.setArray(arr);
}

/**
 * Drape a flat decal triangle soup so it CONFORMS to the ground mesh.
 * Vertices land exactly on ground+base, but a straight triangle chord can
 * still cut under a convex crease of the 12m ground grid (plateau skirts) by
 * more than the decal's base offset — which buried the roads. Any edge whose
 * midpoint dips below ground+base-tolerance is split (midpoint re-draped)
 * until the whole decal hugs the surface.
 */
function conformDrape(flat, offset, quantize) {
  const sample = (x, z) => sampleGround(x + offset.x, z + offset.z);
  const tris = [];
  for (let i = 0; i < flat.length; i += 9) {
    const vert = (k) => {
      const x = flat[i + k * 3];
      const base = flat[i + k * 3 + 1];
      const z = flat[i + k * 3 + 2];
      return [x, base + sample(x, z), z, base]; // [x, y, z, baseOffset]
    };
    const tri = [vert(0), vert(1), vert(2)];
    // The Blender pipeline exports these decals wound FACE-DOWN (avg normal
    // y ≈ -1), so the single-sided cel material has been backface-culling
    // every path since the original export. Enforce upward winding.
    const [a, b, c] = tri;
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (ny < 0) {
      tri[1] = c;
      tri[2] = b;
    }
    tris.push(tri);
  }
  const MIN_EDGE2 = 0.6 * 0.6; // don't split below 0.6m — runaway guard
  const TOLERANCE = 0.04;
  const out = [];
  while (tris.length) {
    const tri = tris.pop();
    let worstEdge = -1;
    let worstSag = TOLERANCE;
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3];
      const ex = a[0] - b[0], ez = a[2] - b[2];
      if (ex * ex + ez * ez < MIN_EDGE2) continue;
      const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2;
      const groundY = sample(mx, mz) + (a[3] + b[3]) / 2;
      const sag = groundY - (a[1] + b[1]) / 2;
      if (sag > worstSag) {
        worstSag = sag;
        worstEdge = e;
      }
    }
    if (worstEdge < 0) {
      out.push(tri);
      continue;
    }
    const a = tri[worstEdge], b = tri[(worstEdge + 1) % 3], c = tri[(worstEdge + 2) % 3];
    const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, mb = (a[3] + b[3]) / 2;
    const m = [mx, mb + sample(mx, mz), mz, mb];
    tris.push([a, m, c], [m, b, c]);
  }
  const arr = new Float32Array(out.length * 9);
  out.forEach((t, i) => {
    for (let k = 0; k < 3; k++) arr.set([t[k][0], t[k][1], t[k][2]], i * 9 + k * 3);
  });
  if (quantize) {
    for (let i = 1; i < arr.length; i += 3) arr[i] = Math.round(arr[i] / TREAD) * TREAD;
  }
  return arr;
}

function subdividePrimitive(prim, maxEdge) {
  // Indexed/non-indexed triangles → soup → longest-edge midpoint splits.
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices()?.getArray();
  let tris = [];
  const vertexAt = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  const count = idx ? idx.length : pos.length / 3;
  for (let i = 0; i < count; i += 3) {
    tris.push([
      vertexAt(idx ? idx[i] : i),
      vertexAt(idx ? idx[i + 1] : i + 1),
      vertexAt(idx ? idx[i + 2] : i + 2),
    ]);
  }
  const len2 = (a, b) => (a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2; // XZ only
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const cap = maxEdge * maxEdge;
  const out = [];
  while (tris.length) {
    const [a, b, c] = tris.pop();
    const ab = len2(a, b), bc = len2(b, c), ca = len2(c, a);
    const longest = Math.max(ab, bc, ca);
    if (longest <= cap) {
      out.push([a, b, c]);
    } else if (longest === ab) {
      const m = mid(a, b); tris.push([a, m, c], [m, b, c]);
    } else if (longest === bc) {
      const m = mid(b, c); tris.push([b, m, a], [m, c, a]);
    } else {
      const m = mid(c, a); tris.push([c, m, b], [m, a, b]);
    }
  }
  const flat = new Float32Array(out.length * 9);
  out.forEach((t, i) => flat.set([...t[0], ...t[1], ...t[2]], i * 9));
  return flat;
}

function flatNormals(positions) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const ux = positions[i + 3] - ax, uy = positions[i + 4] - ay, uz = positions[i + 5] - az;
    const vx = positions[i + 6] - ax, vy = positions[i + 7] - ay, vz = positions[i + 8] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let v = 0; v < 3; v++) normals.set([nx, ny, nz], i + v * 3);
  }
  return normals;
}

function rebuildGround(doc, prim) {
  const old = prim.getAttribute('POSITION').getArray();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, baseY = 0;
  for (let i = 0; i < old.length; i += 3) {
    minX = Math.min(minX, old[i]); maxX = Math.max(maxX, old[i]);
    minZ = Math.min(minZ, old[i + 2]); maxZ = Math.max(maxZ, old[i + 2]);
    baseY = old[i + 1];
  }
  const cols = Math.ceil((maxX - minX) / GROUND_STEP) + 1;
  const rows = Math.ceil((maxZ - minZ) / GROUND_STEP) + 1;
  const positions = new Float32Array(cols * rows * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = minX + (c / (cols - 1)) * (maxX - minX);
      const z = minZ + (r / (rows - 1)) * (maxZ - minZ);
      positions.set([x, baseY + height(x, z), z], (r * cols + c) * 3);
    }
  }
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i0 = r * cols + c;
      indices.set([i0, i0 + cols, i0 + 1, i0 + 1, i0 + cols, i0 + cols + 1], k);
      k += 6;
    }
  }
  // Smooth normals from the height field (analytic central difference).
  const normals = new Float32Array(cols * rows * 3);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], z = positions[i + 2];
    const e = 2;
    const nx = height(x - e, z) - height(x + e, z);
    const nz = height(x, z - e) - height(x, z + e);
    const l = Math.hypot(nx, 2 * e, nz);
    normals.set([nx / l, (2 * e) / l, nz / l], i);
  }
  const buffer = doc.getRoot().listBuffers()[0];
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer));
  for (const semantic of prim.listSemantics()) {
    if (semantic !== 'POSITION' && semantic !== 'NORMAL') prim.setAttribute(semantic, null);
  }
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer));

  // Grid description for the flush-drape sampler (and street-props tooling).
  const heights = new Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) heights[i] = +positions[i * 3 + 1].toFixed(3);
  return { minX, maxX, minZ, maxZ, cols, rows, heights };
}

async function processGlb(path) {
  const doc = await io.read(path);
  const buffer = doc.getRoot().listBuffers()[0];
  const stats = [];

  // Pass 1 — rebuild the ground first so its grid drives all other draping.
  let grid = null;
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    const mesh = node.getMesh();
    if (!mesh || (name !== 'Ground' && name !== 'Ground_col')) continue;
    for (const prim of mesh.listPrimitives()) {
      grid = rebuildGround(doc, prim);
      stats.push(`${name} grid ${grid.cols}x${grid.rows}`);
    }
  }
  if (!grid) throw new Error(`${path}: no Ground mesh found`);
  sampleGround = makeGridSampler(grid);

  // Pass 2 — drape everything else onto that grid.
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    const mesh = node.getMesh();
    if (!mesh) {
      if (name === 'Spawn') {
        const t = node.getTranslation();
        node.setTranslation([t[0], t[1] + sampleGround(t[0], t[2]), t[2]]);
        stats.push('Spawn lifted');
      }
      continue;
    }
    if (name === 'Ground' || name === 'Ground_col') continue;
    const offset = nodeWorldOffset(node);
    for (const prim of mesh.listPrimitives()) {
      if (DECAL.test(name)) {
        const isSteps = name === 'Paths_steps';
        const cap = isSteps ? STEPS_MAX_EDGE : name === 'Shadows' ? SHADOW_MAX_EDGE : DECAL_MAX_EDGE;
        const positions = conformDrape(subdividePrimitive(prim, cap), offset, isSteps);
        prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer));
        prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(flatNormals(positions)).setBuffer(buffer));
        for (const semantic of prim.listSemantics()) {
          if (semantic !== 'POSITION' && semantic !== 'NORMAL') prim.setAttribute(semantic, null);
        }
        prim.setIndices(null);
        stats.push(`${name} draped (${positions.length / 9} tris)`);
      } else {
        drapePrimitive(prim, offset, false);
      }
    }
  }
  // keepLeaves: the Spawn empty is a meshless leaf node prune would delete.
  await doc.transform(prune({ keepLeaves: true }), draco());
  await io.write(path, doc);
  console.log(`${path}: ${stats.join(', ')}`);
  return grid;
}

const visualGrid = await processGlb('public/assets/campus_visual.glb');
await processGlb('public/assets/campus_collision.glb');

// Published for build-street-props.mjs so street furniture sits flush too.
writeFileSync('tools/data/ground_grid.json', JSON.stringify(visualGrid));

// ---------- instance JSONs ----------

const sampleVisual = makeGridSampler(visualGrid);

const treesPath = 'public/assets/campus_trees.json';
const trees = JSON.parse(readFileSync(treesPath, 'utf8'));
for (const tree of trees.trees) tree.y = +sampleVisual(tree.x, tree.z).toFixed(2);
writeFileSync(treesPath, JSON.stringify(trees));

const propsPath = 'public/assets/campus_props.json';
const props = JSON.parse(readFileSync(propsPath, 'utf8'));
for (const list of [props.lamps, props.benches, props.cones]) {
  for (const prop of list) prop.y = +sampleVisual(prop.x, prop.z).toFixed(2);
}
writeFileSync(propsPath, JSON.stringify(props));

const sample = [terrain(-400, -300), terrain(0, 0), terrain(400, 300), terrain(-300, 300), terrain(300, -300)];
console.log(
  `instance JSONs updated. terrain sample heights: ` +
    sample.map((h) => h.toFixed(1)).join(' / ') +
    ` (exaggeration ${EXAGGERATION}x)`,
);
