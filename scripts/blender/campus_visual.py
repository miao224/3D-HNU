"""V4 static shell compiler. Keep authored components together at every scale."""
from collections import Counter
from pathlib import Path

import numpy as np

from architecture import (CACHE, SOURCE, OWNER, ENTRANCES, PALETTE, SURVEY, load, read, write,
                          group_for_slot, instance_sets)
from staging import Batch, palette
from planting import planting
from geometry_ops import (CORE, WEST, EAST, SOUTH, CHUNKS, EXTENT, aperture, clip, chunks, frame,
                          rect_planes, valid)
from routes import trim_door, route_cuts, RUN

# Complete systems replaced by the matched kit, or handled as layered surfaces.
SPECIAL = {4122, 4526, 2577, 4528, 5137, 2911, 5133, 2164, 5679, 4118, 2712}
# Do not reduce a protected monument's sculpture, any inscription or plaque,
# portal jamb, basketball line, or arch into unrelated fragments.
INTACT = {5713, 5714, 5690, 2932, 2551, 5510, 5610, 4527, 2566, 2845, 5140, 5136}


def placement(i, s):
    if i in OWNER:
        return OWNER[i]["chunkId"]
    if s.group in ("B_Stadium", "B_Gym", "B_Zibei", "B_Library", "B_RedHall", "B_Office",
                   "B_Monument", "B_Fulin", "S_Square", "F_Parterre", "F_Cedars", "B_Metro2",
                   "B_Metro4", "B_MetroLift"):
        return CORE
    if s.group in ("B_OldLibrary", "B_Hall"):
        return WEST
    if s.group.startswith(("S_Peach", "S_Water_Peach", "B_PeachLake")):
        return EAST
    if i in (508, 4516, 2941, 4517, 5144, 5678):
        return None
    x0, _, z0, x1, _, z1 = SOURCE[i]["bounds"]
    return chunks(.5*(x0+x1), .5*(z0+z1))


def prep(i):
    s = load(i)
    k = np.ones(len(s.faces), bool)
    if i == 4516:
        k &= s.is_material("chalk", "amber")
    if i == 2845:
        # Keep every authored key, arc, lane, stripe, kick-off circle and
        # penalty line. Hoops, goals and their netting are instanced in Three.
        k &= s.is_material("体篮", "体区", "体标", "场草淡", "场草浓")
    if i == 5140:
        k &= ~s.is_material("white", "steel", "alum", "chalk") | (s.xyz[:, :, 1].max(1) < 0)
    if i in (451, 452, 2912, 2913):
        k &= ~s.is_material("场线", "网架")
    if i == 2110:
        k &= ~s.is_material("亭北 · 深青栏杆", "亭北 · 栏杆边缘")
    if i == 4517:
        # Keep the paving. The old orphaned horizontal counters were from
        # a different, omitted street installation.
        k &= s.is_material("pavers") | (s.xyz[:, :, 0].mean(1) > -30)
    if i == 5678:
        local = s.xyz.mean(1)
        # Render the authored pitch and courts once, above the coarse CSG
        # grading surface. That avoids two coplanar sets of markings.
        k &= ~((local[:, 0] > 110) & (local[:, 0] < 269) &
               (local[:, 2] > -184) & (local[:, 2] < -5))
    if i == 5144:
        k &= ~s.is_material("登七 · 暖灯")
    if not k.all():
        s = s.select(k)
    if not len(s.faces):
        return None
    s.components()
    if i == 4516:
        # The chalk heads are a separate source component. Remove the exact
        # surveyed set before profile instancing, leaving every other chalk
        # marking intact.
        heads = np.asarray([row[1] for row in read(SURVEY / "orphan_lights.json")])
        # Match after material filtering by surveyed world-space component
        # centres. The source component numbering is not stable under select().
        distance = np.linalg.norm(s.center[:, None, [0, 2]] - heads[None, :, [0, 2]], axis=2)
        keep = distance.min(1) > .06
    else:
        keep = np.ones(len(s.first), bool)
    keep &= ((s.high[:, 0] >= -950) & (s.low[:, 0] <= 1020) &
            (s.high[:, 2] >= -470) & (s.low[:, 2] <= 440))
    if i in (2550, 4520):
        # Only top faces are exposed on the inset flagstones. Their enclosed
        # foundation is continuous underneath rather than per-tile masonry.
        tiles = np.char.startswith(s.names, "板") & (s.count == 12)
        mask = ~tiles[s.part] | (s.normals[:, 1] > 0)
        s = s.select(mask & keep[s.part]).components()
        keep = np.ones(len(s.count), bool)
    if i == 5610:
        # Retain the full timber walk, pavilion, caps, rails beneath the deck,
        # piers and upturned eaves. Both side rails are shared render/physics
        # records. Omit the old rail that closed the pavilion entrance.
        keep &= ~((s.center[:, 1] > -14.81) & (s.center[:, 1] < -13.68) &
                  (s.extent[:, 1] < 1.5))
        keep &= ~((s.extent[:, 1] > .2) & ((s.center[:, 2] < -78.95) | (s.center[:, 2] > -24.85)))
    if i in (1755, 2902, 5131):
        # Complete connected hedge and cedar crowns remain. Sub-leaf cards
        # inside those shells are replaced by the botanical surface texture.
        if i == 1755:
            keep &= ~((s.count == 2) & np.char.startswith(s.names, "H_bush"))
        elif i == 5131:
            keep &= s.count != 6
        else:
            keep &= (s.count != 2) | ~np.char.startswith(s.names, "叶")
    if i == 1764:
        # The source roof has a full continuous clay base and overlapping
        # hooked field tiles. Batch each repeating row using the tile PBR map,
        # preserving the original eave rims, sloped seams and hip ridges.
        keep &= s.count != 4
    if i == 5455:
        # Bank stones remain continuous. Avoid rendering buried duplicate
        # pebble layers entirely below the measured waterline.
        keep &= s.high[:, 1] >= -15.67
    return s, keep


def paint_for(s, slots):
    rgb = palette(slots)
    # Source fields are linear-light values. The PBR packer converts image
    # textures only. Don't gamma-encode a second time in a vertex colour.
    if s.id == 2845:
        for slot, color in {"体篮": [.145, .369, .34], "体区": [.445, .169, .112],
                            "场草淡": [.18, .46, .115], "场草浓": [.126, .352, .083],
                            "体标": [.967, .964, .86]}.items():
            rgb[slots == slot] = color
    if s.id == 5140:
        rgb[slots == "体篮"] = [.418, .136, .095]
        rgb[slots == "rubber"] = [.544, .149, .095]
        rgb[slots == "体标"] = [.96, .95, .88]
    return rgb


def material(s):
    tags = np.array([group_for_slot(k) for k in s.slots], dtype="U16")
    if s.id in (4516, 2845, 5140, 5136):
        tags[:] = "pigment"
    if s.id == 5678:
        tags[s.slots == "water"] = "water"
    if s.id == 4530:
        tags[:] = "water"
    if s.id == 5610:
        tags[np.isin(s.slots, ["栈木", "栈木阴", "栈木浅"])] = "timber"
    return tags


def trim(s, data, idx):
    if s.id in OWNER:
        data, take = trim_door(s.id, data)
        idx = idx[take]
    return data, idx


def noninstanced(s, active):
    """Map the real portal AABB to local support. Exact clipping follows below."""
    if s.id not in OWNER:
        return
    z = OWNER[s.id]
    p, r = frame(z["entrancePosition"], z["entranceYaw"])
    here = (s.center-p) @ r.T
    half = s.extent @ np.abs(r).T * .5
    for rect, y0, y1 in route_cuts(z):
        box_min, box_max = [rect[0], y0, rect[2]], [rect[1], y1, rect[3]]
        touch = np.all(here+half >= box_min, axis=1) & np.all(here-half <= box_max, axis=1)
        active[touch] = False


def surface_name(s, mat, chunk):
    if mat == "water":
        return "S_Water"
    if mat in ("window", "glass"):
        return "B_Windows_Glow" if mat == "window" else "B_Glazing"
    if mat == "lit":
        return "D_Glow"
    if s.group.startswith("D_Signs") or s.id in (4527, 5690):
        return "D_Signs"
    if s.id in (2845, 5140, 5136, 5678):
        return "S_Stadium"
    if mat == "pigment":
        if s.id in (5713, 5714, 5510, 2551, 5536):
            return "B_Monument"
        if s.group.startswith("F_"):
            return "F_Planting"
    if mat == "masonry" and chunk == CORE and s.id in (2930, 2932, 2933, 2934, 2940):
        return "B_Fulin"
    return "B_" + mat.title()


def emit(batch, i):
    prep_result = prep(i)
    if prep_result is None:
        return {}
    s, keep = prep_result
    owner = placement(i, s)
    colors = paint_for(s, s.slots)
    mats = material(s)
    live = keep.copy()
    active = keep.copy()
    if i in INTACT or s.group.startswith("D_Signs"):
        active[:] = False
    # Keep large building surfaces directly UV-mapped. Instance the many
    # repeated mouldings, eaves, rafters, panes and window returns.
    tags = mats[s.materials[s.first]]
    active &= ~np.isin(tags, ("glass", "lit"))
    # Repeated stone wall panels get their own textured, metre-projected
    # instancer. Wall openings are clipped on ordinary geometry above.
    panels = (s.extent.max(1) > 4.8) & (tags == "masonry") & (s.count == 12)
    active &= ~((s.extent.max(1) > 4.8) & np.isin(tags, ("brick", "masonry", "tile")) & ~panels)
    if i == 5510:
        active[:] = keep
    if i == 5610:
        active &= s.names == "钉铜"
    noninstanced(s, active)
    repeated = 0
    for key, ids, trx in planting(s, active):
        assert owner
        shade = colors[s.materials[s.first[ids]]]
        batch.repeated(owner, "B_Profiles" if key == "shore" else "F_Shoots", key,
                       np.column_stack((trx, shade)))
        live[ids] = False
        active[ids] = False
        repeated += len(ids)
    if active.any():
        for key, ids, trx in instance_sets(s, active):
            # Low-frequency moulds share the closest full radial profile.
            # Never substitute a bounding box for a circular column.
            if key not in ("box", "quad", "tube5", "tube6", "tube7", "tube8", "tube9", "tube10",
                           "tube12", "taper6", "taper7", "taper8", "taper10") and not (
                    owner == WEST and key in ("tube14", "tube16", "tube18", "tube20", "cone10",
                                               "cap10", "taper5", "taper14", "taper12", "cap14",
                                               "cone12", "cone14", "cone18", "cap18")):
                continue
            if key == "quad" and i in (2550, 4520):
                continue
            shade = colors[s.materials[s.first[ids]]]
            values = np.column_stack((trx, shade))
            if key == "box" and owner and panels[ids].any():
                is_panel = panels[ids]
                batch.repeated(owner, "B_Profiles", "stoneBox", values[is_panel])
                values = values[~is_panel]
            if owner:
                batch.repeated(owner, "B_Profiles", key, values)
            else:
                x, z = values[:, 0], values[:, 2]
                for chunk, on in [(WEST, x < -90), (CORE, (x >= -90) & (x < 330) & (z < 190)),
                                  (EAST, (x >= 330) & (z < 190)), (SOUTH, (x >= -90) & (z >= 190))]:
                    batch.repeated(chunk, "B_Profiles", key, values[on])
            live[ids] = False
            repeated += len(ids)
    idx = np.flatnonzero(live[s.part])
    data, indices = trim(s, s.xyz[idx], idx)
    slots = s.materials[indices]
    assigned = mats[slots]
    # Narrow solid trim uses its authored pigment. UV project complete
    # masonry faces and field tiles only, never a UV sliver on a moulding.
    small = s.extent[s.part[indices]].max(1) < 1.35
    assigned[small & np.isin(assigned, ("masonry", "brick", "tile"))] = "pigment"
    if i in (2845, 5140):
        # Metered depth separation for the source's hairline court decals.
        # Sorted in the order courts, painted keys, then regulation lines.
        data = data.copy()
        h = {"体篮": -.024 if i == 5140 else .002, "体区": .009, "体标": .022, "体黄": .021}
        for name, offset in h.items():
            data[s.slots[slots] == name, :, 1] += offset
    for mat in np.unique(assigned):
        on = assigned == mat
        name = surface_name(s, mat, owner)
        batch.faces(name, data[on], colors[slots[on]], str(mat), owner)
    return dict(id=i, group=s.group, raw=len(s.faces), preserved=int(s.count[keep].sum()),
                instances=repeated, emitted=len(data))


def build():
    b = Batch("shells")
    log = []
    for i, item in SOURCE.items():
        if i in SPECIAL or item["name"].startswith("泻水与瓦当"):
            continue
        record = emit(b, i)
        if record:
            log.append(record)
    totals = Counter()
    for item in log:
        totals[item["group"]] += item["emitted"]
    print("Shell counts", totals)
    write(CACHE / "architecture.json", log)
    b.save()


if __name__ == "__main__":
    build()
