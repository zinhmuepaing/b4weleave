"""Phase 1 Step 4: export Visual and Collision collections as separate .glb
files (uncompressed; Draco is applied afterward by gltf-transform)."""

import os

import bpy

OUT_DIR = r"C:\Users\Pi\AppData\Local\Temp\tp-export"
os.makedirs(OUT_DIR, exist_ok=True)


def export_collection(collection_name: str, filename: str) -> str:
    for obj in bpy.data.objects:
        obj.select_set(False)
    collection = bpy.data.collections[collection_name]
    for obj in collection.objects:
        obj.select_set(True)
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_extras=True,  # custom props (building labels) -> three.js userData
    )
    return f"{filename}: {os.path.getsize(path)} bytes"


print(export_collection("Visual", "campus_visual_raw.glb"))
print(export_collection("Collision", "campus_collision_raw.glb"))
