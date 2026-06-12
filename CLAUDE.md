# TP 3D Campus Explorer — project memory

Browser-based, low-payload Three.js walking explorer of the Temasek Polytechnic campus,
modeled on the engineering approach of the WebGL game *Messenger* (Abeto, 2025).
The user walks an avatar around campus. That is the whole experience.

Authoritative docs:

- `TP_Campus_Explorer_BUILD_SPEC.md` — the full ordered build spec. **Gitignored, local-only**; do not assume it exists in clones.
- `docs/ARCHITECTURE.md` — folder map + render-loop and asset contracts.
- `docs/ASSET_SPEC.md` — Blender↔web asset pipeline contract (naming, two-collection rule, CLI commands).

## Phase status (as of 2026-06-11)

Phases execute in the spec's de-risked order 0 → 2 → 1 → 3 → 4.

| Spec phase | Status |
|---|---|
| 0 — Scaffold: renderer, on-demand loop, placeholder campus, debug camera | ✅ done |
| 2 — DRACO/KTX2 loaders, BVH physics (worker-built), kinematic capsule controller, third-person camera, WASD+touch input | ✅ done |
| 3 — Cel shading + inverted-hull outline (click a building to highlight) | ✅ done |
| 4 — Instancing, LOD, draw-call audit, on-demand idle verification | ✅ **complete 2026-06-12** incl. per-building glazing LOD on real assets (`_win` meshes swap out at 320m); audited 68 draws street / 171 aerial, ~97k tris max |
| 1 — Asset pipeline | ✅ full campus + facade detail + **real-TP aesthetic** (docs/TP_AESTHETIC.md): white bodies, ribbon glazing, accent parapet bands, blue walkway canopies; ~244 KB total Draco payload |
| 5 — Multiplayer | ❌ cut by decision; do not build |
| Avatar | ✅ procedural Messenger-style character (`src/avatar/character.ts`) with speed-driven walk cycle; capsule remains the physics shape |

**All build-spec phases are complete** (multiplayer cut, texture baking excluded as human-led). Remaining items are stretch polish, listed below.

**Beyond the spec:** initial Messenger-style UI overlay shipped 2026-06-11 (`src/ui/overlay.ts`) — menu button with building-navigation panel (drives the Phase 3 highlight outlines), help card, respawn, fullscreen. The UI Target section below stays the rulebook for extending it.

**Pending work:**

1. ~~Terrain elevation~~ — ✅ **done 2026-06-12** post-export: `tools/fetch-dem.mjs` (OpenTopoData SRTM 30m → `tools/data/tp_dem.json`) + `tools/apply-terrain.mjs` (drapes both GLBs + instance JSONs; see Terrain section below). The bpy scripts still build flat — terrain is applied after export.
2. **Green-space confirmation** — 550 trees (60% broadleaf / 40% palm) are procedural (OSM has zero green-space polygons inside TP) and await human confirmation/adjustment.
3. **Building name enrichment** — only 3 of 69 buildings are named in OSM; the rest show as `Block <way-id>` in the UI. A human-supplied name map (way-id → block name/school) slots straight into `SHORT_NAMES`/`label` in `tools/bpy/step1_build_full_campus.py`.
4. **Texture baking → KTX2** — excluded (spec marks it human-led; flat cel colors need no bake).

## Commands

```sh
npm run dev        # Vite dev server
npm run build      # tsc + vite build (type-checks; run this to verify changes)
npm run preview
```

Asset-pipeline tools (Phase 1):

- `tools/fetch-osm.mjs` / `tools/fetch-osm-landcover.mjs` — fetch TP buildings / landcover from OSM into `tools/data/`
- `tools/fetch-dem.mjs` — fetch SRTM elevation grid (OpenTopoData) into `tools/data/tp_dem.json`
- `tools/apply-terrain.mjs` — drape flat exports onto terrain (**not idempotent** — restore `tools/data/flat_backup/` first; writes `tools/data/ground_grid.json`)
- `tools/build-street-props.mjs` — generate road dashes / signposts / bollards into `campus_props.json` (run after apply-terrain)
- `tools/build-minimap.mjs` — regenerate `public/assets/campus_map.svg` + bounds JSON (run after data changes)
- `tools/blender-bridge.mjs` — talks to the live Blender MCP socket
- `tools/bpy/*.py` — Blender-side scripts (full campus build, dressing, frame view, export)

Pipeline order when regenerating assets: `step1_build_full_campus.py` → `step2_dress_campus.py` → `step4_export.py` → `gltf-transform draco` → **`fetch-dem.mjs` (once) → `apply-terrain.mjs` → `build-street-props.mjs`** → `build-minimap.mjs`. Flat post-export copies live in `tools/data/flat_backup/`.

**Terrain (2026-06-12, `tools/apply-terrain.mjs` + `tools/lib/heightfield.mjs`):** SRTM is a *surface* model — raw data spikes to 97m over canopy/buildings, so the height field clamps to p90, median-filters, and blurs before use (~17m of relief at 1.15×). Buildings stay rigid via **plateau flattening** (constant height inside each OSM footprint, 14m falloff). The single-quad `Ground`/`Ground_col` are rebuilt as 12m displaced grids; **everything else drapes via the grid sampler, not the analytic field** (they disagree by up to 0.3m between nodes, which buried decals). Ground decals get adaptive *conforming* subdivision (split until no edge midpoint dips under the ground), `Paths_steps` is quantized into 0.17m treads (visual stairs over the smooth collision ramp). **Decal winding bugfix:** the bpy exports wind path/pitch/patch decals face-DOWN, so the single-sided cel material backface-culled every road from day one — apply-terrain re-winds them upward; if you regenerate from Blender, that rerun is what restores the roads. Avatar physics: the capsule skips gravity/collision entirely when grounded-still (`characterController.ts` static rest) — otherwise the slope push-out creeps it downhill forever; anything that teleports the avatar must clear `grounded`. The bpy scripts hold the structural palette, but the final Messenger grade is applied at load/render time: `COLOR_OVERRIDES` in `src/assets/loadCampus.ts` (sage lawn, grey-green asphalt, granite footways — minimap colors in `tools/build-minimap.mjs` mirror them), painted sky dome in `src/assets/sky.ts`, cel band levels + painterly wash in `src/shaders/celShade.glsl.ts`.

**Messenger ink look (2026-06-12, `src/core/postfx.ts`):** every frame renders through `InkPostFX` (wired via `loop.renderFrame`) — scene color (MSAA) + normal/depth targets, then a composite pass draws wobbly hand-ink contour lines (depth second-derivative scaled by view-facing to avoid grazing-ground false positives, normal creases, color detail lines) plus a paper grade (desaturation, warm tint, grain). Detail lines extinguish by ~260m and silhouettes by ~450m — distant geometry must melt into a painted backdrop, or sub-pixel trees shimmer as ink speckle when the camera moves (a previously fixed bug; don't reintroduce). Objects flagged `userData.noInk` (sky, highlight hulls, shadow sheets) are skipped in the normal/depth pass. The always-on inverted-hull outlines were removed; `outline.glsl.ts` hulls remain only for the orange click-highlight.

Stylization elements (all procedural): building cast shadows (swept-silhouette `Shadows` mesh from step2, translucent material assigned by name in `loadCampus.ts`), tree shadow discs + path props (lamps/benches/cones **+ road dashes, signposts, bollards** from `build-street-props.mjs`) via InstancedMesh from pipeline JSON, avatar blob shadow (`characterController.ts`), painted sky-dome wisps (`sky.ts`; the old blob-cloud InstancedMesh was removed with `clouds.ts`).

**Procedural architecture pass (step1, complete 2026-06-12):** 10,557 windows (dark glass quads per floor/wall), 59 path-facing entrance doors, 89 rooftop utility boxes, pale flat roof caps, and 10 low buildings (height ≤ 4m, e.g. The Plaza) converted to **walk-under canopies** — floating roof slabs on 224 columns with **no collision** so the avatar walks beneath. Detail meshes are merged per category (`Windows`, `Doors`, `Roofs`, `RoofUnits`, `Columns`). step2 additionally lays darker grass-tone patches (`GrassPatches`).

## Engine contracts — do not break

- **On-demand rendering** (`src/core/loop.ts`): nothing renders unprompted. Anything that changes pixels MUST call `loop.invalidate()` (one-shot) or `loop.startAnimating(source)` / `stopAnimating(source)` (continuous, e.g. `uTime` uniforms, avatar movement). The HUD frame counter freezing while idle is the acceptance check.
- **Asset contract** (`src/assets/loadCampus.ts`): looks for `campus_visual.glb` + `campus_collision.glb` in `public/assets/`; falls back to `placeholders.ts` when absent; logs which path ran. New assets must require **zero code change** beyond file paths.
- **Two-collection rule**: Blender exports exactly `Visual` (what the player sees) and `Collision` (minimal walkable floors/ramps/walls only). Collision stays drastically simplified — that is what keeps BVH physics fast.
- **Locked tech decisions** (spec §2): vanilla Three.js (no React), strict TypeScript, Vite, Draco + KTX2/Basis, `three-mesh-bvh`, custom kinematic capsule controller (no Ammo/Rapier/Cannon), `SRGBColorSpace`, constant downward gravity (no spherical gravity).
- Campus surfaces render **unlit** (lighting baked into textures / cel ShaderMaterial with fixed sun); scene lights only affect the avatar.

## UI Target

Reference assets: `Messenger Gameplay_UI/` (2 screenshots + `Messenger_GamePlay.mp4`).
The target is Messenger's clean, minimalist in-game UI:

- **Full-bleed 3D viewport** — no bars, panels, or text chrome anywhere.
- **Icon-only buttons**: small rounded-square white tiles, soft drop shadow, dark flat glyph, no labels.
- **Placement**: top-right — menu/list button (supports a small red notification dot). Bottom-right — vertical stack of action buttons (in Messenger: music note, outfit/shirt, emote face). Top-left — minimap card below the dev stats HUD (`src/ui/minimap.ts`; static SVG from `tools/build-minimap.mjs` + live marker riding the loop tick). Nothing overlaps the avatar.
- **Palette**: matches the flat pastel cel-shaded world; UI stays white/neutral so it reads on any scene.
- The debug HUD (top-left frame counter) is dev-only: shown when `import.meta.env.DEV` or `?debug` is in the URL, hidden in production builds.

## Repo quirks

- History was rebased onto the original `8799d44` "first commit" (which held the project as an embedded-repo gitlink, since removed). Completed 2026-06-11; `main` is linear.
- `dist/` is a committed-era build artifact dir, ignored by git; don't trust it as current.
- `.claude/skills/` holds the local skill pack (threejs-*, game-developer, typescript-pro, game-engine, …); `.claude/` is gitignored.
- `package.json` name is `b4weleave` (repo name), not `tp-campus-explorer`.
