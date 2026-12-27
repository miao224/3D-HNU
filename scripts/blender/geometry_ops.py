"""Shared Y-up geometry primitives. All clipping is in double precision."""
from collections import defaultdict
import math

import numpy as np
import shapely as sh

CORE, WEST, EAST, SOUTH = "core_plaza", "yuelu_academy", "peach_lake_east", "south_engineering"
CHUNKS = (CORE, WEST, EAST, SOUTH)
EXTENT = (-950, 1020, -470, 440)
BORDERS = ((0, -260.762), (0, -90.), (0, 330.), (2, 190.))


def chunks(x, z):
    return WEST if x < -90 else SOUTH if z >= 190 else CORE if x < 330 else EAST


def frame(origin, yaw):
    """Return orthonormal rows R, up, N. Positive local z is outside."""
    c, s = math.cos(yaw), math.sin(yaw)
    return np.asarray(origin, float), np.array([[c, 0, -s], [0., 1, 0], [s, 0, c]])


def plane_split(poly, axis, value):
    """Same intersection, including UVs and normals, on both sides of an edge."""
    a, b = [], []
    prev = poly[-1]
    for cur in poly:
        x, y = prev[axis] - value, cur[axis] - value
        if x * y < 0:
            hit = (prev * y - cur * x) / (y - x)
            hit[axis] = value
            a.append(hit)
            b.append(hit)
        if y <= 0:
            a.append(cur)
        if y >= 0:
            b.append(cur)
        prev = cur
    return a, b


def clip(tris, planes, subtract=False):
    """Clip triangle attributes against half spaces, returning original face indices.

    A plane is (axis, value, sign), with sign +1 retaining coordinates >= value.
    For an opening, return only pieces outside the convex intersection.
    """
    n = len(tris)
    inner = np.ones(n, bool)
    possible = np.ones(n, bool)
    for axis, value, sign in planes:
        keep = (tris[:, :, axis] - value) * sign >= 0
        inner &= keep.all(axis=1)
        possible &= keep.any(axis=1)
    initial = np.flatnonzero(~possible if subtract else inner)
    pieces, indices = [], []

    def fan(poly, i):
        for j in range(1, len(poly) - 1):
            pieces.append([poly[0], poly[j], poly[j + 1]])
            indices.append(i)

    for i in np.flatnonzero(possible & ~inner):
        poly = list(tris[i].astype(float))
        for axis, value, sign in planes:
            lo, hi = plane_split(poly, axis, value)
            poly, other = (hi, lo) if sign > 0 else (lo, hi)
            if subtract and not all(v[axis] == value for v in other):
                fan(other, i)
            if len(poly) < 3:
                break
        if not subtract:
            fan(poly, i)
    if not indices:
        return tris[initial], initial
    return np.concatenate((tris[initial], pieces)), np.concatenate((initial, indices))


def rect_planes(bounds):
    x0, x1, z0, z1 = bounds
    return [(0, x0, 1), (0, x1, -1), (2, z0, 1), (2, z1, -1)]


def aperture(tris, basis, bounds, y_min=-np.inf, y_max=np.inf):
    """Subtract an oriented box. Never carve using an axis-aligned world envelope."""
    origin, rotation = basis
    local = np.empty(tris.shape, dtype=np.float64)
    local[:, :, :3] = (tris[:, :, :3] - origin) @ rotation.T
    local[:, :, 3:] = tris[:, :, 3:]
    planes = rect_planes(bounds)
    if np.isfinite(y_min):
        planes.append((1, y_min, 1))
    if np.isfinite(y_max):
        planes.append((1, y_max, -1))
    clipped, idx = clip(local, planes, True)
    clipped[:, :, :3] = clipped[:, :, :3] @ rotation + origin
    return clipped, idx


def partition(tris):
    """Intersect once, then feed both neighbours the same loop. No centre voting."""
    data, indices = clip(tris, rect_planes(EXTENT))
    for axis, value in BORDERS:
        cross = (data[:, :, axis].min(1) < value) & (data[:, :, axis].max(1) > value)
        if not cross.any():
            continue
        a, ai = clip(data[cross], [(axis, value, -1)])
        b, bi = clip(data[cross], [(axis, value, 1)])
        data = np.concatenate((data[~cross], a, b))
        indices = np.concatenate((indices[~cross], indices[cross][ai], indices[cross][bi]))
    x, _, z = data[:, :, :3].mean(1).T
    for chunk, mask in [(WEST, x < -90), (CORE, (x >= -90) & (x < 330) & (z < 190)),
                        (EAST, (x >= 330) & (z < 190)), (SOUTH, (x >= -90) & (z >= 190))]:
        if mask.any():
            yield chunk, data[mask], indices[mask]


def quad(a, b, c, d):
    return np.array([[a, b, c], [a, c, d]], dtype=float)


def floor(x0, x1, z0, z1, y0=0, y1=None):
    if y1 is None:
        y1 = y0
    return quad([x0, y0, z0], [x0, y1, z1], [x1, y1, z1], [x1, y0, z0])


def solid(x0, x1, z0, z1, y0, y1):
    """Watertight prism with outside winding, min and max heights."""
    b, t = floor(x0, x1, z0, z1, y0), floor(x0, x1, z0, z1, y1)
    b4 = b.reshape(-1, 3)[[0, 1, 2, 5]]
    t4 = t.reshape(-1, 3)[[0, 1, 2, 5]]
    return np.concatenate([t, b[:, ::-1], *(quad(b4[j-1], b4[j], t4[j], t4[j-1]) for j in range(4))])


def face_up(t):
    t = np.array(t, dtype=float)
    rev = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])[:, 1] < 0
    t[rev] = t[rev, ::-1]
    return t


def triangles(geometry):
    parts = sh.get_parts(sh.constrained_delaunay_triangles(geometry))
    return sh.get_coordinates(parts).reshape((-1, 4, 2))[:, :3]


def valid(t):
    p = t[:, :, :3].astype(np.float64)
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    return np.isfinite(p).all((1, 2)) & (np.einsum("ij,ij->i", n, n) > 1.01e-14)


class Ground:
    """Layered outdoor support query used by the extraction and fitting stages."""
    def __init__(self, tris):
        t = tris.astype(np.float64)
        n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        tris = t[np.abs(n[:, 1]) > 1e-7]
        self.tris = tris
        self.index = sh.STRtree(sh.polygons(tris[:, :, [0, 2]]))
        self.a = tris[:, 0]
        self.b = tris[:, 1] - self.a
        self.c = tris[:, 2] - self.a
        self.det = self.b[:, 0] * self.c[:, 2] - self.b[:, 2] * self.c[:, 0]

    def at(self, points, ceiling=np.inf, missing=np.nan):
        points = np.asarray(points, dtype=float)
        shape = points.shape[:-1]
        pts = points.reshape(-1, 2)
        h = np.full(len(pts), -np.inf)
        source, i = self.index.query(sh.points(pts))
        x, z = (pts[source] - self.a[i][:, [0, 2]]).T
        with np.errstate(divide="ignore", invalid="ignore"):
            u = (x * self.c[i, 2] - z * self.c[i, 0]) / self.det[i]
            v = (z * self.b[i, 0] - x * self.b[i, 2]) / self.det[i]
        y = self.a[i, 1] + self.b[i, 1] * u + self.c[i, 1] * v
        limit = np.broadcast_to(ceiling, shape).ravel()[source]
        keep = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1.000001) & (y <= limit)
        np.maximum.at(h, source[keep], y[keep])
        h[~np.isfinite(h)] = missing
        return h.reshape(shape)
