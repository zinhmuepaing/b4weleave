# ASSET_SPEC — TP Campus Explorer asset pipeline

Contract between the Blender-side pipeline and the web app. Proven end-to-end
on 2026-06-11 with one real building (Temasek Convention Centre, OSM way
`502802243`), then run for the **full campus** the same day: 69 buildings
(68 ways + 1 multipolygon relation) via `tools/bpy/step1_build_full_campus.py`.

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

- Building meshes: `Building_<ShortName>` for OSM-named buildings,
  `Building_<wayId>` for the (many) unnamed ones. The web app builds its
  highlight/navigation list from this prefix.
- OSM names ship as a `label` custom property (requires `export_extras=True`
  in the glTF export) → arrives in three.js as `mesh.userData.label`; the UI
  panel prefers it and sorts labeled buildings first.
- Collision twins: same name + `_col`.
- Ground meshes: `Ground` / `Ground_col`.
- A `Spawn` empty in the Visual collection marks the avatar drop-in point
  (placed on probed-clear ground by the build script). The loader reads it and
  falls back to a hardcoded point only for pre-Spawn exports.

## Coordinate/units convention

- 1 Blender unit = 1 meter; Z-up in Blender (the glTF exporter emits Y-up).
- Full-campus origin (current assets): the campus **bbox center**, lat/lon
  `1.345298, 103.931799`. Buildings keep true relative positions via an
  equirectangular projection around that point
  (`tools/bpy/step1_build_full_campus.py`). Campus extent: ~938m × ~782m.
- (Historical: the single-test-building file used the building's own footprint
  centroid as origin — `tools/bpy/step1_build_test_building.py`.)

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
2. `step1_build_test_building.py` — single-building proof (historical).
3. `step1_build_full_campus.py` — all 69 footprints → prisms with the
   real-TP aesthetic (docs/TP_AESTHETIC.md): white/light-grey bodies, ribbon
   glazing as **per-building `<name>_win` objects** (the app LODs them out at
   320m), per-school accent parapet bands (5 merged `Bands_*` meshes),
   path-facing doors, pale roofs + utility boxes, blue walk-under canopies on
   columns for buildings ≤ 4m, ground, `Spawn` empty, `label` props.
   Idempotent (collections are cleared and rebuilt each run).
4. `step2_dress_campus.py` — campus dressing from `tp_landcover.json`
   (fetched by `tools/fetch-osm-landcover.mjs`): path/road ribbons and sports
   pitches as flat decals merged per category, a `Shadows` mesh (exact swept
   silhouette of each building footprint along the cel sun direction, length
   scaled by height — the loader swaps it to translucent depth-writing black so
   overlaps darken once), tree positions → `public/assets/campus_trees.json`,
   and path-side props (lamps every ~26m alternating sides, benches facing
   footways, traffic cones near service roads) →
   `public/assets/campus_props.json`. All prop/tree JSON is in three.js coords
   (`{x, z}`, `ry` yaw where it matters); the app renders them via
   InstancedMesh (trees+shadows 3 draws, props 5 draws). OSM has **no**
   green-space polygons or mapped trees inside TP (confirmed 2026-06-11), so
   trees are scattered procedurally clear of buildings/paths/pitches —
   placement pending human confirmation. Run after `step1_build_full_campus.py`.
5. `frame_view.py` — frame viewport for screenshots. (Campus-scale framing
   needs viewport `clip_end` raised; default 1000m clips the pulled-back view.)
6. `step4_export.py` — export each collection to a raw `.glb` in
   `%TEMP%\tp-export` (with `export_extras=True` for the labels).

## CLI commands (syntax verified against @gltf-transform/cli 4.4.0)

```
# Draco geometry compression (raw export → public/assets)
npx gltf-transform draco <input.glb> <output.glb>

# KTX2 texture compression — once baked textures exist
npx gltf-transform etc1s <input.glb> <output.glb>   # smaller, lossier
npx gltf-transform uastc <input.glb> <output.glb>   # higher quality
```

Measured on the test building: visual 3.36 KB → 2.06 KB, collision
3.02 KB → 1.71 KB (GLB header overhead dominates at this size).
Full campus: visual 171 KB → 60 KB, collision 169 KB → 58 KB (~65%).
Total initial geometry payload: ~118 KB for the entire campus.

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
