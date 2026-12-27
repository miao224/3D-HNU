"""Instanced DigitalHNU groundcover, foliage and shoreline stone templates."""
import numpy as np
from architecture import load

# Source, connected-component polygon count, material selector. Sample one
# complete authored profile per family, including the uneven cedar tips.
FAMILIES = {
    "shore": (5455, 100, None),
    "cedar": (5131, 26, None),
    "topiary": (2902, 5, None),
    "sedge": (5683, 2, "遗址 · 端"),
    "leaf": (2843, 2, "V_香樟叶2"),
}


def prototype(family):
    i, n, material = FAMILIES[family]
    s = load(i).components()
    k = (s.count == n) & (s.extent.min(1) > .004)
    if material is not None:
        k &= s.names == material
    # Choose a representative shape with near-median proportions.
    ids = np.flatnonzero(k)
    e = s.extent[ids]
    median = np.median(e, 0)
    u = ids[np.argmin(np.sum(np.abs(e/median - 1.), axis=1))]
    return (s.xyz[s.part == u] - s.center[u])/s.extent[u]


def planting(s, available):
    """Use the exact position, measured extents and pigment of every piece."""
    families = {}
    for tag, (i, n, _) in FAMILIES.items():
        if i == s.id and tag != "leaf":
            families[tag] = available & (s.count == n)
    if s.id in (2843, 4393, 5703, 24, 5514, 5515, 5706, 4403, 2809, 817, 5445, 797):
        names = ("V_香樟叶", "修球", "杏秋", "杏黄", "杏熟", "杏青", "杏暗", "hedge",
                 "pine", "summer", "场叶", "花叶", "axGarden", "axLime", "红檵木")
        leaf = np.array([k.startswith(names) for k in s.names])
        families["leaf"] = available & (s.count == 2) & (s.extent.max(1) < 1.) & leaf
    for tag, mask in families.items():
        ids = np.flatnonzero(mask & (s.extent.min(1) > .002))
        if not len(ids):
            continue
        # Cardinal variation preserves each individual bounding box.
        quarter = (ids * 11 + 1) % 4
        angle = quarter * (np.pi/4)
        q = np.zeros((len(ids), 4))
        q[:, 1], q[:, 3] = np.sin(angle), np.cos(angle)
        scale = s.extent[ids].copy()
        swap = (quarter % 2) != 0
        scale[swap] = scale[swap, ::-1]
        yield tag, ids, np.column_stack((s.center[ids], q, scale))
