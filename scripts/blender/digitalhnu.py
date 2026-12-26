"""Selective reader for RiverFloodCity's DigitalHNU-main geometry archive.

Array layout follows the upstream build.py (see public/assets/credits/LICENSE).
Only static geometry and the metadata used by the current slice are accessed.
"""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import zlib

import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector


ROOT = Path(os.getenv("DIGITALHNU_SOURCE", r"D:\3D校园\建模\来自httpsgithub.comRiverFloodCityDigitalHNU\DigitalHNU-main"))
SOURCE = ROOT / "source"
PAVEMENT = "东方红广场 · 独立石板与弧形沿石"
PLINTH = "纪念台 · 花岗岩板与四面五级步道"
TERRAIN = "岳麓山 · 天马山与校园 · Copernicus / 估算坡面"
ROADS = "校内外路网 · 分级合并"


def read(name):
    return json.loads((SOURCE / f"{name}.json").read_text(encoding="utf8"))


COLLECTIONS = read("collections")
OBJECTS = read("objects")
MESHES = read("meshes")


def members(collection):
    """Traverse only explicit subtrees. Never realize film instance fields."""
    if collection.startswith(("09 行人", "植 · turf", "植 · clover", "植 · fern")):
        return
    children, objects, _ = COLLECTIONS[collection]
    for name in objects:
        if OBJECTS[name][0] in ("MESH", "FONT") and not name.startswith(("植 · turf", "植 · clover", "植 · fern")):
            yield name
    for child in children:
        yield from members(child)


def unpack(block, delta=False):
    """Inflate a single byte-shuffled array spanning one or more 64 MiB parts."""
    offset, length, dtype = block
    compressed = bytearray()
    while length:
        part, local = divmod(offset, 64 * 1024 * 1024)
        with (SOURCE / "geometry" / f"{part:03}.bin").open("rb") as stream:
            stream.seek(local)
            chunk = stream.read(length)
        if not chunk:
            raise ValueError(f"Invalid geometry block at {offset}")
        compressed.extend(chunk)
        length -= len(chunk)
        offset += len(chunk)
    raw = zlib.decompress(compressed)
    dt = np.dtype(dtype)
    array = np.frombuffer(raw, "u1").reshape(dt.itemsize, -1).T.copy().view(dt).ravel()
    if delta:
        np.cumsum(array, out=array)
    return array


def matrix(name):
    _, _, settings, _, _, parent, _ = OBJECTS[name]
    mode = settings["rotation_mode"]
    rotation = (Quaternion(settings["rotation_quaternion"]) if mode == "QUATERNION"
                else Euler(settings["rotation_euler"], mode))
    basis = Matrix.LocRotScale(Vector(settings["location"]), rotation, Vector(settings["scale"]))
    if parent:
        basis = matrix(parent[0]) @ Matrix(parent[1]) @ basis
    return basis


def transform(vertices, mat):
    m = np.asarray(mat, dtype=np.float32)
    return vertices @ m[:3, :3].T + m[:3, 3]


def origin():
    """The plinth's symmetric footprint defines the centre of the plaza.

    The curved kerbs and adjoining roads extend unequally on either side.
    Use the modal paving height (top of the flagstones), never the buried base.
    """
    square = set(members("东方红广场"))
    assert {PAVEMENT, PLINTH} <= square
    base = transform(unpack(MESHES[OBJECTS[PLINTH][1]][0][0]).reshape(-1, 3), matrix(PLINTH))
    paving = transform(unpack(MESHES[OBJECTS[PAVEMENT][1]][0][0]).reshape(-1, 3), matrix(PAVEMENT))
    heights, counts = np.unique(paving[:, 2], return_counts=True)
    center = (base.min(axis=0) + base.max(axis=0)) * .5
    center[2] = heights[counts.argmax()]
    return center


def inside(points, bounds):
    xmin, xmax, ymin, ymax = bounds
    x, y = points[:, :2].T
    return (xmin <= x) & (x < xmax) & (ymin <= y) & (y < ymax)


@dataclass
class Geometry:
    """Blender polygon buffers. Keep the original face, slot and UV indices aligned."""
    vertices: np.ndarray
    corners: np.ndarray
    starts: np.ndarray
    material: np.ndarray
    slots: list
    uv: np.ndarray | None = None
    sharp: np.ndarray | None = None

    @property
    def sizes(self):
        return np.diff(self.starts, append=np.int32(len(self.corners)))

    @property
    def tris(self):
        return len(self.corners) - 2 * len(self.starts)

    def select(self, mask):
        """Compact directly in NumPy, before any Blender mesh or modifier exists."""
        sizes = self.sizes
        keep = np.repeat(mask, sizes)
        corners = self.corners[keep]
        used = np.zeros(len(self.vertices), dtype=bool)
        used[corners] = True
        remap = used.cumsum(dtype=np.int32) - 1
        sizes = sizes[mask]
        return Geometry(
            self.vertices[used], remap[corners], sizes.cumsum(dtype=np.int32) - sizes,
            self.material[mask], self.slots, self.uv[keep] if self.uv is not None else None,
            self.sharp[mask] if self.sharp is not None else None,
        )

    def centres(self):
        coords = self.vertices[self.corners]
        return np.add.reduceat(coords, self.starts, axis=0) / self.sizes[:, None]


def clip_xy(data, bounds):
    """Clip the indexed surface to XY bounds, retaining crossing river triangles.

    The untextured source fields use metre-space box projection at export. Keep
    the full interior indexed, clipping just the polygons that reach an edge.
    """
    assert data.uv is None
    interior = np.ones(len(data.starts), bool)
    possible = interior.copy()
    planes = ((0, bounds[0], 1), (0, bounds[1], -1), (1, bounds[2], 1), (1, bounds[3], -1))
    for axis, limit, sign in planes:
        keep = (data.vertices[data.corners, axis] - limit) * sign >= 0
        interior &= np.logical_and.reduceat(keep, data.starts)
        possible &= np.logical_or.reduceat(keep, data.starts)
    result = data.select(interior)
    sizes = data.sizes
    edges, faces, source = [], [], []
    for i in np.flatnonzero(possible & ~interior):
        a = data.starts[i]
        polygon = list(data.vertices[data.corners[a:a + sizes[i]]].astype(float))
        for axis, limit, sign in planes:
            if not polygon:
                break
            previous = polygon[-1]
            inside_prev = (previous[axis] - limit) * sign >= 0
            cut = []
            for point in polygon:
                inside_next = (point[axis] - limit) * sign >= 0
                if inside_next != inside_prev:
                    t = (limit - previous[axis]) / (point[axis] - previous[axis])
                    if 0 < t < 1:
                        cut.append(previous + t * (point - previous))
                if inside_next:
                    cut.append(point)
                previous, inside_prev = point, inside_next
            polygon = cut
        if len(polygon) >= 3:
            faces.append(len(edges) + len(result.corners))
            edges.extend(polygon)
            source.append(i)
    if edges:
        first = len(result.vertices)
        result.vertices = np.concatenate([result.vertices, np.asarray(edges, np.float32)])
        result.corners = np.concatenate([result.corners, np.arange(first, first + len(edges), dtype=np.int32)])
        result.starts = np.concatenate([result.starts, np.array(faces, np.int32)])
        result.material = np.concatenate([result.material, data.material[source]])
        if data.sharp is not None:
            result.sharp = np.concatenate([result.sharp, data.sharp[source]])
    return result


def geometry(name, local=False):
    blocks, attributes, slots, _ = MESHES[OBJECTS[name][1]]
    vertices = unpack(blocks[0]).reshape(-1, 3)
    if not local:
        vertices = transform(vertices, matrix(name))
    corners = unpack(blocks[2], delta=True)
    starts = unpack(blocks[4], delta=True)
    material = np.zeros(len(starts), dtype=np.int32)
    uv = sharp = None
    for label, kind, domain, _, block in attributes:
        if label == "material_index":
            material = unpack(block)
        elif kind == "FLOAT2" and domain == "CORNER" and uv is None:
            uv = unpack(block).reshape(-1, 2)
        elif label == "sharp_face":
            sharp = unpack(block)
    return Geometry(vertices, corners, starts, material, slots, uv, sharp)


def instances(name):
    """Read point fields and their authored scale and yaw. No Geometry Nodes evaluation."""
    blocks, attrs, _, _ = MESHES[OBJECTS[name][1]]
    positions = transform(unpack(blocks[0]).reshape(-1, 3), matrix(name))
    values = {k: unpack(block) for k, _, _, _, block in attrs if k in ("size", "yaw")}
    return positions, values["size"], values["yaw"]
