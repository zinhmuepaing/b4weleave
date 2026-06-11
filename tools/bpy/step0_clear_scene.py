import addon_utils
import bpy

# Spec Phase 1 Step 0: remove the default Cube so it cannot contaminate the
# export. Camera and Light stay for later baking use.
cube = bpy.data.objects.get("Cube")
if cube is not None:
    bpy.data.objects.remove(cube, do_unlink=True)
    print("deleted default Cube")
else:
    print("no default Cube present")

# Report installed addons relevant to the pipeline (blosm import).
relevant = [
    mod.__name__
    for mod in addon_utils.modules()
    if any(k in mod.__name__.lower() for k in ("blosm", "osm"))
]
enabled = [name for name in relevant if addon_utils.check(name)[1]]
print(f"blender {bpy.app.version_string}")
print(f"osm-related addons installed: {relevant}")
print(f"osm-related addons enabled: {enabled}")
print(f"objects now in scene: {[o.name for o in bpy.data.objects]}")
