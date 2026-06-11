# ASSET_SPEC — TP Campus Explorer asset pipeline

Contract between the Blender-side pipeline and the web app. Proven end-to-end
on 2026-06-11 with one real building (Temasek Convention Centre, OSM way
`502802243`).

## Required files (drop into `public/assets/`)

| File | Contents |
|---|---|
| `campus_visual.glb` | Draco-compressed visual meshes (what the player sees) |
| `campus_collision.glb` | Drastically simplified collision meshes (walkable floors, ramps, solid walls ONLY) |
| `*.ktx2` | Baked textures, KTX2/Basis (only once baking happens; flat-color massing needs none) |

When both `.glb` files exist the loader (`src/assets/loadCampus.ts`) uses them;
when absent it falls back to placeholders. The console logs which path ran.

## The two-collection rule

Everything in Blender lives in exactly two collections:

- **`Visual`** — low-poly silhouette the player sees. Materials allowed.
- **`Collision`** — minimal geometry only: ground planes, floors, ramps, outer
  walls. No props, no detail, no interiors. Minimal collision geometry is what
  keeps the BVH physics fast.

Each is exported as its own `.glb` (see commands below).

## Naming conventions

- Building meshes: `Building_<ShortName>` (e.g. `Building_ConventionCentre`).
  The web app will use this prefix to build its highlight list.
- Collision twins: same name + `_col`.
- Ground meshes: `Ground` / `Ground_col`.
- Future: a `Spawn` empty marks the avatar drop-in point. Until it ships, the
  loader hardcodes a spawn clear of the test building (see `loadCampus.ts`).

## Coordinate/units convention

- 1 Blender unit = 1 meter; Z-up in Blender (the glTF exporter emits Y-up).
- Test-building file: world origin = the building's footprint centroid.
- Full-campus pass: world origin = campus centroid; buildings keep their true
  relative positions (Overpass data provides lat/lon; the projection used is
  equirectangular around the centroid — see `tools/bpy/step1_build_test_building.py`).

## Poly-count budgets

- Single building: ≤ 500 tris visual, ≤ 100 tris collision.
  (Test building: ~24 tris visual — OSM massing is naturally cheap.)
- Full campus target: ≤ 50k tris visual total, ≤ 5k tris collision total.
- Props (trees, benches): modeled once, scattered via `InstancedMesh` in-app —
  never duplicated in the export.

## Data source: Overpass instead of blosm (flagged deviation)

The spec named the blosm addon, but it is distributed via Gumroad checkout and
cannot be installed unattended. The pipeline instead pulls the same OSM data
directly:

```
node tools/fetch-osm.mjs        # → tools/data/tp_buildings.json (68 buildings)
```

OSM tagging reality (confirmed): most TP buildings have no name, many have
`height=0` or no levels tag. Heights default to `levels × 3.5 m`, fallback
3 levels. Landmark choices and green-space boundaries still need human
confirmation per the spec.

## Blender bridge (driving the live session)

Blender must be open with the blender-mcp addon connected (port 9876). The MCP
server is registered (`claude mcp add -s user blender -- uvx blender-mcp`) for
new Claude Code sessions; `tools/blender-bridge.mjs` talks to the same socket
directly from scripts:

```
node tools/blender-bridge.mjs get_scene_info
node tools/blender-bridge.mjs execute_code --file tools/bpy/<script>.py
node tools/blender-bridge.mjs get_viewport_screenshot "{\"max_size\":1280,\"filepath\":\"C:/path/shot.png\"}"
```

Pipeline scripts (in `tools/bpy/`):

1. `step0_clear_scene.py` — delete default Cube, report addons.
2. `step1_build_test_building.py` — footprint → extruded prism → Visual +
   Collision collections.
3. `frame_view.py` — frame viewport for screenshots.
4. `step4_export.py` — export each collection to a raw `.glb` in `%TEMP%\tp-export`.

## CLI commands (syntax verified against @gltf-transform/cli 4.4.0)

```
# Draco geometry compression (raw export → public/assets)
npx gltf-transform draco <input.glb> <output.glb>

# KTX2 texture compression — once baked textures exist
npx gltf-transform etc1s <input.glb> <output.glb>   # smaller, lossier
npx gltf-transform uastc <input.glb> <output.glb>   # higher quality
```

Measured on the test building: visual 3.36 KB → 2.06 KB, collision
3.02 KB → 1.71 KB (GLB header overhead dominates at this size; expect 70–80%
reduction on real campus-scale geometry).

## Step 3 (baking) — still human-led

Massing-style buildings ship flat colors; the app's cel shader provides the
look, so no bake is required for them. If/when baked lighting is wanted:
bake AO/shadows into diffuse in Blender, export, then run the KTX2 command
above. UV-unwrap quality and bake results need human eyes — do not run
unattended.

## Loader behavior on real assets

`loadCampus.ts` swaps every glTF `MeshStandardMaterial` for the cel
`ShaderMaterial`, preserving `color` and `map` — the app has no real-time
lights, so PBR materials would render black. This happens automatically; asset
authors only need correct base colors/textures.
