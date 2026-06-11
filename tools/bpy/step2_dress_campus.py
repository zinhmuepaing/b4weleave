"""Campus dressing pass: paths, service roads, sports pitches, and tree
positions, from tools/data/tp_landcover.json.

OSM has no green-space polygons or mapped trees inside the TP area (confirmed
2026-06-11), so trees are scattered procedurally on ground left clear of
buildings, paths, and pitches — boundaries to be confirmed by the human per
the build spec.

Adds flat decal meshes to the existing Visual collection (merged per category
to keep draw calls low; the two-collection export contract is unchanged) and
writes tree instance positions for the web app's InstancedMesh renderer to
public/assets/campus_trees.json (three.js coords: x east, z south).

Idempotent: previously generated dressing objects are removed by name first.
Run AFTER step1_build_full_campus.py (same projection origin is recomputed
from tp_buildings.json).
"""

import json
import math

import bpy
from mathutils.geometry import tessellate_polygon

BUILDINGS_JSON = r"D:\b4weleave\tools\data\tp_buildings.json"
LANDCOVER_JSON = r"D:\b4weleave\tools\data\tp_landcover.json"
TREES_OUT = r"D:\b4weleave\public\assets\campus_trees.json"
PROPS_OUT = r"D:\b4weleave\public\assets\campus_props.json"

# Cast-shadow sweep: matches the web app's fixed cel sun
# (SUN_DIRECTION three.js (0.5, 0.8, 0.35) -> Blender ground dir (-0.5, +0.35)).
SHADOW_DIR = (-0.819, 0.573)  # normalized
SHADOW_Z = 0.18  # above path decals so shadows fall across them
METERS_PER_LEVEL_SHADOW = 0.45  # shadow length per meter of building height

# z-offsets large enough to dodge z-fighting across a ~1km scene.
PITCH_Z = 0.10
HIGHWAY_STYLES = {
    # type: (width m, z, material name, rgba) — real TP (docs/TP_AESTHETIC.md):
    # light granite footpaths, mid-grey asphalt roads.
    "footway": (2.5, 0.15, "Paving", (0.72, 0.72, 0.70, 1.0)),
    "steps": (2.0, 0.15, "PavingSteps", (0.62, 0.62, 0.60, 1.0)),
    "service": (5.0, 0.12, "Asphalt", (0.40, 0.41, 0.43, 1.0)),
    "unclassified": (6.0, 0.12, "Asphalt", (0.40, 0.41, 0.43, 1.0)),
}
TREE_TARGET = 550
TREE_CLEARANCE_PATH = 4.0  # meters from any path centerline
TREE_SEED = 20260611

# --- projection (identical to step1_build_full_campus.py) ---------------------
with open(BUILDINGS_JSON, encoding="utf-8") as f:
    buildings_data = json.load(f)


def rings_of(element):
    if element["type"] == "way" and element.get("geometry"):
        yield element["geometry"]
    elif element["type"] == "relation":
        for member in element.get("members", []):
            if member.get("role") == "outer" and member.get("geometry"):
                yield member["geometry"]


def parse_height(tags):
    raw = (tags.get("height") or "").replace("m", "").strip()
    try:
        height = float(raw)
    except ValueError:
        height = 0.0
    if height < 3.0:
        try:
            levels = int(tags.get("building:levels", 3))
        except ValueError:
            levels = 3
        height = max(levels, 1) * 3.5
    return height


building_rings_raw = []
building_heights = []
for element in buildings_data["elements"]:
    for ring in rings_of(element):
        pts = list(ring)
        if pts[0] == pts[-1]:
            pts = pts[:-1]
        if len(pts) >= 3:
            building_rings_raw.append(pts)
            building_heights.append(parse_height(element.get("tags", {})))

all_lats = [p["lat"] for ring in building_rings_raw for p in ring]
all_lons = [p["lon"] for ring in building_rings_raw for p in ring]
lat0 = (min(all_lats) + max(all_lats)) / 2
lon0 = (min(all_lons) + max(all_lons)) / 2
cos_lat = math.cos(math.radians(lat0))


def project(p):
    return ((p["lon"] - lon0) * 111320.0 * cos_lat, (p["lat"] - lat0) * 110540.0)


building_rings = [[project(p) for p in ring] for ring in building_rings_raw]

with open(LANDCOVER_JSON, encoding="utf-8") as f:
    landcover = json.load(f)

pitches = []
highways = {}  # type -> list of polylines
for element in landcover["elements"]:
    tags = element.get("tags", {})
    if element["type"] == "way" and element.get("geometry"):
        if tags.get("leisure") == "pitch":
            ring = [project(p) for p in element["geometry"]]
            if ring[0] == ring[-1]:
                ring = ring[:-1]
            if len(ring) >= 3:
                pitches.append(ring)
        elif tags.get("highway") in HIGHWAY_STYLES:
            highways.setdefault(tags["highway"], []).append(
                [project(p) for p in element["geometry"]]
            )

# --- helpers -------------------------------------------------------------------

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


def strip_geometry(polyline, width, z):
    """Constant-width ribbon along a polyline with clamped miter joints."""
    if len(polyline) < 2:
        return [], []
    half = width / 2
    directions = []
    for i in range(len(polyline) - 1):
        dx = polyline[i + 1][0] - polyline[i][0]
        dy = polyline[i + 1][1] - polyline[i][1]
        length = math.hypot(dx, dy) or 1.0
        directions.append((dx / length, dy / length))
    verts = []
    for i, (x, y) in enumerate(polyline):
        d_in = directions[max(i - 1, 0)]
        d_out = directions[min(i, len(directions) - 1)]
        mx, my = d_in[0] + d_out[0], d_in[1] + d_out[1]
        m_len = math.hypot(mx, my)
        if m_len < 1e-6:  # 180-degree turn; fall back to incoming normal
            nx, ny = -d_in[1], d_in[0]
            scale = 1.0
        else:
            nx, ny = -my / m_len, mx / m_len
            dot = nx * -d_in[1] + ny * d_in[0]
            scale = min(1.0 / max(abs(dot), 1e-6), 2.0)  # clamp miter spikes
        verts.append((x - nx * half * scale, y - ny * half * scale, z))
        verts.append((x + nx * half * scale, y + ny * half * scale, z))
    faces = [
        [2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2] for i in range(len(polyline) - 1)
    ]
    return verts, faces


def merged_object(name, pieces, material):
    """pieces: list of (verts, faces); merged into one mesh/object."""
    all_verts, all_faces = [], []
    for verts, faces in pieces:
        base = len(all_verts)
        all_verts.extend(verts)
        all_faces.extend([[base + i for i in face] for face in faces])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(all_verts, [], all_faces)
    mesh.validate()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    return obj


def point_in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def dist_to_segment_sq(px, py, ax, ay, bx, by):
    abx, aby = bx - ax, by - ay
    ab2 = abx * abx + aby * aby
    t = 0.0 if ab2 == 0 else max(0.0, min(1.0, ((px - ax) * abx + (py - ay) * aby) / ab2))
    dx, dy = px - (ax + abx * t), py - (ay + aby * t)
    return dx * dx + dy * dy


# --- build dressing meshes ------------------------------------------------------
visual = bpy.data.collections["Visual"]

DRESSING_PREFIXES = ("Paths_", "Pitches", "Shadows", "GrassPatches")
for obj in list(visual.objects):
    if obj.name.startswith(DRESSING_PREFIXES):
        bpy.data.objects.remove(obj, do_unlink=True)

pitch_pieces = []
for ring in pitches:
    verts = [(x, y, PITCH_Z) for x, y in ring]
    faces = [list(tri) for tri in tessellate_polygon([verts])]
    pitch_pieces.append((verts, faces))
if pitch_pieces:
    visual.objects.link(
        merged_object("Pitches", pitch_pieces, flat_material("PitchGreen", (0.45, 0.68, 0.52, 1.0)))
    )

for highway_type, polylines in highways.items():
    width, z, mat_name, rgba = HIGHWAY_STYLES[highway_type]
    pieces = [strip_geometry(line, width, z) for line in polylines]
    visual.objects.link(
        merged_object(f"Paths_{highway_type}", pieces, flat_material(mat_name, rgba))
    )

# --- building cast shadows ------------------------------------------------------
# Exact swept silhouette of each (prism) footprint along the sun's ground
# direction: silhouette-edge quads + the translated cap. The web app loader
# gives the "Shadows" mesh a translucent black depth-writing material, so
# overlaps inside the merged mesh never double-darken. No material here.


def shadow_geometry(ring, height):
    length = min(max(height * METERS_PER_LEVEL_SHADOW, 3.0), 16.0)
    sx, sy = SHADOW_DIR[0] * length, SHADOW_DIR[1] * length
    n = len(ring)
    verts = [(x, y, SHADOW_Z) for x, y in ring]
    verts += [(x + sx, y + sy, SHADOW_Z) for x, y in ring]
    faces = []
    for i in range(n):  # CCW ring: outward normal of edge (dx,dy) is (dy,-dx)
        j = (i + 1) % n
        dx, dy = ring[j][0] - ring[i][0], ring[j][1] - ring[i][1]
        if dy * SHADOW_DIR[0] - dx * SHADOW_DIR[1] > 0:
            faces.append([i, j, n + j, n + i])
    cap = [(x + sx, y + sy, SHADOW_Z) for x, y in ring]
    for tri in tessellate_polygon([cap]):
        faces.append([n + i for i in tri])
    base = [(x, y, SHADOW_Z) for x, y in ring]
    for tri in tessellate_polygon([base]):
        faces.append(list(tri))
    return verts, faces


shadow_pieces = []
for ring, height in zip(building_rings, building_heights):
    # Ensure CCW winding (matches step1's check) for correct silhouette tests.
    shoelace = sum(
        ring[i][0] * ring[(i + 1) % len(ring)][1]
        - ring[(i + 1) % len(ring)][0] * ring[i][1]
        for i in range(len(ring))
    )
    ccw = ring if shoelace >= 0 else list(reversed(ring))
    shadow_pieces.append(shadow_geometry(ccw, height))
shadows = merged_object("Shadows", shadow_pieces, flat_material("ShadowFlat", (0, 0, 0, 1)))
visual.objects.link(shadows)

# --- grass tone patches (break up the uniform lawn) ------------------------------
patch_seed = 777


def patch_rand():
    global patch_seed
    patch_seed = (patch_seed * 48271) % 2147483647
    return patch_seed / 2147483647


b_xs = [x for ring in building_rings for x, _ in ring]
b_ys = [y for ring in building_rings for _, y in ring]
patch_pieces = []
for _ in range(34):
    cx = min(b_xs) + patch_rand() * (max(b_xs) - min(b_xs))
    cy = min(b_ys) + patch_rand() * (max(b_ys) - min(b_ys))
    if any(point_in_ring(cx, cy, ring) for ring in building_rings):
        continue
    radius = 9 + patch_rand() * 18
    blob = []
    for k in range(9):
        angle = (k / 9) * 2 * math.pi
        r = radius * (0.65 + patch_rand() * 0.7)
        blob.append((cx + r * math.cos(angle), cy + r * math.sin(angle), 0.04))
    patch_pieces.append((blob, [list(tri) for tri in tessellate_polygon([blob])]))
if patch_pieces:
    visual.objects.link(
        merged_object(
            "GrassPatches", patch_pieces, flat_material("GrassDark", (0.36, 0.57, 0.25, 1.0))
        )
    )

# --- tree scatter (no OSM green data; procedural, pending human confirmation) ---
segments = [
    (line[i][0], line[i][1], line[i + 1][0], line[i + 1][1])
    for lines in highways.values()
    for line in lines
    for i in range(len(line) - 1)
]
xs = [x for ring in building_rings for x, _ in ring]
ys = [y for ring in building_rings for _, y in ring]
min_x, max_x, min_y, max_y = min(xs), max(xs), min(ys), max(ys)

seed = TREE_SEED
def rand():
    global seed
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647

clearance_sq = TREE_CLEARANCE_PATH * TREE_CLEARANCE_PATH
trees = []
attempts = 0
while len(trees) < TREE_TARGET and attempts < TREE_TARGET * 40:
    attempts += 1
    x = min_x + rand() * (max_x - min_x)
    y = min_y + rand() * (max_y - min_y)
    if any(point_in_ring(x, y, ring) for ring in building_rings):
        continue
    if any(point_in_ring(x, y, ring) for ring in pitches):
        continue
    if any(dist_to_segment_sq(x, y, *seg) < clearance_sq for seg in segments):
        continue
    # three.js coords: x east stays x, y north becomes -z.
    trees.append({"x": round(x, 2), "z": round(-y, 2), "s": round(0.7 + rand() * 0.9, 2)})

with open(TREES_OUT, "w", encoding="utf-8") as f:
    json.dump({"trees": trees}, f)

# --- props along the path network (lamps, benches, cones) -----------------------
# Written for the app's InstancedMesh renderer in three.js coords
# (x east, z = -y_blender south; ry = yaw so the prop's +z faces the path).


def blocked(x, y):
    return any(point_in_ring(x, y, ring) for ring in building_rings) or any(
        point_in_ring(x, y, ring) for ring in pitches
    )


def along(polylines, interval, offset, start=0.5):
    """Yield (x, y, nx, ny, side) at `interval` spacing, `offset` to the side."""
    side = 1.0
    for line in polylines:
        travelled = interval * start
        for i in range(len(line) - 1):
            ax, ay = line[i]
            bx, by = line[i + 1]
            seg = math.hypot(bx - ax, by - ay)
            if seg < 1e-6:
                continue
            dx, dy = (bx - ax) / seg, (by - ay) / seg
            nx, ny = -dy, dx
            position = travelled
            while position < seg:
                px = ax + dx * position + nx * offset * side
                py = ay + dy * position + ny * offset * side
                if not blocked(px, py):
                    yield px, py, nx * side, ny * side
                side = -side
                position += interval
            travelled = position - seg


lamps = []
for px, py, nx, ny in along(highways.get("footway", []), 26.0, 1.8):
    lamps.append({"x": round(px, 2), "z": round(-py, 2)})
for px, py, nx, ny in along(highways.get("service", []), 45.0, 3.2):
    lamps.append({"x": round(px, 2), "z": round(-py, 2)})

benches = []
for px, py, nx, ny in along(highways.get("footway", []), 75.0, 2.4, start=0.33):
    benches.append(
        {"x": round(px, 2), "z": round(-py, 2), "ry": round(math.atan2(-nx, ny), 3)}
    )

cones = []
service_lines = highways.get("service", [])
for _ in range(24):
    if not service_lines:
        break
    line = service_lines[int(rand() * len(service_lines)) % len(service_lines)]
    i = int(rand() * (len(line) - 1)) if len(line) > 1 else 0
    t = rand()
    cx = line[i][0] + (line[i + 1][0] - line[i][0]) * t + (rand() - 0.5) * 2.5
    cy = line[i][1] + (line[i + 1][1] - line[i][1]) * t + (rand() - 0.5) * 2.5
    if not blocked(cx, cy):
        cones.append({"x": round(cx, 2), "z": round(-cy, 2)})

with open(PROPS_OUT, "w", encoding="utf-8") as f:
    json.dump({"lamps": lamps, "benches": benches, "cones": cones}, f)

# --- report ---------------------------------------------------------------------
print(f"pitches: {len(pitches)}")
for highway_type, polylines in highways.items():
    print(f"{highway_type}: {len(polylines)} ways")
print(f"trees placed: {len(trees)} (attempts {attempts}) -> {TREES_OUT}")
print(f"props: {len(lamps)} lamps, {len(benches)} benches, {len(cones)} cones -> {PROPS_OUT}")
print(f"shadow pieces: {len(shadow_pieces)}")
print(f"Visual objects now: {len(visual.objects)}")
