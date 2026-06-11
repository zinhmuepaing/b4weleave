"""Phase 1 Steps 1-2 for the ONE test building (Temasek Convention Centre).

Reads the Overpass JSON fetched by tools/fetch-osm.mjs, projects the footprint
to meters, extrudes it to its tagged height, and files the result into the
spec's two collections: Visual (what the player sees) and Collision (minimal
walkable geometry: ground plane + building walls).

Origin note: the test building is centered at the world origin so the web
app's spawn point lands next to it. The full-campus pass will switch to a
campus-centroid origin (documented in docs/ASSET_SPEC.md).
"""

import json
import math

import bpy

JSON_PATH = r"D:\TP 3D Campus Explorer\tp-campus-explorer\tools\data\tp_buildings.json"
BUILDING_WAY_ID = 502802243  # Temasek Convention Centre, levels=4
METERS_PER_LEVEL = 3.5
GROUND_SIZE = 120.0

# --- load footprint -----------------------------------------------------------
with open(JSON_PATH, encoding="utf-8") as f:
    data = json.load(f)

way = next(e for e in data["elements"] if e["type"] == "way" and e["id"] == BUILDING_WAY_ID)
ring = way["geometry"]
if ring[0] == ring[-1]:
    ring = ring[:-1]  # drop closing duplicate

lat0 = sum(p["lat"] for p in ring) / len(ring)
lon0 = sum(p["lon"] for p in ring) / len(ring)
cos_lat = math.cos(math.radians(lat0))
# x = east, y = north (Blender Z-up; glTF exporter converts to Y-up)
footprint = [
    ((p["lon"] - lon0) * 111320.0 * cos_lat, (p["lat"] - lat0) * 110540.0)
    for p in ring
]

levels = int(way["tags"].get("building:levels", "3"))
height = levels * METERS_PER_LEVEL

# Ensure counter-clockwise winding so side faces point outward.
shoelace = sum(
    footprint[i][0] * footprint[(i + 1) % len(footprint)][1]
    - footprint[(i + 1) % len(footprint)][0] * footprint[i][1]
    for i in range(len(footprint))
)
if shoelace < 0:
    footprint.reverse()

# --- helpers ------------------------------------------------------------------

def ensure_collection(name: str) -> bpy.types.Collection:
    collection = bpy.data.collections.get(name)
    if collection is None:
        collection = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(collection)
    # idempotency: clear previous contents
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    return collection


def flat_material(name: str, rgba):
    material = bpy.data.materials.get(name)
    if material is None:
        material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = 1.0
    return material


def make_prism(name: str, ring_xy, top_z: float):
    """Sides + top cap only (no bottom face; it is never visible)."""
    n = len(ring_xy)
    verts = [(x, y, 0.0) for x, y in ring_xy] + [(x, y, top_z) for x, y in ring_xy]
    faces = [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
    faces.append(list(range(n, 2 * n)))  # top n-gon
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    mesh.update()
    return bpy.data.objects.new(name, mesh)


def make_ground(name: str, size: float):
    half = size / 2
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(
        [(-half, -half, 0), (half, -half, 0), (half, half, 0), (-half, half, 0)],
        [],
        [[0, 1, 2, 3]],
    )
    mesh.update()
    return bpy.data.objects.new(name, mesh)


# --- build --------------------------------------------------------------------
visual = ensure_collection("Visual")
collision = ensure_collection("Collision")

building = make_prism("Building_ConventionCentre", footprint, height)
building.data.materials.append(flat_material("BuildingWall", (0.71, 0.36, 0.30, 1.0)))
visual.objects.link(building)

ground = make_ground("Ground", GROUND_SIZE)
ground.data.materials.append(flat_material("Grass", (0.55, 0.65, 0.45, 1.0)))
visual.objects.link(ground)

collision_building = make_prism("Building_ConventionCentre_col", footprint, height)
collision.objects.link(collision_building)
collision_ground = make_ground("Ground_col", GROUND_SIZE)
collision.objects.link(collision_ground)

# --- report -------------------------------------------------------------------
print(f"building: {way['tags'].get('name')}  levels={levels}  height={height}m")
print(f"footprint nodes: {len(footprint)}")
print(f"visual tris (est): sides {len(footprint) * 2} + top n-gon")
print(f"collections: Visual={len(visual.objects)} objects, Collision={len(collision.objects)} objects")
print(f"centroid lat/lon: {lat0:.6f}, {lon0:.6f}")
