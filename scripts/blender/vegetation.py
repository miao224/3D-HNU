"""Real DigitalHNU campus tree prototypes, distant mountain forest, and 600-900 tree sampler."""

import json
import math
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

from digitalhnu import COLLECTIONS, OBJECTS, MESHES, inside, instances


TREE_PROTOTYPES = {
    "camphor":   {"trunkHeight": 3.2, "canopyRadius": 3.8, "height": 9.2},
    "courtyard": {"trunkHeight": 2.8, "canopyRadius": 3.4, "height": 8.4},
    "ginkgo":    {"trunkHeight": 3.0, "canopyRadius": 3.0, "height": 9.6},
    "willow":    {"trunkHeight": 2.6, "canopyRadius": 3.7, "height": 8.2},
}

# Match src/core/Monuments.ts + src/world/Sanctuaries.ts (exact world coords + blast margin)
PROTECTED_MONUMENTS = [
    ("dongfanghong_mao_statue", 0.0, 0.0, 16.0),
    ("red_hall", 14.0, 64.0, 14.0),
    ("grand_auditorium", -185.0, -70.0, 16.0),
    ("yuelu_academy", -187.0, -85.0, 18.0),
    ("zibei_pavilion", 83.0, -15.0, 12.0),
    ("old_library_heritage", 46.0, -29.0, 14.0),
    ("heritage_early_buildings", 31.0, 37.0, 4.0),
]

HERITAGE_BOUNDS = [
    (-28.0, 3.2, -19.2, 19.2),      # dongfanghong_mao_statue
    (-168.0, -99.0, -89.0, -50.0), # grand_auditorium
    (-25.0, 57.0, 45.0, 108.0),    # red_hall
    (-97.0, -58.0, -101.0, -36.0), # old_library_heritage
    (-307.0, -193.0, -133.0, -41.0), # yuelu_academy
    (58.0, 97.0, -31.0, -10.0),    # zibei_pavilion
    (872.0, 892.0, 65.0, 89.0),    # name_stone
    (974.0, 990.0, 49.0, 59.0),    # school_arch
    (799.0, 829.0, 776.0, 806.0),  # 肖劲光故居
    (-107.0, -36.0, -271.0, -225.0), # 二院
    (-25.0, 34.0, 274.0, 309.0),   # 一舍
    (375.0, 449.0, -33.0, -15.0),  # 七舍
]


def is_protected_tree(wx, wy, wz, canopy_radius):
    """Flag any tree whose blast clearance overlaps a protected sanctuary or heritage building."""
    reach = canopy_radius + 12.6
    if wx - reach <= -150.0:
        return True
    if math.hypot(wx, wz) <= 16.0 + reach:
        return True
    for _, mx, mz, mr in PROTECTED_MONUMENTS:
        if math.hypot(wx - mx, wz - mz) <= mr + reach:
            return True
    for x1, x2, z1, z2 in HERITAGE_BOUNDS:
        dx = max(x1 - wx, 0.0, wx - x2)
        dz = max(z1 - wz, 0.0, wz - z2)
        if math.hypot(dx, dz) <= reach:
            return True
    return False


def _add_trunk_segment(bm, p0, p1, r0, r1, segs, color_layer, col_bot, col_top):
    axis = p1 - p0
    length = axis.length
    if length < 1e-4:
        return
    z_dir = axis.normalized()
    ref = Vector((1, 0, 0)) if abs(z_dir.x) < 0.8 else Vector((0, 1, 0))
    x_dir = z_dir.cross(ref).normalized()
    y_dir = z_dir.cross(x_dir).normalized()
    ring0, ring1 = [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        c, s = math.cos(a), math.sin(a)
        v0 = bm.verts.new(p0 + (x_dir * c + y_dir * s) * r0)
        v1 = bm.verts.new(p1 + (x_dir * c + y_dir * s) * r1)
        ring0.append(v0)
        ring1.append(v1)
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i]))
        f.smooth = True
        for loop in f.loops:
            c = col_bot if loop.vert in ring0 else col_top
            loop[color_layer] = (c[0], c[1], c[2], 1.0)


def _add_canopy_lobe(bm, center, radii, subdiv, color_layer, col_bot, col_top, rng, jitter=0.08):
    mat = Matrix.Translation(center) @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    ret = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    verts = ret["verts"]
    zmin = center.z - radii[2]
    zmax = center.z + radii[2]
    for v in verts:
        n = 1.0 + rng.uniform(-jitter, jitter)
        p = mat @ (v.co * n)
        v.co = p
    for v in verts:
        for f in v.link_faces:
            f.smooth = True
            for loop in f.loops:
                t = max(0.0, min(1.0, (loop.vert.co.z - zmin) / max(0.01, zmax - zmin)))
                t = t ** 1.15
                c = col_bot * (1.0 - t) + col_top * t
                loop[color_layer] = (float(c[0]), float(c[1]), float(c[2]), 1.0)


def build_tree_prototype(proto_id):
    """Create a crisp ~280-340 tri stylized real-HNU tree centered at foot (0,0,0) in Z-up."""
    rng = np.random.default_rng(abs(hash(proto_id)) % (2**31))
    bm = bmesh.new()
    color_layer = bm.loops.layers.color.new("Tint")

    if proto_id == "camphor":
        bark_b = np.array([0.14, 0.085, 0.055])
        bark_t = np.array([0.21, 0.135, 0.088])
        leaf_b = np.array([0.048, 0.195, 0.085])
        leaf_t = np.array([0.165, 0.445, 0.115])
        # Main trunk + 3 natural forked limbs
        _add_trunk_segment(bm, Vector((0, 0, -0.15)), Vector((0.04, 0.02, 2.8)), 0.34, 0.22, 6, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.04, 0.02, 2.5)), Vector((0.85, 0.45, 4.6)), 0.18, 0.09, 5, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.04, 0.02, 2.6)), Vector((-0.82, 0.38, 4.5)), 0.17, 0.09, 5, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.04, 0.02, 2.4)), Vector((0.05, -0.85, 4.4)), 0.17, 0.09, 5, color_layer, bark_b, bark_t)
        # 6 dense layered emerald camphor lobes (~240 tris)
        lobes = [
            ((0.0, 0.0, 7.1), (2.45, 2.35, 1.95)),
            ((1.55, 0.75, 5.5), (2.05, 1.90, 1.55)),
            ((-1.55, 0.65, 5.4), (1.95, 1.85, 1.50)),
            ((0.20, -1.55, 5.2), (1.95, 1.90, 1.50)),
            ((-0.85, -1.05, 6.2), (1.75, 1.70, 1.40)),
            ((0.95, 1.15, 6.4), (1.65, 1.60, 1.35)),
        ]
        for pos, rad in lobes:
            _add_canopy_lobe(bm, Vector(pos), rad, 1, color_layer, leaf_b, leaf_t, rng, 0.08)

    elif proto_id == "courtyard":
        bark_b = np.array([0.16, 0.10, 0.065])
        bark_t = np.array([0.24, 0.16, 0.105])
        leaf_b = np.array([0.075, 0.225, 0.075])
        leaf_t = np.array([0.245, 0.465, 0.110])
        _add_trunk_segment(bm, Vector((0, 0, -0.15)), Vector((0.0, 0.0, 2.6)), 0.29, 0.19, 6, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.0, 0.0, 2.3)), Vector((0.75, -0.35, 4.1)), 0.15, 0.08, 5, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.0, 0.0, 2.4)), Vector((-0.70, 0.45, 4.2)), 0.15, 0.08, 5, color_layer, bark_b, bark_t)
        lobes = [
            ((0.0, 0.0, 6.5), (2.25, 2.20, 1.75)),
            ((1.35, -0.55, 5.1), (1.85, 1.75, 1.35)),
            ((-1.30, 0.70, 5.2), (1.80, 1.80, 1.40)),
            ((0.40, 1.25, 5.4), (1.70, 1.65, 1.30)),
            ((-0.55, -1.25, 5.0), (1.75, 1.65, 1.30)),
        ]
        for pos, rad in lobes:
            _add_canopy_lobe(bm, Vector(pos), rad, 1, color_layer, leaf_b, leaf_t, rng, 0.09)

    elif proto_id == "ginkgo":
        bark_b = np.array([0.22, 0.16, 0.11])
        bark_t = np.array([0.28, 0.22, 0.16])
        leaf_b = np.array([0.28, 0.34, 0.06])
        leaf_t = np.array([0.62, 0.56, 0.09])
        _add_trunk_segment(bm, Vector((0, 0, -0.15)), Vector((0.0, 0.0, 5.4)), 0.26, 0.10, 6, color_layer, bark_b, bark_t)
        lobes = [
            ((0.0, 0.0, 8.2), (1.35, 1.35, 1.45)),
            ((0.0, 0.0, 6.4), (2.10, 2.10, 1.55)),
            ((1.15, 0.45, 4.9), (1.55, 1.50, 1.25)),
            ((-1.15, 0.40, 5.0), (1.55, 1.50, 1.25)),
            ((0.10, -1.20, 4.8), (1.55, 1.50, 1.25)),
        ]
        for pos, rad in lobes:
            _add_canopy_lobe(bm, Vector(pos), rad, 1, color_layer, leaf_b, leaf_t, rng, 0.07)

    elif proto_id == "willow":
        bark_b = np.array([0.17, 0.12, 0.08])
        bark_t = np.array([0.23, 0.17, 0.12])
        leaf_b = np.array([0.085, 0.275, 0.095])
        leaf_t = np.array([0.240, 0.515, 0.140])
        _add_trunk_segment(bm, Vector((0, 0, -0.15)), Vector((0.28, 0.12, 2.5)), 0.32, 0.21, 6, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.28, 0.12, 2.4)), Vector((0.95, 0.55, 4.3)), 0.16, 0.08, 5, color_layer, bark_b, bark_t)
        _add_trunk_segment(bm, Vector((0.28, 0.12, 2.4)), Vector((-0.65, -0.45, 4.2)), 0.16, 0.08, 5, color_layer, bark_b, bark_t)
        # Drooping elongated vertical curtain lobes
        lobes = [
            ((0.15, 0.05, 6.4), (2.30, 2.25, 1.85)),
            ((1.80, 0.80, 4.3), (1.45, 1.40, 2.45)),
            ((-1.55, 0.65, 4.2), (1.40, 1.45, 2.40)),
            ((0.50, -1.75, 4.1), (1.45, 1.40, 2.35)),
            ((-0.90, -1.35, 4.4), (1.35, 1.35, 2.25)),
            ((1.10, -1.10, 4.3), (1.35, 1.35, 2.20)),
        ]
        for pos, rad in lobes:
            _add_canopy_lobe(bm, Vector(pos), rad, 1, color_layer, leaf_b, leaf_t, rng, 0.08)
    else:
        raise ValueError(f"Unknown tree prototype: {proto_id}")

    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(f"Tree_{proto_id}")
    bm.to_mesh(mesh)
    bm.free()

    mat = bpy.data.materials.new(f"TreeMat_{proto_id}")
    nodes = mat.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.84
    shader.inputs["Base Color"].default_value = (1, 1, 1, 1)
    vc = nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Tint"
    mat.node_tree.links.new(vc.outputs["Color"], shader.inputs["Base Color"])
    mesh.materials.append(mat)
    mesh.color_attributes.active_color = mesh.color_attributes["Tint"]
    mesh.validate(verbose=False)
    mesh.update()

    obj = bpy.data.objects.new(f"Tree_{proto_id}", mesh)
    bpy.context.collection.objects.link(obj)
    print(f"Tree prototype {proto_id}: {len(mesh.polygons)} tris", flush=True)
    return obj


def export_tree_prototype(proto_id, output: Path):
    assert bpy.app.background
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    output.parent.mkdir(parents=True, exist_ok=True)
    build_tree_prototype(proto_id)
    result = bpy.ops.export_scene.gltf(
        filepath=str(output), export_format="GLB", export_yup=True, export_apply=True,
        export_materials="EXPORT", export_animations=False, export_skins=False,
        export_normals=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_texcoords=False, export_tangents=False, export_morph=False,
        export_cameras=False, export_lights=False,
    )
    if "FINISHED" not in result or not output.is_file():
        raise RuntimeError(f"Failed to export tree prototype {proto_id}")


def plant_distant_mountain_forest(reference):
    """Add lightweight non-destructible distant forest on Yuelu Mountain (world X < -300)."""
    bm = bmesh.new()
    color_layer = bm.loops.layers.color.new("Tint")
    rng = np.random.default_rng(404)
    col_b = np.array([0.035, 0.145, 0.072])
    col_t = np.array([0.095, 0.275, 0.105])
    _add_canopy_lobe(bm, Vector((0, 0, 5.2)), (3.8, 3.8, 3.4), 1, color_layer, col_b, col_t, rng, 0.09)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new("F_mountain_far_0")
    bm.to_mesh(mesh)
    bm.free()
    mat = bpy.data.materials.new("MountainForestMat")
    nodes = mat.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.9
    vc = nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Tint"
    mat.node_tree.links.new(vc.outputs["Color"], shader.inputs["Base Color"])
    mesh.materials.append(mat)
    mesh.color_attributes.active_color = mesh.color_attributes["Tint"]
    mesh.update()

    occupied = set()
    proto = None
    count = 0
    for coll in ("08 植被", *COLLECTIONS["08 植被"][0]):
        for name in COLLECTIONS[coll][1]:
            if not name.startswith("forest ·"):
                continue
            points, sizes, angles = instances(name)
            for i in range(len(points)):
                rel = points[i] - reference
                wx = float(rel[0])
                wz = float(-rel[1])
                if wx >= -300.0 or wx < -920.0 or wz < -460.0 or wz > 430.0:
                    continue
                key = (int(wx // 46), int(wz // 46))
                if key in occupied:
                    continue
                occupied.add(key)
                if proto is None:
                    obj = bpy.data.objects.new("F_mountain_far_0", mesh)
                    bpy.context.collection.objects.link(obj)
                    proto = obj
                else:
                    obj = proto.copy()
                    bpy.context.collection.objects.link(obj)
                obj.location = (float(rel[0]), float(rel[1]), float(rel[2]))
                obj.rotation_euler.z = float(angles[i])
                s = float(np.clip(sizes[i], 0.9, 1.8)) * 1.35
                obj.scale = (s, s, s)
                count += 1
    print(f"Planted {count} distant Yuelu Mountain forest canopies", flush=True)


def _all_subcollections(root_name):
    res = [root_name]
    for child in COLLECTIONS[root_name][0]:
        res.extend(_all_subcollections(child))
    return res


def sample_campus_trees(reference, output_json: Path):
    """Sample 600-900 authentic real DigitalHNU campus trees inside [-420, 1010] x [-470, 440]."""
    # Exclusion zones: open stadium track/pitch, Peach Lake open water center, key plaza walkways
    def excluded_area(wx, wz):
        # Stadium playing field & track interior
        if 114.0 <= wx <= 212.0 and -180.0 <= wz <= -34.0:
            return True
        # Stadium basketball courts east of track
        if 216.0 <= wx <= 268.0 and -76.0 <= wz <= -4.0:
            return True
        # Dongfanghong Square central granite paving apron (keep perimeter camphors!)
        if -18.0 <= wx <= 36.0 and -14.0 <= wz <= 14.0:
            return True
        # Library forecourt & Grand Auditorium front steps
        if 38.0 <= wx <= 54.0 and -40.0 <= wz <= -20.0:
            return True
        if -190.0 <= wx <= -170.0 and -80.0 <= wz <= -62.0:
            return True
        # Peach Lake central open water body
        if 695.0 <= wx <= 875.0 and -345.0 <= wz <= -70.0:
            return True
        return False

    # Collect candidate points with source priority (willow/ginkgo/avenue first, then park)
    candidates = []
    # 1. Peach Lake willows & lakeside groves
    for coll in ("C · 垂柳与林下", "G · 桃子湖教学区", "H · 方叔章公馆"):
        if coll not in COLLECTIONS:
            continue
        for name in COLLECTIONS[coll][1]:
            if OBJECTS[name][0] != "MESH" or not any(m[0] == "NODES" for m in OBJECTS[name][3]):
                continue
            attrs = [a[0] for a in MESHES[OBJECTS[name][1]][1]]
            if "size" not in attrs or "yaw" not in attrs:
                continue
            pts, sizes, yaws = instances(name)
            proto = "willow" if ("垂柳" in name or "湖岛柳岸" in name) else "courtyard"
            prio = 0 if proto == "willow" else 2
            spacing = 12.0 if proto == "willow" else 14.0
            for i in range(len(pts)):
                rel = pts[i] - reference
                wx, wy, wz = float(rel[0]), float(rel[2]), float(-rel[1])
                if -410 <= wx <= 1005 and -460 <= wz <= 430 and not excluded_area(wx, wz):
                    candidates.append((prio, spacing, proto, wx, wy, wz, float(sizes[i]), float(yaws[i])))

    # 2. Main campus 08 植被 point fields
    for coll in _all_subcollections("08 植被"):
        for name in COLLECTIONS[coll][1]:
            if OBJECTS[name][0] != "MESH" or not any(m[0] == "NODES" for m in OBJECTS[name][3]):
                continue
            prefix = name.split(" · ")[0]
            if prefix not in ("avenue", "park", "ginkgo"):
                continue
            attrs = [a[0] for a in MESHES[OBJECTS[name][1]][1]]
            if "size" not in attrs or "yaw" not in attrs:
                continue
            pts, sizes, yaws = instances(name)
            if prefix == "ginkgo" or "银杏" in coll:
                proto, prio, spacing = "ginkgo", 0, 11.0
            elif prefix == "avenue":
                proto, prio, spacing = "camphor", 1, 13.5
            else:
                proto, prio, spacing = "courtyard", 3, 18.0
            for i in range(len(pts)):
                rel = pts[i] - reference
                wx, wy, wz = float(rel[0]), float(rel[2]), float(-rel[1])
                if -410 <= wx <= 1005 and -460 <= wz <= 430 and not excluded_area(wx, wz):
                    # Keep outer southern/western mountain areas sparser so core campus stays lush
                    local_sp = spacing
                    if wx < -220:
                        local_sp = max(local_sp, 22.0)
                    elif wz > 220:
                        local_sp = max(local_sp, 18.0)
                    candidates.append((prio, local_sp, proto, wx, wy, wz, float(sizes[i]), float(yaws[i])))

    # Deterministic spatial thinning using grid occupancy
    candidates.sort(key=lambda item: (item[0], round(item[3], 2), round(item[5], 2)))
    accepted = []
    # Spatial hash at 10m cell resolution for exact minimum-distance check
    grid = {}
    PALETTE = {
        "camphor":   ["#3f8c49", "#4b9952", "#347d41"],
        "courtyard": ["#569e4a", "#64a952", "#478b43"],
        "ginkgo":    ["#c8b842", "#d8c44e", "#b5aa3c"],
        "willow":    ["#57a85d", "#68b665", "#4c9a55"],
    }
    TRUNKS = {
        "camphor": "#5d4030",
        "courtyard": "#6b4c38",
        "ginkgo": "#7a634b",
        "willow": "#654d3b",
    }

    for prio, min_dist, proto, wx, wy, wz, raw_scale, yaw in candidates:
        gx, gz = int(math.floor(wx / 10.0)), int(math.floor(wz / 10.0))
        too_close = False
        for dx in (-2, -1, 0, 1, 2):
            for dz in (-2, -1, 0, 1, 2):
                for ox, oz in grid.get((gx + dx, gz + dz), ()):
                    if (wx - ox) ** 2 + (wz - oz) ** 2 < min_dist ** 2:
                        too_close = True
                        break
                if too_close:
                    break
            if too_close:
                break
        if too_close:
            continue
        grid.setdefault((gx, gz), []).append((wx, wz))
        scale = round(float(np.clip(raw_scale, 0.78, 1.28)), 3)
        spec_base = TREE_PROTOTYPES[proto]
        height = round(spec_base["height"] * scale, 2)
        canopy = round(spec_base["canopyRadius"] * scale, 2)
        idx = len(accepted)
        colors = PALETTE[proto]
        prot = is_protected_tree(wx, wy, wz, canopy)
        accepted.append({
            "id": f"hnu-tree-{idx + 1:04d}",
            "position": [round(wx, 3), round(wy, 3), round(wz, 3)],
            "height": height,
            "canopyRadius": canopy,
            "colorHex": colors[idx % len(colors)],
            "trunkColorHex": TRUNKS[proto],
            "prototypeId": proto,
            "scale": scale,
            "rotationY": round(yaw % (2 * math.pi), 3),
            "protected": prot,
        })
        if len(accepted) >= 880:
            break

    # If slightly under 650, add riverside promenade & avenue fill from remaining candidates at tighter spacing
    if len(accepted) < 680:
        for prio, min_dist, proto, wx, wy, wz, raw_scale, yaw in candidates:
            if len(accepted) >= 760:
                break
            tight = max(8.5, min_dist * 0.72)
            gx, gz = int(math.floor(wx / 10.0)), int(math.floor(wz / 10.0))
            too_close = False
            for dx in (-2, -1, 0, 1, 2):
                for dz in (-2, -1, 0, 1, 2):
                    for ox, oz in grid.get((gx + dx, gz + dz), ()):
                        if (wx - ox) ** 2 + (wz - oz) ** 2 < tight ** 2:
                            too_close = True
                            break
                    if too_close:
                        break
                if too_close:
                    break
            if too_close:
                continue
            grid.setdefault((gx, gz), []).append((wx, wz))
            scale = round(float(np.clip(raw_scale, 0.78, 1.28)), 3)
            spec_base = TREE_PROTOTYPES[proto]
            height = round(spec_base["height"] * scale, 2)
            canopy = round(spec_base["canopyRadius"] * scale, 2)
            idx = len(accepted)
            colors = PALETTE[proto]
            accepted.append({
                "id": f"hnu-tree-{idx + 1:04d}",
                "position": [round(wx, 3), round(wy, 3), round(wz, 3)],
                "height": height,
                "canopyRadius": canopy,
                "colorHex": colors[idx % len(colors)],
                "trunkColorHex": TRUNKS[proto],
                "prototypeId": proto,
                "scale": scale,
                "rotationY": round(yaw % (2 * math.pi), 3),
                "protected": is_protected_tree(wx, wy, wz, canopy),
            })

    prot_count = sum(1 for t in accepted if t["protected"])
    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(json.dumps(accepted, indent=2), encoding="utf8")
    print(f"Sampled {len(accepted)} real DigitalHNU campus trees ({prot_count} protected, {len(accepted) - prot_count} destructible)", flush=True)
    return accepted
