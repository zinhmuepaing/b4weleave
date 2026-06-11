"""Frame the Visual collection in the user's 3D viewport for screenshots."""

import bpy

for obj in bpy.data.objects:
    obj.select_set(False)
visual = bpy.data.collections.get("Visual")
for obj in (visual.objects if visual else bpy.data.objects):
    obj.select_set(True)

for window in bpy.context.window_manager.windows:
    for area in window.screen.areas:
        if area.type == "VIEW_3D":
            region = next(r for r in area.regions if r.type == "WINDOW")
            with bpy.context.temp_override(window=window, area=area, region=region):
                bpy.ops.view3d.view_selected()
                # Shaded view so materials are visible.
                area.spaces.active.shading.type = "MATERIAL"
            print("viewport framed")
            break
