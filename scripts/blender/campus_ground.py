"""Bake walkable layers in world metres. Never accept building roofs as terrain."""
from collections import Counter
import numpy as np

from architecture import CACHE, SOURCE, SURVEY, ENTRANCES, load, read
from geometry_ops import (CORE, EAST, WEST, SOUTH, Ground, EXTENT, clip, face_up, floor, frame,
                          rect_planes, valid, aperture)
from routes import bridge, cut_outdoor, entries, station_routes, route_cuts
from surfaces import landscape, road_layers, promenades, ribbon
from staging import Batch, palette


def prepare_land(b):
    land = CACHE / "Terrain.npz"
    if not land.exists():
        t, mat = landscape()
        np.savez(land, t=t, mat=mat)
    terrain = np.load(land)
    t, ix = cut_outdoor(terrain["t"])
    b.collider("S_Terrain", t)
    tmat = terrain["mat"][ix]
    b.faces("S_Terrain", t, np.where((tmat == "lawn")[:, None], [.212, .428, .138],
                                      [.069, .205, .112]), "grass")
    g = Ground(t)
    routes = promenades()
    t, ix = cut_outdoor(routes["t"])
    # Clip dilated silhouettes at the individual sills. A pavement patch may
    # never occlude a lower lobby, descending landing, or a layer underneath.
    for zone in ENTRANCES:
        pos = zone["entrancePosition"]
        f = frame(pos, zone["entranceYaw"])
        t, mapping = aperture(t, f, (-1.81, 1.81, -zone["inside"]-.05, 1.16), .001, 3.25)
        ix = ix[mapping]
    onroad = routes["road"][ix]
    b.collider("S_Roads", t[onroad])
    b.collider("S_Walks", t[~onroad])
    parts = road_layers()
    b.collider("S_Park", parts["Park"])
    b.collider("B_Col_Denggao", parts["Denggao"])

    for n, label, mat in [(4526, "S_Roads", "asphalt"), (2577, "S_Walks", "masonry")]:
        s = load(n)
        # Kerbstones are masonry, not lamps or a third, disconnected floor.
        mask = np.ones(len(s.faces), bool) if n == 4526 else s.is_material("pavers", "pavingLine")
        tri, ids = clip(s.xyz[mask], rect_planes(EXTENT))
        t, ix = cut_outdoor(tri)
        rgb = palette(s.slots)[s.materials[mask][ids[ix]]]
        b.faces(label, t, rgb, mat)
    for n in [2550, 4520]:
        s = load(n)
        k = (s.normals[:, 1] > .75) & (s.xyz[:, :, 1].max(1) <= .055)
        if n == 2550:
            # The ~4 mm paving seams are visual. The continuous granite bed
            # underneath is the player surface.
            t = ribbon(s.xyz[k], .025, .06, 16, .05)
            t[:, :, 1] = 0.
        else:
            t = ribbon(s.xyz[k], .08, .08, 12, .3)
        b.collider("S_Square", t, CORE)
    for n in [5608, 4242, 4392, 4517]:
        s = load(n)
        k = (s.normals[:, 1] > .76) & (s.areas > .05)
        if n in (4517, 4392):
            k &= s.is_material("pavers")
        b.collider("S_Apron", s.xyz[k])

    s = load(5678)
    t = s.xyz[~s.is_material("water") & (s.normals[:, 1] > .85)]
    b.collider("S_Sports", t)
    s = load(5140)
    t = s.xyz[s.is_material("rubber", "体篮", "concrete") & (s.normals[:, 1] > .85)]
    b.collider("S_Stadium", t, CORE)
    s = load(2845)
    k = s.is_material("体篮", "场草淡", "场草浓")
    b.collider("S_Courts", ribbon(s.xyz[k], .055, .02, 36., 1.), CORE)

    # Embankment stairs and bridge landings are sampled at their own height.
    for n in [5108, 5717]:
        s = load(n)
        k = (s.normals[:, 1] > .68) & s.is_material("量水青石", "stone")
        b.collider("S_PeachLakeBank", s.xyz[k], EAST)
    station_routes(b)
    bridge(b, g)
    entries(b, b.ground())


def run():
    batch = Batch("outdoor")
    prepare_land(batch)
    ground = batch.ground()
    counts = Counter()
    coverage = []
    for (owner, name), parts in batch.collision.items():
        counts[name] += sum(map(len, parts))
        if name.startswith("S_"):
            coverage.extend(parts)
    print("Ground layers", counts)
    np.savez(CACHE / "ground.npz", t=ground.tris)
    for v in read(SURVEY / "viewpoints.json"):
        x, y, z = v["position"]
        h = float(ground.at([x, z]))
        print(v["id"], round(h, 3), round(h-y, 3))
    batch.save()


if __name__ == "__main__":
    run()
