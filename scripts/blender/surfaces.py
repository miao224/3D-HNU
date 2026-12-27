"""Rebuild the common campus TIN and individually accessible outdoor layers."""
import math
from collections import defaultdict
from functools import lru_cache

import numpy as np
import shapely as sh
from scipy.interpolate import LinearNDInterpolator
from scipy.spatial import Delaunay, cKDTree

from architecture import CACHE, SURVEY, SOURCE, ENTRANCES, load, read, write
from geometry_ops import (CHUNKS, CORE, EAST, SOUTH, WEST, EXTENT, Ground, aperture, clip,
                          face_up, floor, frame, partition, quad, rect_planes, solid, triangles, valid)


def refine(samples, seed, tolerance, budget):
    """Refit the entire relief, inserting the worst residual per common triangle.

    No independent near/far reduction. Every inserted XZ retains the original
    elevation. Rim samples and shared border profiles cannot move or disappear.
    """
    chosen = np.asarray(seed, bool)
    points = samples[:, [0, 2]]
    while True:
        fit = Delaunay(points[chosen])
        values = samples[chosen, 1]
        interp = LinearNDInterpolator(fit, values)
        error = np.abs(interp(points) - samples[:, 1])
        error[chosen] = 0
        cand = np.flatnonzero(error > tolerance)
        if not len(cand) or chosen.sum() >= budget:
            break
        order = cand[np.argsort(-error[cand] / tolerance[cand])]
        ids = fit.find_simplex(points[order])
        first = np.unique(ids, return_index=True)[1]
        chosen[order[np.sort(first)[:budget - chosen.sum()]]] = True
    tri = face_up(samples[chosen][fit.simplices])
    print("TIN vertices", chosen.sum(), "source residuals", np.percentile(error, [50, 95, 99, 100]).round(3))
    return tri


@lru_cache
def landscape():
    s = load(4122)
    x, y, z = s.points.T
    on = (x > -970) & (x < 1040) & (z > -490) & (z < 460)
    t = s.points[on].astype(float)
    # The grid has nonuniform spacing, and cut edges around metro entrances.
    # Preserve true source heights along every shared plane before reduction.
    source = LinearNDInterpolator(t[:, [0, 2]], t[:, 1])
    lines = []
    for a, b in [(np.arange(-950, 1020, 15), v) for v in (-470, 190, 440)] + [
        (u, np.arange(-470, 440, 15)) for u in (-950, -260.762, -90, 330, 1020)
    ] + [(1020, 440)]:
        lines.append(np.column_stack(np.broadcast_arrays(a, source(a, b), b)))
    borders = np.unique(np.concatenate(lines), axis=0)
    inner = t[(t[:, 0] > -950) & (t[:, 0] < 1020) & (t[:, 2] > -470) & (t[:, 2] < 440)]
    inner = inner[np.unique(inner[:, [0, 2]], axis=0, return_index=True)[1]]
    points = np.vstack([borders, inner])
    x, _, z = points.T
    key = cKDTree(points[:, [0, 2]])
    seed = np.arange(len(points)) < len(borders)
    xseed, zseed = np.mgrid[-950:1020:46, -470:440:46]
    seed[key.query(np.column_stack((xseed.ravel(), zseed.ravel())))[1]] = True
    # Keep the approach grades, island contours and full western seam profile.
    for t in read(SURVEY / "viewpoints.json") + ENTRANCES:
        p = t.get("position", t.get("entrancePosition"))
        seed[key.query_ball_point([p[0], p[2]], 9)] = True
    seed |= (abs(x + 260.762) < 1) | ((x > 727) & (x < 744) & (z > -93) & (z < -14))
    tolerance = np.where(x < -420, .98, np.where(x < -290, .45, .125))
    tolerance[(x > 685) & (z < -20)] = .32
    tolerance[abs(x + 260.762) < 12] = .11
    tri = refine(points, seed, tolerance, 7600)
    # Classification is independent of topology. Retain the eastern lawn at
    # the riverside arch instead of painting a second mountain there.
    nearest = cKDTree(s.xyz[:, :, [0, 2]].mean(1)).query(tri[:, :, [0, 2]].mean(1))[1]
    mat = s.materials[nearest].copy()
    mat[tri[:, :, 0].mean(1) > 890] = s.slots.tolist().index("lawn")
    return tri, s.slots[mat]


def ribbon(t, tolerance=.18, close=.08, segment=15, min_area=1.):
    """Reconstruct a pavement layer by union, never a hull of its components.

    Preserve courtyard holes and intersections. Bound long diagonals along
    curves before interpolating the original local grade on the remaining rim.
    """
    area = sh.union_all(sh.polygons(t[:, :, [0, 2]]), grid_size=.025)
    if close:
        area = area.buffer(close, quad_segs=1, join_style="mitre").buffer(
            -close, quad_segs=1, join_style="mitre")
    outline = area.simplify(tolerance, preserve_topology=False)
    pieces = []
    for p in sh.get_parts(outline):
        if p.area < min_area:
            continue
        rings = [r for r in p.interiors if sh.Polygon(r).area > min_area]
        pieces.append(sh.Polygon(p.exterior, rings))
    plane = sh.segmentize(np.asarray(pieces), segment)
    xz = triangles(plane).reshape(-1, 2)
    sample = Ground(t)
    y = sample.at(xz)
    out = ~np.isfinite(y)
    if out.any():
        pts = t.reshape(-1, 3)
        # Interpolate the nearest original edge at points rounded by the
        # polygon union instead of snapping them to an unrelated road level.
        index = sample.index.nearest(sh.points(xz[out]))
        nearest = sh.shortest_line(sample.index.geometries[index], sh.points(xz[out]))
        loc = sh.get_coordinates(sh.get_point(nearest, 0))
        dx, dz = (loc - sample.a[index][:, [0, 2]]).T
        u = (dx * sample.c[index, 2] - dz * sample.c[index, 0]) / sample.det[index]
        v = (dz * sample.b[index, 0] - dx * sample.b[index, 2]) / sample.det[index]
        y[out] = sample.a[index, 1] + u * sample.b[index, 1] + v * sample.c[index, 1]
    return face_up(np.column_stack((xz[:, 0], y, xz[:, 1])).reshape(-1, 3, 3))


def road_layers():
    layers = {}
    for n, label, mask, args in [
        (4526, "Roads", (), (.2, .12, 15, 1.)),
        (2577, "Walks", ("pavers",), (.27, .27, 16, 2.)),
        (2941, "Park", ("stonewalk", "paving"), (.18, .14, 12, 1.)),
        (5144, "Denggao", ("登七 · 灰沥青", *[f"登七 · 石砖铺地{i}" for i in range(5)]),
         (.15, .16, 8, 1.)),
    ]:
        file = CACHE / (label + ".npz")
        if not file.exists():
            s = load(n)
            ok = (s.normals[:, 1] > .58) & (s.areas > .001)
            if mask:
                ok &= s.is_material(*mask)
            t, _ = clip(s.xyz[ok], rect_planes((-956, 1026, -476, 446)))
            t = ribbon(t[valid(t)], *args)
            np.savez(file, t=t)
        layers[label] = np.load(file)["t"]
    return layers


def promenades():
    file = CACHE / "promenades.npz"
    if not file.exists():
        layers = road_layers()
        strip = np.concatenate((layers["Roads"], layers["Walks"]))
        t = ribbon(strip, .62, .64, 26., 6.)
        # Centre-sample material only after building a single connected ribbon.
        at = Ground(layers["Roads"]).at(t[:, :, [0, 2]].mean(1))
        np.savez(file, t=t, road=np.isfinite(at))
    return np.load(file)


if __name__ == "__main__":
    t, mat = landscape()
    np.savez(CACHE / "Terrain.npz", t=t, mat=mat)
    g = Ground(t)
    for label, tris in {**road_layers(), "combined": promenades()["t"]}.items():
        p = tris.mean(1)
        h = p[:, 1] - g.at(p[:, [0, 2]])
        print(label, len(p), np.nanpercentile(h, [0, 1, 10, 50, 95, 99, 100]).round(3))
