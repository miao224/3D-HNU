"""Drape the original pavement footprints onto the *packed* collision TIN.

Work after the entrance cuts and chunk stitching. Clip every overlap along
the actual intersection of the two planes, including hills crossing roads.
No extra Rapier triangles or per-frame surface queries.
"""
import json
import sys

import numpy as np
import shapely as sh


def higher(tri, plane, other, tie):
    # Clip the competing triangle to the positive half of the height delta.
    delta = other - plane
    d = tri @ delta[:2] + delta[2]
    if np.max(np.abs(d)) < 1e-7:
        return sh.Polygon(tri) if tie else None
    if max(d) <= 0:
        return None
    out = []
    for i in range(3):
        if (d[i] > 0) != (d[i-1] > 0):
            out.append(tri[i] + (tri[i-1]-tri[i]) * (d[i]/(d[i]-d[i-1])))
        if d[i] > 0:
            out.append(tri[i])
    return sh.Polygon(out)


def drape(data):
    # Material boundaries, including kerb stone, take priority over grade.
    strips = []
    used = sh.Polygon()
    for name, colors in data["paint"].items():
        for color, coords in colors.items():
            triangles = sh.polygons(np.asarray(coords).reshape(-1, 3, 2))
            area = sh.union_all(triangles[sh.area(triangles) > 1e-6], grid_size=.001).buffer(0)
            area = sh.difference(area, used, grid_size=.001).buffer(0)
            area = sh.MultiPolygon([p for p in sh.get_parts(area) if p.geom_type == "Polygon"])
            strips.append((name, int(color), area))
            used = sh.union(used, area, grid_size=.001).buffer(0)
    t = np.asarray(data["ground"]).reshape(-1, 3, 3)
    n = np.cross(t[:, 1]-t[:, 0], t[:, 2]-t[:, 0])
    ok = np.abs(n[:, 1]) > 1e-7
    t, n = t[ok], n[ok]
    xz = t[:, :, [0, 2]]
    planes = np.column_stack((-n[:, 0], -n[:, 2], (n*t[:, 0]).sum(1))) / n[:, 1, None]
    polygons = sh.polygons(xz)
    tree = sh.STRtree(polygons)
    live = tree.query(used, predicate="intersects")
    # Carve away only the parts actually hidden by a nearer floor.
    a, b = tree.query(polygons[live], predicate="intersects")
    a = live[a]
    keep = a != b
    a, b = a[keep], b[keep]
    overlaps = sh.area(sh.intersection(polygons[a], polygons[b])) > 1e-9
    for i, j in zip(a[overlaps], b[overlaps]):
        cut = higher(xz[j], planes[i], planes[j], i < j)
        if cut is not None:
            polygons[i] = polygons[i].difference(cut)
    result = {}
    for name, color, area in strips:
        # Spatially index the disconnected islands instead of intersecting a
        # campus-sized multipolygon for each triangle.
        islands = sh.get_parts(area)
        i, j = tree.query(islands, predicate="intersects")
        pieces = sh.intersection(sh.buffer(polygons[j], 0), islands[i], grid_size=.0001)
        pieces, parent = sh.get_parts(sh.constrained_delaunay_triangles(pieces), return_index=True)
        if not len(pieces):
            continue
        points = sh.get_coordinates(pieces).reshape(-1, 4, 2)[:, :3]
        equation = planes[j[parent]]
        height = (points * equation[:, None, :2]).sum(2) + equation[:, 2, None]
        # 6 mm wearing course avoids coplanarity at exposed terrain edges.
        xyz = np.stack((points[:, :, 0], height+.006, points[:, :, 1]), axis=2)
        flip = np.cross(xyz[:, 1]-xyz[:, 0], xyz[:, 2]-xyz[:, 0])[:, 1] < 0
        xyz[flip] = xyz[flip, ::-1]
        # At coincident kerb edges, overlay rounding can create sub-mm
        # slivers which straddle a 20 cm riser after float32 conversion.
        # Reject below the original 1 mm footprint precision.
        edge = points - np.roll(points, 1, axis=1)
        longest = np.linalg.norm(edge, axis=2).max(1)
        twice_area = abs(edge[:, 0, 0]*edge[:, 1, 1] - edge[:, 1, 0]*edge[:, 0, 1])
        keep = twice_area > longest*.00025
        result.setdefault(name, {})[color] = xyz[keep].ravel().tolist()
    return result


def trim_covered(data):
    """Remove only sidewalk fragments buried by the restored stonework."""
    def planes(key):
        t = np.asarray(data[key]).reshape(-1, 3, 3)
        n = np.cross(t[:, 1]-t[:, 0], t[:, 2]-t[:, 0])
        valid = np.abs(n[:, 1]) > 1e-7
        t, n = t[valid], n[valid]
        eq = np.column_stack((-n[:, 0], -n[:, 2], (n*t[:, 0]).sum(1))) / n[:, 1, None]
        return np.flatnonzero(valid), t[:, :, [0, 2]], eq

    ids, walks, grade = planes("walks")
    _, steps, top = planes("steps")
    polygons = sh.polygons(walks)
    tree = sh.STRtree(sh.polygons(steps))
    changes = {}
    for i, j in tree.query(polygons, predicate="intersects").T:
        cut = higher(steps[j], grade[i], top[j], False)
        if cut is None or polygons[i].intersection(cut).area < 1e-8:
            continue
        changes[i] = changes.get(i, polygons[i]).difference(cut)
    result = {}
    for i, area in changes.items():
        pieces = sh.constrained_delaunay_triangles(area)
        pts = sh.get_coordinates(pieces).reshape(-1, 4, 2)[:, :3]
        y = pts @ grade[i, :2] + grade[i, 2]
        xyz = np.stack((pts[:, :, 0], y, pts[:, :, 1]), axis=2)
        up = np.cross(xyz[:, 1]-xyz[:, 0], xyz[:, 2]-xyz[:, 0])[:, 1]
        xyz[up < 0] = xyz[up < 0, ::-1]
        result[int(ids[i])] = xyz[np.abs(up) > 1e-6].reshape(-1, 3).tolist()
    return result


if __name__ == "__main__":
    process = trim_covered if "--trim" in sys.argv else drape
    json.dump(process(json.load(sys.stdin)), sys.stdout)
