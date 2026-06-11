# Architecture

```
public/
  assets/          # .glb / .ktx2 campus files land here (Phase 1 output)
  draco/           # DRACOLoader WASM decoders (copied in Phase 2)
  basis/           # KTX2Loader WASM transcoder (copied in Phase 2)
src/
  main.ts          # entry: wires renderer, camera, scene, controls, loop
  core/
    renderer.ts    # WebGLRenderer factory (SRGB color space, capped pixel ratio)
    camera.ts      # PerspectiveCamera factory
    loop.ts        # RenderLoop: on-demand dirty-flag render scheduler
  assets/
    placeholders.ts  # labeled primitive stand-ins until real assets exist
    loadCampus.ts    # (Phase 2) GLTF+Draco+KTX2 loader with placeholder fallback
  physics/         # (Phase 2) three-mesh-bvh setup + kinematic capsule controller
  controls/        # (Phase 2) keyboard + mobile joystick input
  shaders/         # (Phase 3) cel shade + outline GLSL
  optimization/    # (Phase 4) instancing + LOD helpers
docs/
  ASSET_SPEC.md    # (Phase 1) asset pipeline contract
```

## The render loop contract

`RenderLoop` (src/core/loop.ts) never renders unprompted. Two signals exist:

- `invalidate()` — one-shot redraw (camera change, resize, scene mutation).
- `startAnimating(source)` / `stopAnimating(source)` — continuous rendering while any
  named source is active (avatar movement, `uTime` shader uniforms). Tick callbacks
  registered via `onTick(cb)` receive the frame delta only while animating.

Anything that changes what's on screen MUST call one of these. Shaders that animate a
uniform must `startAnimating` while visible (spec Phase 3 requirement).

## Asset contract (Phase 1/2)

`loadCampus.ts` will look for `campus_visual.glb` and `campus_collision.glb` (plus
`.ktx2` textures) in `/public/assets/`. Present → real campus loads. Absent →
`placeholders.ts` scene. No code change needed when assets appear — file paths only.
