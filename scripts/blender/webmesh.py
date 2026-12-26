"""Bounded Blender mesh processing and batching for DigitalHNU V3 web slices."""

from collections import defaultdict
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector

from digitalhnu import Geometry, OBJECTS, SOURCE, matrix, read


MATERIALS = read("materials")
TEXTURES = read("textures")
TEXT = read("text")
FONTS = read("fonts")
WINDOWS_FONTS = {
    "ukai.ttc": ["STKAITI.TTF", "simkai.ttf"],
    "NotoSansCJK-Medium.ttc": ["Noto Sans SC Medium (TrueType).otf"],
    "NotoSansCJK-Regular.ttc": ["Noto Sans SC (TrueType).otf"],
    "NotoSerifCJK-Bold.ttc": ["NotoSerifSC-VF.ttf", "STSONG.TTF"],
    "NotoSerifCJK-Regular.ttc": ["NotoSerifSC-VF.ttf", "STSONG.TTF"],
    "DejaVuSans-Bold.ttf": ["msyhbd.ttc"],
}


@cache
def font(key):
    for file in WINDOWS_FONTS.get(FONTS[key], []):
        path = Path("C:/Windows/Fonts") / file
        if path.is_file():
            try:
                result = bpy.data.fonts.load(str(path), check_existing=True)
                print(f"Font {key} -> {file}", flush=True)
                return result
            except RuntimeError:
                continue
    print(f"Font {key} -> <builtin>", flush=True)
    return bpy.data.fonts.get("Bfont Regular") or next(iter(bpy.data.fonts))


def lettering(name, body=None, transform=None):
    """Bake static Chinese lettering at the source plaque transforms."""
    settings, slots = TEXT[OBJECTS[name][1]]
    curve = bpy.data.curves.new("Inscription", "FONT")
    for key, value in settings.items():
        setattr(curve, key, font(value["id"]) if isinstance(value, dict) else value)
    if body is not None:
        curve.body = body
        curve.size = .575
        slots = ["ac_ink"]
    curve.bevel_depth = 0
    curve.extrude = 0
    curve.resolution_u = min(curve.resolution_u, 2)
    obj = bpy.data.objects.new("Inscription", curve)
    bpy.context.collection.objects.link(obj)
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    mesh.transform(matrix(name) if transform is None else transform)
    part = triangles(mesh, slots)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    bpy.data.curves.remove(curve)
    return part


def build_mesh(data, name):
    m = bpy.data.meshes.new(name)
    m.vertices.add(len(data.vertices))
    m.vertices.foreach_set("co", np.ascontiguousarray(data.vertices, dtype=np.float32).ravel())
    m.loops.add(len(data.corners))
    m.loops.foreach_set("vertex_index", np.ascontiguousarray(data.corners, dtype=np.int32))
    m.polygons.add(len(data.starts))
    m.polygons.foreach_set("loop_start", np.ascontiguousarray(data.starts, dtype=np.int32))
    m.update(calc_edges=True)
    if data.sharp is not None:
        m.polygons.foreach_set("use_smooth", ~data.sharp)
    if data.uv is not None:
        uv = m.uv_layers.new(name="UVMap", do_init=False)
        uv.uv.foreach_set("vector", np.ascontiguousarray(data.uv, dtype=np.float32).ravel())
    return m


def get(items, key, width=1, dtype=np.int32):
    array = np.empty(len(items) * width, dtype=dtype)
    items.foreach_get(key, array)
    return array if width == 1 else array.reshape(-1, width)


@dataclass
class Part:
    vertices: np.ndarray
    faces: np.ndarray
    indices: np.ndarray
    slots: list
    sharp: np.ndarray
    uv: np.ndarray | None


def triangles(m, slots):
    m.calc_loop_triangles()
    tri = m.loop_triangles
    vertices = get(m.vertices, "co", 3, np.float32)
    faces = get(tri, "vertices", 3)
    polygons = get(tri, "polygon_index")
    uv = None
    if m.uv_layers.active:
        uv = get(m.uv_layers.active.uv, "vector", 2, np.float32)[get(tri, "loops", 3)]
    return Part(vertices, faces, get(m.polygons, "material_index")[polygons], slots,
                ~get(m.polygons, "use_smooth", dtype=bool)[polygons], uv)


def reduce_mesh(data, limit):
    """Evaluate COLLAPSE on one source mesh and release both working meshes immediately."""
    mesh = build_mesh(data, "Source")
    for _ in data.slots:
        mesh.materials.append(None)
    if len(data.material):
        mesh.polygons.foreach_set("material_index", data.material)
    mesh.validate(verbose=False)
    if limit and data.tris > limit:
        obj = bpy.data.objects.new("Working", mesh)
        bpy.context.collection.objects.link(obj)
        modifier = obj.modifiers.new("Web", "DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = max(0.01, min(1.0, limit / data.tris))
        modifier.use_collapse_triangulate = True
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        part = triangles(evaluated.data, data.slots)
        bpy.data.objects.remove(obj, do_unlink=True)
    else:
        part = triangles(mesh, data.slots)
    bpy.data.meshes.remove(mesh)
    return part


def building_hull_collider(data, max_tris=24):
    """Build a crisp, watertight low-poly 2.5D convex prism hull for a building (12-28 tris).

    Eliminates thousands of disconnected window/tile triangles from Rapier WASM while
    providing a 100% solid architectural silhouette collision volume.
    """
    verts = data.vertices
    if len(verts) < 4:
        return Part(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int32),
                    np.zeros(0, np.int32), ["collider"], np.ones(0, bool), None)
    zmin = float(verts[:, 2].min())
    zmax = float(verts[:, 2].max())
    if zmax - zmin < 0.35:
        return Part(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int32),
                    np.zeros(0, np.int32), ["collider"], np.ones(0, bool), None)

    # 2D convex hull of XY footprint via monotone chain -> extrude cleanly to [zmin, zmax]
    xy = np.unique(np.round(verts[:, :2], 2), axis=0)
    if len(xy) < 3:
        return Part(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int32),
                    np.zeros(0, np.int32), ["collider"], np.ones(0, bool), None)
    # Sort lexicographically by (x, y)
    order = np.lexsort((xy[:, 1], xy[:, 0]))
    pts = xy[order]

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    hull = lower[:-1] + upper[:-1]
    if len(hull) < 3:
        return Part(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int32),
                    np.zeros(0, np.int32), ["collider"], np.ones(0, bool), None)

    # Simplify hull polygon to at most max_verts (8 vertices -> 28 tris, 6 -> 20 tris, 4 -> 12 tris)
    max_verts = max(4, min(10, (max_tris + 4) // 4))
    while len(hull) > max_verts:
        # Remove vertex forming smallest triangle area with its neighbors
        areas = []
        n = len(hull)
        for i in range(n):
            a, b, c = hull[(i - 1) % n], hull[i], hull[(i + 1) % n]
            areas.append(abs(cross(a, b, c)))
        hull.pop(int(np.argmin(areas)))

    n = len(hull)
    bottom = np.array([[p[0], p[1], zmin] for p in hull], dtype=np.float32)
    top = np.array([[p[0], p[1], zmax] for p in hull], dtype=np.float32)
    v = np.vstack([bottom, top])
    faces = []
    # Side quads (2 tris each)
    for i in range(n):
        j = (i + 1) % n
        faces.append([i, j, n + j])
        faces.append([i, n + j, n + i])
    # Top cap (fan) + bottom cap
    for i in range(1, n - 1):
        faces.append([n, n + i, n + i + 1])
        faces.append([0, i + 1, i])
    f = np.array(faces, dtype=np.int32)
    return Part(v, f, np.zeros(len(f), dtype=np.int32), ["collider"], np.ones(len(f), bool), None)


def reduce_collider(data, limit, planar_angle=0.04, walkable_only=False):
    """Simplify walkable terrain/road/plaza geometry for Rapier collision."""
    if not data.tris:
        return Part(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int32),
                    np.zeros(0, np.int32), ["collider"], np.ones(0, bool), None)
    if walkable_only:
        p = data.vertices[data.corners]
        a = data.starts
        n = np.cross(p[a + 1] - p[a], p[a + 2] - p[a])
        area2 = np.linalg.norm(n, axis=1)
        # Keep surfaces facing upward (slope <= 55 deg) and non-microscopic
        up = (area2 > 0.04) & (n[:, 2] > area2 * 0.55)
        if not up.any():
            return Part(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.int32),
                        np.zeros(0, np.int32), ["collider"], np.ones(0, bool), None)
        data = data.select(up)

    clean = Geometry(
        data.vertices, data.corners, data.starts,
        np.zeros(len(data.starts), dtype=np.int32), ["collider"], None, None,
    )
    mesh = build_mesh(clean, "ColliderSource")
    mesh.validate(verbose=False)
    obj = bpy.data.objects.new("ColliderWorking", mesh)
    bpy.context.collection.objects.link(obj)
    if planar_angle and planar_angle > 0 and clean.tris > 40:
        planar = obj.modifiers.new("Planar", "DECIMATE")
        planar.decimate_type = "DISSOLVE"
        planar.angle_limit = planar_angle
        planar.delimit = set()
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mid = triangles(evaluated.data, ["collider"])
    if limit and len(mid.faces) > limit:
        collapse = obj.modifiers.new("Collapse", "DECIMATE")
        collapse.decimate_type = "COLLAPSE"
        collapse.ratio = max(0.005, min(1.0, limit / max(1, len(mid.faces))))
        collapse.use_collapse_triangulate = True
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        part = triangles(evaluated.data, ["collider"])
    else:
        part = mid
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    # Hard safety cap if disconnected small triangles still exceed limit
    if limit and len(part.faces) > int(limit * 1.15):
        pos = part.vertices[part.faces]
        areas = np.linalg.norm(np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0]), axis=1)
        keep_idx = np.argsort(-areas)[:limit]
        part = Part(part.vertices, part.faces[keep_idx], part.indices[keep_idx],
                    part.slots, part.sharp[keep_idx], None)
    return part


@cache
def albedo(name):
    """Keep sRGB diffuse maps and authentic Hunan University aerial daylight tones."""
    if name not in MATERIALS:
        return None, np.array([0.62, 0.58, 0.52], dtype=np.float32)
    settings, tree, _ = MATERIALS[name]
    nodes = tree[0] if tree else []
    texture = next((opts["image"]["id"] for kind, opts, _, _ in nodes
                    if kind == "ShaderNodeTexImage" and opts.get("image")
                    and opts["image"]["id"] in TEXTURES
                    and TEXTURES[opts["image"]["id"]][1] == "sRGB"), None)
    rgb = settings["diffuse_color"][:3]
    for kind, _, inputs, _ in nodes:
        if kind == "ShaderNodeBsdfPrincipled":
            rgb = dict(inputs).get(0, rgb)[:3]
            break
    if texture and name.startswith("L_"):
        return texture, np.ones(3)
    color = np.asarray(rgb, dtype=np.float64)
    color = (color - color.mean()) * 1.12 + color.mean() + np.array([.010, .012, .018])
    if name.startswith(("H_glass", "H_rGlass", "H_pane", "g0", "g1", "g2", "g3", "g4", "g5")):
        color = color * .72 + [.030, .085, .155]
    if name.startswith("V_香樟"):
        color = [.195, .120, .084]
    if name == "lawn":
        color = [.22, .48, .12]
    if name == "mount":
        color = [.062, .205, .108]
    if name == "water" or "桃子湖" in name or "涟漪" in name or "湖水" in name or "水面" in name:
        color = [.062, .375, .455]
    if name == "asphalt":
        color = [.175, .190, .225]
    if "track" in name.lower() or "跑道" in name:
        color = [.48, .13, .11]
    if "turf" in name.lower() or "球场" in name or "草皮" in name:
        color = [.16, .44, .14]
    return texture, np.clip(color, .008, 1.0)


@cache
def material(texture):
    """Use one Principled material per diffuse map, tinting each face with COLOR_0."""
    m = bpy.data.materials.new(texture or "Campus_Pigment")
    nodes = m.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .78
    shader.inputs["Base Color"].default_value = (1, 1, 1, 1)
    if not texture:
        return m
    rel, space, _ = TEXTURES[texture]
    source = bpy.data.images.load(str(SOURCE / rel))
    source.colorspace_settings.name = space
    width, height = source.size
    vehicle = texture.startswith("L_")
    ratio = min(1, (1024 if vehicle else 512) / max(width, height))
    width, height = round(width * ratio), round(height * ratio)
    if ratio < 1:
        source.scale(width, height)
    pixels = np.empty(width * height * 4, dtype=np.float32)
    source.pixels.foreach_get(pixels)
    bpy.data.images.remove(source)
    if not vehicle and texture != "screen.png":
        rgb = pixels.reshape(-1, 4)[:, :3]
        rgb[:] = np.clip(.82 + .34 * (rgb / np.maximum(.01, rgb.mean(axis=0)) - 1), .25, 1)
    image = bpy.data.images.new(texture, width, height, alpha=False)
    image.pixels.foreach_set(pixels)
    image.pack()
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    m.node_tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    return m


def clear_material_cache():
    material.cache_clear()


def box_uv(positions, normal, period):
    """Project along each triangle's dominant axis in metres, including vertical walls."""
    axis = np.abs(normal).argmax(axis=1)
    axes = np.array([[1, 2], [0, 2], [0, 1]])[axis]
    return np.take_along_axis(positions, axes[:, None, :], axis=2) / period[:, None, None]


class Batches:
    """Merge by site and purpose to keep draw calls, culling, quantization and physics local."""

    def __init__(self, origin, strip_textures=False):
        self.origin = origin
        self.strip_textures = strip_textures
        self.groups = defaultdict(list)

    def add(self, group, part, tint=None, untextured=False):
        if not len(part.faces):
            return
        if self.strip_textures or untextured:
            maps = tuple(None for _ in part.slots)
            colors = np.array([albedo(name)[1] for name in part.slots], dtype=np.float32)
        else:
            maps, colors = zip(*(albedo(name) for name in part.slots))
            colors = np.array(colors, dtype=np.float32)
        if tint is not None:
            colors = tint
        self.groups[group].append((part, maps, colors))

    def bake(self, caps=None):
        caps = caps or {}
        total_tris = 0
        for group in list(self.groups):
            total_tris += self.bake_group(group, self.groups.pop(group), max_tris=caps.get(group, 0))
        print(f"Total baked triangles ({'collider' if self.strip_textures else 'visual'}): {total_tris:,}", flush=True)
        return total_tris

    def bake_group(self, name, pieces, max_tris=0):
        vertices, faces, sharp, maps, tints, uvs = [], [], [], [], [], []
        textures = {}
        offset = 0
        for part, names, colors in pieces:
            points = part.vertices - self.origin
            pos = points[part.faces]
            normal = np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0])
            keep = np.einsum("ij,ij->i", normal, normal) > 1e-15
            if not keep.any():
                continue
            keys = np.array([textures.setdefault(tex, len(textures)) for tex in names], dtype=np.int32)
            maps.append(keys[part.indices[keep]])
            if part.slots == ["bark", "pine", "hedge"] and np.all(part.indices > 0):
                z = pos[keep, :, 2]
                height = np.clip((z - z.min()) / max(.0001, z.max() - z.min()), 0, 1)
                mix = (height ** 1.3)[..., None]
                tint = colors[1] * (1 - mix) + colors[2] * mix
                tips = np.maximum(0, height - .68)[..., None]
                tint += tips * np.array([.25, .18, .038], np.float32)
            else:
                tint = np.broadcast_to(colors[part.indices[keep], None], (keep.sum(), 3, 3))
            tints.append(tint)
            vertices.append(points)
            faces.append(part.faces[keep] + offset)
            offset += len(points)
            sharp.append(part.sharp[keep])
            uv = part.uv
            if uv is None and any(names):
                periods = np.array([12 if key and "grass" in key else 5 if key and "asphalt" in key else 3
                                    for key in names], dtype=np.float32)
                uv = box_uv(pos, normal, periods[part.indices])
            uvs.append(uv[keep] if uv is not None else None)
        if not faces:
            return 0
        all_verts = np.concatenate(vertices)
        all_faces = np.concatenate(faces).astype(np.int32)
        all_maps = np.concatenate(maps)
        all_sharp = np.concatenate(sharp)
        all_tints = np.concatenate(tints)
        all_uv = None
        if not self.strip_textures and any(textures):
            all_uv = np.concatenate([values if values is not None else np.zeros((len(ids), 3, 2), np.float32)
                                     for ids, values in zip(maps, uvs)])

        # Enforce hard per-batch triangle budget by retaining largest-area triangles when over cap
        if max_tris and len(all_faces) > max_tris:
            p = all_verts[all_faces]
            areas = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)
            keep_idx = np.sort(np.argpartition(-areas, max_tris)[:max_tris])
            all_faces = all_faces[keep_idx]
            all_maps = all_maps[keep_idx]
            all_sharp = all_sharp[keep_idx]
            all_tints = all_tints[keep_idx]
            if all_uv is not None:
                all_uv = all_uv[keep_idx]
            # Compact vertices so Meshopt only encodes used vertices
            used = np.zeros(len(all_verts), dtype=bool)
            used[all_faces.ravel()] = True
            remap = used.cumsum(dtype=np.int32) - 1
            all_verts = all_verts[used]
            all_faces = remap[all_faces]

        if not len(all_faces):
            return 0
        data = Geometry(all_verts, all_faces.ravel(), np.arange(0, all_faces.size, 3, dtype=np.int32),
                        all_maps, list(textures), all_uv, all_sharp)
        mesh = build_mesh(data, name)
        if not self.strip_textures:
            for key in textures:
                mesh.materials.append(material(key))
            mesh.polygons.foreach_set("material_index", data.material)
            colors = np.ones((len(all_faces), 3, 4), dtype=np.float32)
            colors[:, :, :3] = all_tints
            attribute = mesh.color_attributes.new(name="Tint", type="BYTE_COLOR", domain="CORNER")
            attribute.data.foreach_set("color", colors.ravel())
            mesh.color_attributes.active_color = attribute
        else:
            mesh.materials.append(material(None))
        mesh.validate(verbose=False)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        print(f"Batch {name}: {len(mesh.polygons):,} triangles, {len(textures)} materials", flush=True)
        return len(mesh.polygons)
