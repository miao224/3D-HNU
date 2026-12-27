"""Reconstruct two-sided Rapier wall ribbons from the actual pedestrian section.

The intersection of each original, connected shell with a terrain-following
torso plane preserves openings, even in one large compound collection.
"""
from collections import defaultdict

import numpy as np
import shapely as sh


from architecture import SOURCE, OWNER, ENTRANCES, CACHE, load
from geometry_ops import Ground, chunks, frame
from staging import Batch
from routes import route_cuts


def section(s, ground):
    """Intersect edges once using the same grade at each indexed vertex."""
    upper = s.xyz[:, :, 1].max(1)
    lower = s.xyz[:, :, 1].min(1)
    # Survey the complete section, including sills and fixed glass. Fine
    # fretwork, plants, furniture, road signs and leaves are not walls.
    mask = (upper - lower > .38) & (np.abs(s.normals[:, 1]) < .3)
    mask &= ~s.is_material("hedge", "bark", "summer", "pine", "shadow", "lawn", "站消光", "场线",
                           "网架", "顶檐", "树皮", "叶0", "叶1", "叶2", "叶3", "叶4", "叶5", "叶6")
    if not mask.any():
        return None
    f = s.faces[mask]
    ids, indices = np.unique(f.ravel(), return_inverse=True)
    points = s.points[ids].astype(float)
    foot = ground.at(points[:, [0, 2]])
    dy = (points[:, 1] - foot - 1.05)[indices.reshape(f.shape)]
    use = (dy.max(1) >= 0) & (dy.min(1) < 0)
    if not use.any():
        return None
    edge = dy[use]
    points = s.points[f[use]].astype(float)
    a, b = edge, np.roll(edge, -1, axis=1)
    cross = (a >= 0) != (b >= 0)
    ratio = (a[cross]/(a[cross]-b[cross]))[:, None]
    hits = points[cross]*(1-ratio) + np.roll(points, -1, axis=1)[cross]*ratio
    segments = hits.reshape(-1, 2, 3)
    xz = segments[:, :, [0, 2]]
    keep = np.linalg.norm(xz[:, 0] - xz[:, 1], axis=1) > .002
    if not keep.any():
        return None
    lines = sh.linestrings(np.round(xz[keep], 3))
    # Closed rings are unions of individual solids. Open sheets have a
    # symmetric 12 cm reveal. The fit never joins opposite wings of a court.
    rings = sh.get_parts(sh.polygonize(lines))
    sheets = sh.buffer(lines, .061, cap_style="square", quad_segs=1)
    outlines = np.r_[rings, sheets]
    planar = sh.union_all(sh.make_valid(outlines), grid_size=.003)
    return planar, segments[keep], points[keep]


def outline_bands(footprint, district, academy):
    # Merge only details closer together than the width of a jamb. Maintain
    # the actual gap at arches, open colonnades and entry shoulders.
    dx = .396 if district else .28 if academy else .19
    contour = footprint.buffer(dx, quad_segs=1, join_style="mitre", mitre_limit=1.8).buffer(
        -dx, quad_segs=1, join_style="mitre", mitre_limit=1.8)
    eps = .416 if district else .275 if academy else .21
    for p in sh.get_parts(contour):
        if p.area < (.74 if district else .23 if academy else .15) and p.length < (3.6 if district else 2.2):
            continue
        reduced = p.simplify(eps, preserve_topology=True)
        for i, ring in enumerate([reduced.exterior, *reduced.interiors]):
            if i and sh.Polygon(ring).area < .6:
                continue
            xy = np.asarray(ring.coords)
            if not i and len(xy) <= 6:
                # A narrow pillar/wall needs one ribbon on its long axis.
                # Avoid two coincident Rapier contacts on opposite sides.
                corners = np.asarray(p.minimum_rotated_rectangle.exterior.coords)
                lengths = np.linalg.norm(np.diff(corners, axis=0), axis=1)
                if lengths.min() < .54 and p.area > .68 * lengths.min()*lengths.max():
                    at = np.argmin(lengths[:2])
                    centers = (corners[:-1]+corners[1:])*.5
                    xy = centers[[at, at+2]]
            yield xy


def emit(group, features, batch, ground, owner):
    if not features:
        return 0
    footprints, segments, triangles = zip(*features)
    segments = np.concatenate(segments)
    pts = np.concatenate(triangles)
    midpoint = segments.mean(1)
    top = pts[:, :, 1].max(1)
    base = pts[:, :, 1].min(1)
    footprint = sh.union_all(footprints, grid_size=.003)
    district = "District" in group
    academy = "Academy" in group or "Walls" in group
    outlines = list(outline_bands(footprint, district, academy))
    if not outlines:
        return 0
    # Fit each edge to the nearest original section. Never extrude the
    # building's overall Y range across an open passage or a roof.
    a = np.concatenate([loop[:-1] for loop in outlines])
    b = np.concatenate([loop[1:] for loop in outlines])
    ab = np.stack([a, b], axis=1)
    # Cut once in plan, before the two triangles of each wall are formed.
    # The lintel has its own horizontal contact at the surveyed clear height.
    cutouts = []
    for zone in ENTRANCES:
        if owner != zone["chunkId"]:
            continue
        p, r = frame(zone["entrancePosition"], zone["entranceYaw"])
        off = zone["offset"]
        w = zone["width"]*.5
        rooms = [(-w-off+.1, w-off-.1, -zone["depth"]+.12, -.28)]
        rooms.extend(rect for rect, _, _ in route_cuts(zone))
        for x0, x1, z0, z1 in rooms:
            ring = np.array([[x0, 0, z0], [x0, 0, z1], [x1, 0, z1], [x1, 0, z0]])
            cutouts.append(sh.Polygon((p + ring @ r)[:, [0, 2]]))
    if cutouts:
        paths = sh.get_parts(sh.difference(sh.linestrings(ab), sh.union_all(cutouts)))
        ab = sh.get_coordinates(paths).reshape(-1, 2, 2)
        ab = ab[np.linalg.norm(ab[:, 0] - ab[:, 1], axis=1) > .015]
    if not len(ab):
        return 0
    lines = sh.linestrings(segments[:, :, [0, 2]])
    idx = sh.STRtree(lines).nearest(sh.points(ab.mean(1)))
    foot = ground.at(ab)
    h0 = np.fmin(np.nan_to_num(foot, nan=0.)-.16, base[idx, None])
    h1 = top[idx, None]
    p = np.stack((ab[:, :, 0], h0, ab[:, :, 1]), axis=2)
    q = p.copy()
    q[:, :, 1] = h1
    t = np.stack([p[:, 0], p[:, 1], q[:, 1], q[:, 0]], axis=1)[:, [[0, 1, 2], [0, 2, 3]]]
    t = t.reshape(-1, 3, 3)
    name = "B_Col_" + group[2:]
    batch.collider(name, t, owner)
    return len(t)


def build():
    batch = Batch("walls")
    ground = Ground(np.load(CACHE / "ground.npz")["t"])
    buildings = defaultdict(list)
    stages = CACHE / "sections"
    stages.mkdir(exist_ok=True)
    for i, r in SOURCE.items():
        if r["name"].startswith("泻水与瓦当"):
            continue
        if not r["group"].startswith(("B_", "S_Courtyard")):
            continue
        if i in (449, 508, 527, 5107, 540, 5610, 2110, 5510, 2551, 5144, 5528):
            continue
        if r["group"] == "B_Stadium" and i not in (450, 451, 452, 2912, 2913, 2915, 5140):
            continue
        name = r["group"]
        if name == "B_Monument":
            # The independent safety plinth and screen already have guards.
            continue
        if name == "S_Courtyard":
            name = "B_AcademyCourt"
        if name in ('B_RiversideArch', 'B_SecondGate', 'B_Fulin', 'B_Stadium', 'B_Gym', 'B_Academy', 'B_AcademyCourt'):
            continue
        if "District" in name:
            name = "B_District"
        x1, _, z1, x2, _, z2 = r["bounds"]
        owner = OWNER[i]["chunkId"] if i in OWNER else chunks((x1+x2)*.5, (z1+z2)*.5)
        file = stages / f"{i}.npz"
        if file.exists():
            with np.load(file) as record:
                if "footprint" in record:
                    buildings[owner, name].append((sh.from_wkb(record["footprint"].tobytes()),
                                                   record["segments"], record["triangles"]))
            continue
        s = load(i)
        if name == "B_Stadium":
            s = s.select(s.is_material("场墙", "场座", "cream", "场柜", "旧青", "台阶2", "台阶3"))
            if not len(s.faces):
                continue
        result = section(s, ground)
        if result is not None:
            buildings[owner, name].append(result)
            np.savez(file, footprint=np.frombuffer(result[0].wkb, dtype=np.uint8),
                     segments=result[1], triangles=result[2])
        else:
            np.savez(file)
    for (owner, label), features in buildings.items():
        total = emit(label, features, batch, ground, owner)
        print(owner, label, total)
    batch.save()


if __name__ == "__main__":
    build()
