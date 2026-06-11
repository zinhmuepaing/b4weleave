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
LANDCOVER_PATH = r"D:\b4weleave\tools\data\tp_landcover.json"
METERS_PER_LEVEL = 3.5
DEFAULT_LEVELS = 3
GROUND_MARGIN = 50.0

# Facade detail pass (all procedural; windows/doors/roofs are separate merged
# meshes so each is one draw call and never enters the highlight list).
CANOPY_MAX_HEIGHT = 4.0  # buildings this low become walk-under roof canopies
WINDOW_COLOR = (0.23, 0.32, 0.38, 1.0)  # dark teal glass
DOOR_COLOR = (0.25, 0.22, 0.20, 1.0)
ROOF_COLOR = (0.84, 0.82, 0.78, 1.0)
ROOF_UNIT_COLOR = (0.62, 0.65, 0.68, 1.0)
COLUMN_COLOR = (0.80, 0.78, 0.74, 1.0)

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


def make_prism(name, ring_xy, top_z, bottom_z=0.0, bottom_cap=False):
    """Side quads + tessellated top cap (concave-safe); optional soffit."""
    n = len(ring_xy)
    verts = [(x, y, bottom_z) for x, y in ring_xy] + [(x, y, top_z) for x, y in ring_xy]
    faces = [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
    top_ring = [(x, y, top_z) for x, y in ring_xy]
    for tri in tessellate_polygon([top_ring]):
        faces.append([n + i for i in tri])
    if bottom_cap:  # visible from below (canopy soffit); reversed winding
        for tri in tessellate_polygon([[(x, y, bottom_z) for x, y in ring_xy]]):
            faces.append([tri[2], tri[1], tri[0]])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    mesh.update()
    return bpy.data.objects.new(name, mesh)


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


_seed = 91537
def rand():
    global _seed
    _seed = (_seed * 48271) % 2147483647
    return _seed / 2147483647


def box_pieces(cx, cy, z0, sx, sy, sz, angle=0.0):
    """Axis box (rotated by angle) as a (verts, faces) piece, no bottom face."""
    c, s = math.cos(angle), math.sin(angle)
    corners = []
    for dx, dy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        ox, oy = dx * sx / 2, dy * sy / 2
        corners.append((cx + ox * c - oy * s, cy + ox * s + oy * c))
    verts = [(x, y, z0) for x, y in corners] + [(x, y, z0 + sz) for x, y in corners]
    faces = [[i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i] for i in range(4)]
    faces.append([4, 5, 6, 7])
    return verts, faces


# --- path segments (door placement targets) ------------------------------------
path_segments = []
try:
    with open(LANDCOVER_PATH, encoding="utf-8") as f:
        landcover = json.load(f)
    for element in landcover["elements"]:
        tags = element.get("tags", {})
        if element["type"] == "way" and element.get("geometry") and tags.get("highway"):
            line = [project(p) for p in element["geometry"]]
            for i in range(len(line) - 1):
                path_segments.append((line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]))
except FileNotFoundError:
    pass  # doors then face each footprint's longest wall instead

# --- build --------------------------------------------------------------------
visual = ensure_collection("Visual")
collision = ensure_collection("Collision")

projected = []  # (name, label, ring_xy, height, is_landmark, area)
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
    projected.append(
        (name, label, ring_xy, parse_height(tags), label is not None, abs(shoelace) / 2)
    )


def wall_windows(ring, height, pieces):
    """Dark glass quads per floor/column on every wall long enough to carry them."""
    floors = max(int(round(height / METERS_PER_LEVEL)), 1)
    floor_h = height / floors
    n = len(ring)
    for i in range(n):
        ax, ay = ring[i]
        bx, by = ring[(i + 1) % n]
        length = math.hypot(bx - ax, by - ay)
        if length < 4.0:
            continue
        dx, dy = (bx - ax) / length, (by - ay) / length
        nx, ny = dy, -dx  # outward for CCW
        cols = int(length / 3.4)
        if cols == 0:
            continue
        pitch = length / cols
        win_w = min(1.8, pitch * 0.55)
        win_h = floor_h * 0.42
        for ci in range(cols):
            along_wall = (ci + 0.5) * pitch
            wx = ax + dx * along_wall + nx * 0.06
            wy = ay + dy * along_wall + ny * 0.06
            hx, hy = dx * win_w / 2, dy * win_w / 2
            for floor in range(floors):
                zc = (floor + 0.62) * floor_h
                verts = [
                    (wx - hx, wy - hy, zc - win_h / 2),
                    (wx + hx, wy + hy, zc - win_h / 2),
                    (wx + hx, wy + hy, zc + win_h / 2),
                    (wx - hx, wy - hy, zc + win_h / 2),
                ]
                pieces.append((verts, [[0, 1, 2, 3]]))


def door_for(ring, pieces):
    """Entrance quad on the wall nearest a path (or the longest wall)."""
    best = None
    n = len(ring)
    for i in range(n):
        ax, ay = ring[i]
        bx, by = ring[(i + 1) % n]
        length = math.hypot(bx - ax, by - ay)
        if length < 3.0:
            continue
        mx, my = (ax + bx) / 2, (ay + by) / 2
        score = min(
            (dist_to_segment_sq(mx, my, *seg) for seg in path_segments),
            default=-length,  # no path data: prefer the longest wall
        )
        if best is None or score < best[0]:
            best = (score, ax, ay, bx, by, length)
    if best is None:
        return
    _, ax, ay, bx, by, length = best
    dx, dy = (bx - ax) / length, (by - ay) / length
    nx, ny = dy, -dx
    mx = (ax + bx) / 2 + nx * 0.07
    my = (ay + by) / 2 + ny * 0.07
    hx, hy = dx * 0.95, dy * 0.95
    pieces.append((
        [(mx - hx, my - hy, 0.0), (mx + hx, my + hy, 0.0),
         (mx + hx, my + hy, 2.5), (mx - hx, my - hy, 2.5)],
        [[0, 1, 2, 3]],
    ))


window_pieces = []
door_pieces = []
roof_pieces = []
roof_unit_pieces = []
column_pieces = []
canopy_count = 0

for index, (name, label, ring_xy, height, is_landmark, area) in enumerate(projected):
    is_canopy = height <= CANOPY_MAX_HEIGHT

    if is_canopy:
        # Covered walkway / shelter: floating roof slab on columns; the player
        # walks underneath, so it contributes NO collision geometry.
        canopy_count += 1
        building = make_prism(name, ring_xy, height, bottom_z=height - 0.55, bottom_cap=True)
        centroid_x = sum(x for x, _ in ring_xy) / len(ring_xy)
        centroid_y = sum(y for _, y in ring_xy) / len(ring_xy)
        travelled = 3.0
        n = len(ring_xy)
        for i in range(n):
            ax, ay = ring_xy[i]
            bx, by = ring_xy[(i + 1) % n]
            seg = math.hypot(bx - ax, by - ay)
            position = travelled
            while position < seg:
                px = ax + (bx - ax) * position / seg
                py = ay + (by - ay) * position / seg
                px = px * 0.97 + centroid_x * 0.03  # tuck columns under the rim
                py = py * 0.97 + centroid_y * 0.03
                column_pieces.append(box_pieces(px, py, 0.0, 0.32, 0.32, height - 0.55))
                position += 7.5
            travelled = position - seg
    else:
        building = make_prism(name, ring_xy, height)
        wall_windows(ring_xy, height, window_pieces)
        door_for(ring_xy, door_pieces)
        if area > 600:
            ring_xs = [x for x, _ in ring_xy]
            ring_ys = [y for _, y in ring_xy]
            for _ in range(1 + int(rand() * 2.9)):
                for _attempt in range(30):
                    ux = min(ring_xs) + rand() * (max(ring_xs) - min(ring_xs))
                    uy = min(ring_ys) + rand() * (max(ring_ys) - min(ring_ys))
                    if point_in_ring(ux, uy, ring_xy):
                        roof_unit_pieces.append(
                            box_pieces(ux, uy, height, 2.4, 1.6, 1.2, rand() * math.pi)
                        )
                        break
        col = make_prism(f"{name}_col", ring_xy, height)
        collision.objects.link(col)

    # Pale flat roof cap floats just above the prism's own top (both kinds).
    cap = [(x, y, height + 0.06) for x, y in ring_xy]
    roof_pieces.append((cap, [list(tri) for tri in tessellate_polygon([cap])]))

    if label:
        building["label"] = label  # custom prop → glTF extras → three.js userData
    color = LANDMARK_COLOR if is_landmark else PALETTE[index % len(PALETTE)]
    material_name = "BuildingLandmark" if is_landmark else f"Building{index % len(PALETTE)}"
    building.data.materials.append(flat_material(material_name, color))
    visual.objects.link(building)

for detail_name, pieces, mat_name, rgba in (
    ("Windows", window_pieces, "WindowGlass", WINDOW_COLOR),
    ("Doors", door_pieces, "DoorDark", DOOR_COLOR),
    ("Roofs", roof_pieces, "RoofPale", ROOF_COLOR),
    ("RoofUnits", roof_unit_pieces, "RoofUnitGrey", ROOF_UNIT_COLOR),
    ("Columns", column_pieces, "ColumnPale", COLUMN_COLOR),
):
    if pieces:
        visual.objects.link(merged_object(detail_name, pieces, flat_material(mat_name, rgba)))

# Ground sized to the campus extent.
xs = [x for _, _, ring, _, _, _ in projected for x, _ in ring]
ys = [y for _, _, ring, _, _, _ in projected for _, y in ring]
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
cc_ring = next(r for n, _, r, _, _, _ in projected if n == "Building_ConventionCentre")
cc_x = sum(x for x, _ in cc_ring) / len(cc_ring)
cc_y = sum(y for _, y in cc_ring) / len(cc_ring)
spawn = None
for distance in range(30, 200, 10):
    for angle in range(0, 360, 45):
        x = cc_x + distance * math.sin(math.radians(angle))
        y = cc_y - distance * math.cos(math.radians(angle))
        probes = [(x, y), (x + 3, y), (x - 3, y), (x, y + 3), (x, y - 3)]
        if not any(
            point_in_ring(px, py, ring) for px, py in probes for _, _, ring, _, _, _ in projected
        ):
            spawn = (x, y)
            break
    if spawn:
        break
spawn_empty = bpy.data.objects.new("Spawn", None)
spawn_empty.location = (spawn[0], spawn[1], 0.5)
visual.objects.link(spawn_empty)

# --- report -------------------------------------------------------------------
tri_estimate = sum(len(r) * 2 + max(len(r) - 2, 1) for _, _, r, _, _, _ in projected)
print(f"buildings built: {len(projected)} (named: {sum(1 for _, l, *_ in projected if l)})")
print(f"campus extent: {gx1 - gx0:.0f}m x {gy1 - gy0:.0f}m, origin = bbox center")
print(f"origin lat/lon: {lat0:.6f}, {lon0:.6f}")
print(f"visual tri estimate (per collection): ~{tri_estimate * 2}")
print(f"spawn: ({spawn[0]:.1f}, {spawn[1]:.1f})")
print(
    f"details: {len(window_pieces)} windows, {len(door_pieces)} doors, "
    f"{len(roof_unit_pieces)} roof units, {len(column_pieces)} columns, "
    f"{canopy_count} canopies (walk-under, no collision)"
)
print(f"collections: Visual={len(visual.objects)} Collision={len(collision.objects)}")
