# TP 3D Campus Explorer

A browser-based, low-payload Three.js walking explorer of the Temasek Polytechnic campus.
You walk an avatar around campus. That is the whole experience.

Built per `../TP_Campus_Explorer_BUILD_SPEC.md`, modeled on the engineering approach of the
WebGL game *Messenger* (Abeto, 2025), minus the mail-delivery mechanic.

## Run it

```sh
npm install
npm run dev      # dev server
npm run build    # type-check + production build
```

The HUD in the top-left shows the current frame number and whether the render loop is
`rendering` or `idle`. If you stop interacting, the counter freezes — that is the
on-demand render loop working as intended (see below).

## Why this runs light (and why it differs from the original mental model)

A reasonable guess is that games like *Messenger* run well on weak hardware because
"animation only appears when you move, instead of showing everything all the time."
**That is not the mechanism**, and this project is deliberately not built around it.
The real reasons, in priority order:

1. **Tiny asset payload** — geometry compressed with Draco, textures transcoded to
   KTX2/Basis Universal. *Messenger*'s initial load is ~5.7 MB.
2. **Spatial acceleration (BVH)** — `three-mesh-bvh` turns collision/raycast cost from
   O(n) into ~O(log n).
3. **Baked lighting** — no real-time lights; lighting is painted into the textures and
   rendered with unlit materials.
4. **Instanced rendering** — thousands of identical props (trees, lamps) drawn in a
   single GPU call.
5. **Frustum culling + LOD** — the GPU skips geometry behind the camera and swaps
   distant buildings for low-poly proxies. This is the closest thing to the intuition
   above, and it is automatic in Three.js — not a hand-rolled "render only on movement"
   trick.

What this project implements for the genuine "feels light" effect is **on-demand
rendering**: `renderer.render()` is only called when something actually changed — the
camera moved, the avatar moved, or a shader uniform like `uTime` is animating. A dirty
flag (`src/core/loop.ts`) gates every frame; when the page is idle no
`requestAnimationFrame` is even scheduled, which genuinely lowers CPU/battery use on
laptops.

## Current status

| Phase | What | Status |
|---|---|---|
| 0 | Scaffold: renderer, on-demand loop, placeholder campus, debug camera | ✅ done |
| 2 | Loaders, BVH physics, kinematic capsule controller, third-person camera | ✅ done |
| 1 | Real TP assets via Blender MCP + OSM (one building proven end-to-end) | ✅ pipeline proven — full campus pending |
| 3 | Cel shading + inverted-hull outlines | ✅ done |
| 4 | Instancing, LOD, draw-call audit | ✅ done |
| 5 | Multiplayer | ❌ cut by decision |

Phases execute in the spec's de-risked order (0 → 2 → 1 → 3 → 4) so nobody models 40
buildings before the loader is proven.

## Asset scope honesty

Campus geometry comes from OpenStreetMap footprints and rough heights via the blosm
Blender addon. OSM cannot provide architectural detail, so expect clean, colored,
low-poly massing in correct positions — cel-shaded explorer style, not hand-painted art.
Until real assets exist in `public/assets/`, the app renders labeled placeholder
primitives from `src/assets/placeholders.ts`.
