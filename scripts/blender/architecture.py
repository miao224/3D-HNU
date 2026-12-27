"""World-space source islands. Preserve complete panels and authored slots."""
from dataclasses import dataclass
from pathlib import Path
import json
import numpy as np

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
RAW = CACHE / "raw"
SURVEY = HERE / "survey"


def read(file):
    return json.loads(file.read_text(encoding="utf8"))


def write(file, value):
    file.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n",
                    encoding="utf8", newline="\n")


LEDGER = read(RAW / "ledger.json")
SOURCE = {t["id"]: t for t in LEDGER["objects"]}
PALETTE = LEDGER["palette"]
ENTRANCES = read(SURVEY / "entrances.json")
OWNER = {src["id"]: zone for zone in ENTRANCES for src in zone["sources"]}
assert len(ENTRANCES) == 18 and all(SOURCE[i]["name"] == src["name"] for z in ENTRANCES
                                   for src in z["sources"] for i in [src["id"]])


@dataclass
class Source:
    id: int
    points: np.ndarray
    faces: np.ndarray
    materials: np.ndarray
    sharp: np.ndarray
    uv: np.ndarray | None = None

    def __post_init__(self):
        meta = SOURCE[self.id]
        self.group, self.name = meta["group"], meta["name"]
        self.slots = np.array(meta["slots"])
        self.xyz = self.points[self.faces]
        self.normals = np.cross(self.xyz[:, 1] - self.xyz[:, 0], self.xyz[:, 2] - self.xyz[:, 0])
        self.areas = np.linalg.norm(self.normals, axis=1)
        self.normals /= np.maximum(1e-20, self.areas[:, None])

    def is_material(self, *values):
        return np.isin(self.slots, values)[self.materials]

    def select(self, mask):
        return Source(self.id, self.points, self.faces[mask], self.materials[mask], self.sharp[mask],
                      None if self.uv is None else self.uv[mask])

    def components(self):
        """Exact indexed connectivity. Do not bridge reveals, seams or courtyards."""
        root = np.arange(len(self.points), dtype=np.int32)
        a, b = self.faces[:, :2].ravel(), self.faces[:, 1:].ravel()
        while True:
            left, right = root[a], root[b]
            if np.array_equal(left, right):
                break
            np.minimum.at(root, np.maximum(left, right), np.minimum(left, right))
            root = root[root]
        _, self.first, self.part, self.count = np.unique(
            root[self.faces[:, 0]], return_index=True, return_inverse=True, return_counts=True)
        self.part = self.part.ravel()
        self.low = np.full((len(self.first), 3), np.inf, np.float32)
        self.high = -self.low.copy()
        np.minimum.at(self.low, self.part, self.xyz.min(1))
        np.maximum.at(self.high, self.part, self.xyz.max(1))
        self.extent = self.high - self.low
        self.center = (self.high + self.low) * .5
        self.names = self.slots[self.materials[self.first]]
        return self


def load(i):
    with np.load(RAW / f"{i}.npz") as fields:
        return Source(i, **fields)

def axes_to_trs(center, x, y, z):
    """Fit non-sheared transforms, rejecting any change to an end or corner."""
    from scipy.spatial.transform import Rotation
    axes = np.stack([x, y, z], axis=2).astype(float)
    scale = np.linalg.norm(axes, axis=1)
    norm = axes / np.maximum(1e-9, scale[:, None, :])
    flipped = np.linalg.det(norm) < 0
    norm[flipped, :, 2] *= -1
    ok = (np.min(scale, axis=1) > .001) & (np.abs(np.linalg.det(norm) - 1.) < .001)
    norm[~ok] = np.eye(3)
    rotation = Rotation.from_matrix(norm)
    error = (rotation.as_matrix() - norm) * scale[:, None, :]
    ok &= np.max(np.abs(error), axis=(1, 2)) < .0011
    return ok, np.column_stack((center, rotation.as_quat(canonical=True), scale))


def instance_sets(s, available):
    """Recover the source's rectangular solids, planes and lathed components.

    The vertex order and residual tests are both necessary. A box with a
    sloped top, a fan-shaped tile or a skewed jamb remains original geometry.
    """
    # Source vertex ranges are contiguous on the procedural primitives. Check
    # counts and the full reconstructed outline before trusting that order.
    lo = np.full(len(s.first), len(s.points), np.int32)
    hi = np.zeros(len(s.first), np.int32)
    np.minimum.at(lo, s.part, np.min(s.faces, axis=1))
    np.maximum.at(hi, s.part, np.max(s.faces, axis=1))
    size = hi - lo + 1
    single = np.ones(len(s.first), bool)
    np.logical_and.at(single, s.part, s.materials == s.materials[s.first][s.part])
    for n in [2, 12, 16, 20, 24, 28, 32, 36, 44, 52, 60, 68, 76, 92, 124]:
        parts = np.flatnonzero(available & (s.count == n) & single & (size == (4 if n == 2 else (n+4)//2)))
        if not len(parts):
            continue
        points = s.points[lo[parts, None] + np.arange(size[parts[0]])].astype(float)
        o = points[:, 0]
        center = points.mean(1)
        if n in (2, 12):
            x = points[:, 1] - o
            z = points[:, 3] - o
            y = np.cross(z, x)
            y /= np.maximum(1e-9, np.linalg.norm(y, axis=1)[:, None])
            a = np.stack([o, o+x, o+x+z, o+z], axis=1)
            if n == 12:
                y = points[:, 4] - o
                a = np.concatenate((a, a + y[:, None]), axis=1)
            template = "box" if n == 12 else "quad"
        else:
            k = (n+4)//4
            # Fit the complete outline of both rings, with the broader cap
            # below. Least squares on all samples avoids drift on long beams
            # due to the digital survey's 32-bit input positions.
            rings = points.reshape(len(points), 2, k, 3)
            centroids = rings.mean(2)
            axis = rings - centroids[:, :, None]
            radii = np.linalg.norm(axis, axis=3).mean(2)
            swap = radii[:, 0]+.0003 < radii[:, 1]
            axis[swap] = axis[swap, ::-1]
            centroids[swap] = centroids[swap, ::-1]
            phi = np.arange(k) * (2*np.pi/k)
            cos, sin = np.cos(phi), np.sin(phi)
            y = centroids[:, 1] - centroids[:, 0]
            second = axis[:, 1].copy()
            first = axis[:, 0]
            for reverse in (np.arange(k)[::-1], (-np.arange(k)) % k):
                reversed_end = axis[:, 1, reverse]
                reorder = np.abs(first-reversed_end).sum((1, 2)) < np.abs(first-second).sum((1, 2))
                second[reorder] = reversed_end[reorder]
            left = np.ones(len(points), bool)
            profiles = [("tube", 1.), ("taper", .81), ("cone", .9), ("cap", .68)]
            for prefix, ratio in profiles:
                if not left.any():
                    break
                # Each profile must match the actual measured radial section.
                ring = (first+ratio*second)/(1+ratio**2)
                x = np.einsum("ijk,j->ik", ring, cos)*(2/k)
                z = np.einsum("ijk,j->ik", ring, sin)*(2/k)
                outline = x[:, None]*cos[None, :, None] + z[:, None]*sin[None, :, None]
                error = np.maximum(np.linalg.norm(outline-first, axis=2).max(1),
                                   np.linalg.norm(ratio*outline-second, axis=2).max(1))
                candidates = np.flatnonzero((error < .0051) & left)
                if not len(candidates):
                    continue
                good, trx = axes_to_trs(center[candidates], x[candidates], y[candidates], z[candidates])
                ids = candidates[good]
                if len(ids):
                    yield prefix + str(k), parts[ids], trx[good]
                    left[ids] = False
            continue
        # Historical sections often reverse the second ring to keep the
        # top cap facing out. Test its actual geometry in either direction.
        if n > 2:
            k = size[parts[0]]//2
            for reverse in (np.arange(k)[::-1], (-np.arange(k)) % k):
                original = points[:, k:]
                reversed_end = original[:, reverse]
                reorder = np.abs(a[:, k:]-reversed_end).sum((1, 2)) < np.abs(a[:, k:]-original).sum((1, 2))
                points[reorder, k:] = reversed_end[reorder]
        mask = np.abs(a - points).max((1, 2)) < .0013
        good, trx = axes_to_trs(center, x, y, z)
        mask &= good
        if mask.any():
            yield template, parts[mask], trx[mask]


def group_for_slot(name):
    """Material classes for projection and batching. Keep authored glass separate."""
    import re
    if name == "axGlaze":
        return "tile"  # Amber ceramic glaze on the academy roofs
    if re.search("玻璃|glaze|^H_(?:rGlass|pane|glass)|镜蓝|点支弧墙|蓝膜", name, re.I):
        return "glass"
    if re.search("^(?:g[0-9]+|院窗[0-9]+)$|窗玻|窗片|窗色", name):
        return "window"
    if re.search("红砖|面砖|条砖|brick|旧砖|灰砖|砖红|H_red", name, re.I):
        return "brick"
    if re.search("瓦|tile|roof|axGrey|H_clay|ac_roof|脊", name, re.I):
        return "tile"
    if re.search("stone|granite|concrete|pavers|石|板[0-9]|墙|H_wall|plaster|cream|^ash$|wall", name, re.I):
        return "masonry"
    if re.search("钢|金属|铝|^steel$|^alum$|bronze|铜|iron", name, re.I):
        return "metal"
    if re.search("灯罩|光带|灯字|暖灯", name):
        return "lit"
    return "pigment"
