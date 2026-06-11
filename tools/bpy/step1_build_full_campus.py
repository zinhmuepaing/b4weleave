"""Phase 1 full-campus pass: every TP building footprint from Overpass.

Reads tools/data/tp_buildings.json (68 ways + 1 multipolygon relation),
projects all footprints to meters around the campus bbox center (the world
origin for this and every future export — see docs/ASSET_SPEC.md), extrudes
each to its tagged/estimated height, and files everything into the Visual and
Collision collections. Also places a `Spawn` empty on clear ground so the web
app no longer hardcodes the drop-in point.

Idempotent: collections are cleared and rebuilt on every run.
"""

import json
import math

import bpy
from mathutils.geometry import tessellate_polygon

JSON_PATH = r"D:\b4weleave\tools\data\tp_buildings.json"
METERS_PER_LEVEL = 3.5
DEFAULT_LEVELS = 3
GROUND_MARGIN = 50.0

# Stable short names for OSM-named buildings (keeps the test building's name).
SHORT_NAMES = {
    502802243: "ConventionCentre",
    125724449: "ThePlaza",
    882664684: "GardenFiesta",
}

# Messenger-style pastel palette (see CLAUDE.md §UI Target / reference shots):
# pale warm whites and soft tints so the cel bands read as clean flat planes.
PALETTE = [
    (0.85, 0.83, 0.78, 1.0),  # warm off-white
    (0.72, 0.78, 0.80, 1.0),  # pale grey-blue
    (0.86, 0.78, 0.62, 1.0),  # pale sand
    (0.62, 0.80, 0.75, 1.0),  # soft teal
    (0.74, 0.82, 0.66, 1.0),  # pale sage
    (0.78, 0.76, 0.72, 1.0),  # light warm grey
]
LANDMARK_COLOR = (0.88, 0.52, 0.38, 1.0)  # warm coral accent
GRASS_COLOR = (0.55, 0.68, 0.42, 1.0)

# --- load + project -----------------------------------------------------------
with open(JSON_PATH, encoding="utf-8") as f:
    data = json.load(f)


def rings_of(element):
    """Yield (tags, ring) outer rings for a way or multipolygon relation."""
    if element["type"] == "way" and element.get("geometry"):
        yield element.get("tags", {}), element["geometry"]
    elif element["type"] == "relation":
        for member in element.get("members", []):
            if member.get("role") == "outer" and member.get("geometry"):
                yield element.get("tags", {}), member["geometry"]


footprints = []  # (id, tags, ring)
for element in data["elements"]:
    for tags, ring in rings_of(element):
        pts = list(ring)
        if pts[0] == pts[-1]:
            pts = pts[:-1]
        if len(pts) >= 3:
            footprints.append((element["id"], tags, pts))

all_lats = [p["lat"] for _, _, ring in footprints for p in ring]
all_lons = [p["lon"] for _, _, ring in footprints for p in ring]
lat0 = (min(all_lats) + max(all_lats)) / 2
lon0 = (min(all_lons) + max(all_lons)) / 2
cos_lat = math.cos(math.radians(lat0))


def project(p):
    # x = east, y = north (Blender Z-up; the glTF exporter converts to Y-up).
    return ((p["lon"] - lon0) * 111320.0 * cos_lat, (p["lat"] - lat0) * 110540.0)


def parse_height(tags):
    raw = (tags.get("height") or "").replace("m", "").strip()
    try:
        height = float(raw)
    except ValueError:
        height = 0.0
    if height < 3.0:  # OSM reality: many height=0 / missing tags
        try:
            levels = int(tags.get("building:levels", DEFAULT_LEVELS))
        except ValueError:
            levels = DEFAULT_LEVELS
        height = max(levels, 1) * METERS_PER_LEVEL
    return height


def sanitize(name):
    return "".join(w.capitalize() for w in "".join(
        c if c.isalnum() or c.isspace() else " " for c in name
    ).split())


# --- mesh helpers (same approach as the proven test-building script) ----------

def ensure_collection(name):
    collection = bpy.data.collections.get(name)
    if collection is None:
        collection = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(collection)
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    return collection


def flat_material(name, rgba):
    material = bpy.data.materials.get(name)
    if material is None:
        material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = 1.0
    return material


def make_prism(name, ring_xy, top_z):
    """Side quads + tessellated top cap (concave-safe); no bottom face."""
    n = len(ring_xy)
    verts = [(x, y, 0.0) for x, y in ring_xy] + [(x, y, top_z) for x, y in ring_xy]
    faces = [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
    top_ring = [(x, y, top_z) for x, y in ring_xy]
    for tri in tessellate_polygon([top_ring]):
        faces.append([n + i for i in tri])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    mesh.update()
    return bpy.data.objects.new(name, mesh)


def point_in_ring(x, y, ring_xy):
    inside = False
    j = len(ring_xy) - 1
    for i in range(len(ring_xy)):
        xi, yi = ring_xy[i]
        xj, yj = ring_xy[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


# --- build --------------------------------------------------------------------
visual = ensure_collection("Visual")
collision = ensure_collection("Collision")

projected = []  # (name, label, ring_xy, height, is_landmark)
seen_names = set()
for osm_id, tags, ring in footprints:
    label = tags.get("name")
    short = SHORT_NAMES.get(osm_id) or (sanitize(label) if label else str(osm_id))
    name = f"Building_{short}"
    while name in seen_names:  # relations can yield several outer rings
        name += "B"
    seen_names.add(name)
    ring_xy = [project(p) for p in ring]
    shoelace = sum(
        ring_xy[i][0] * ring_xy[(i + 1) % len(ring_xy)][1]
        - ring_xy[(i + 1) % len(ring_xy)][0] * ring_xy[i][1]
        for i in range(len(ring_xy))
    )
    if shoelace < 0:
        ring_xy.reverse()
    projected.append((name, label, ring_xy, parse_height(tags), label is not None))

for index, (name, label, ring_xy, height, is_landmark) in enumerate(projected):
    building = make_prism(name, ring_xy, height)
    if label:
        building["label"] = label  # custom prop → glTF extras → three.js userData
    color = LANDMARK_COLOR if is_landmark else PALETTE[index % len(PALETTE)]
    material_name = "BuildingLandmark" if is_landmark else f"Building{index % len(PALETTE)}"
    building.data.materials.append(flat_material(material_name, color))
    visual.objects.link(building)

    col = make_prism(f"{name}_col", ring_xy, height)
    collision.objects.link(col)

# Ground sized to the campus extent.
xs = [x for _, _, ring, _, _ in projected for x, _ in ring]
ys = [y for _, _, ring, _, _ in projected for _, y in ring]
gx0, gx1 = min(xs) - GROUND_MARGIN, max(xs) + GROUND_MARGIN
gy0, gy1 = min(ys) - GROUND_MARGIN, max(ys) + GROUND_MARGIN
for ground_name, target in (("Ground", visual), ("Ground_col", collision)):
    mesh = bpy.data.meshes.new(ground_name)
    mesh.from_pydata(
        [(gx0, gy0, 0), (gx1, gy0, 0), (gx1, gy1, 0), (gx0, gy1, 0)], [], [[0, 1, 2, 3]]
    )
    mesh.update()
    ground = bpy.data.objects.new(ground_name, mesh)
    if ground_name == "Ground":
        ground.data.materials.append(flat_material("Grass", GRASS_COLOR))
    target.objects.link(ground)

# Spawn empty: south of the Convention Centre, pushed until clear of every
# footprint (with a small margin probed in four directions).
cc_ring = next(r for n, _, r, _, _ in projected if n == "Building_ConventionCentre")
cc_x = sum(x for x, _ in cc_ring) / len(cc_ring)
cc_y = sum(y for _, y in cc_ring) / len(cc_ring)
spawn = None
for distance in range(30, 200, 10):
    for angle in range(0, 360, 45):
        x = cc_x + distance * math.sin(math.radians(angle))
        y = cc_y - distance * math.cos(math.radians(angle))
        probes = [(x, y), (x + 3, y), (x - 3, y), (x, y + 3), (x, y - 3)]
        if not any(
            point_in_ring(px, py, ring) for px, py in probes for _, _, ring, _, _ in projected
        ):
            spawn = (x, y)
            break
    if spawn:
        break
spawn_empty = bpy.data.objects.new("Spawn", None)
spawn_empty.location = (spawn[0], spawn[1], 0.5)
visual.objects.link(spawn_empty)

# --- report -------------------------------------------------------------------
tri_estimate = sum(len(r) * 2 + max(len(r) - 2, 1) for _, _, r, _, _ in projected)
print(f"buildings built: {len(projected)} (named: {sum(1 for _, l, *_ in projected if l)})")
print(f"campus extent: {gx1 - gx0:.0f}m x {gy1 - gy0:.0f}m, origin = bbox center")
print(f"origin lat/lon: {lat0:.6f}, {lon0:.6f}")
print(f"visual tri estimate (per collection): ~{tri_estimate * 2}")
print(f"spawn: ({spawn[0]:.1f}, {spawn[1]:.1f})")
print(f"collections: Visual={len(visual.objects)} Collision={len(collision.objects)}")
