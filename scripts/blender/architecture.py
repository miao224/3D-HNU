"""Preserve architectural panels while simplifying continuous surfaces separately."""

import numpy as np

from webmesh import reduce_mesh


def components(data):
    """Group connected polygons by vertex indices, including interleaved submeshes."""
    root = np.arange(len(data.vertices), dtype=np.int32)
    a = data.corners
    end = np.arange(len(a), dtype=np.int32) + 1
    end[data.starts + data.sizes - 1] = data.starts
    b = a[end]
    while True:
        left, right = root[a], root[b]
        if np.array_equal(left, right):
            break
        np.minimum.at(root, np.maximum(left, right), np.minimum(left, right))
        root = root[root]
    _, parts = np.unique(root[a[data.starts]], return_inverse=True)
    return parts.ravel()


def face_area(data):
    # Newell area vectors. Use doubles for small details in kilometre coordinates.
    p = data.vertices[data.corners].astype(np.float64)
    end = np.arange(len(p)) + 1
    end[data.starts + data.sizes - 1] = data.starts
    area = np.add.reduceat(np.cross(p, p[end]), data.starts, axis=0)
    return np.linalg.norm(area, axis=1) * .5


def panels(data, name, budget):
    """The source builds many walls, doors and windows from independent flats/boxes.

    COLLAPSE across these parts destroys the panels before reducing the small trim.
    Reduce only connected, tessellated roof sheets that way. For the rest retain
    complete original polygons, favouring glazing, mouldings and readable signs.
    """
    if data.tris <= budget:
        yield reduce_mesh(data, 0)
        return
    pieces = components(data)
    counts = np.bincount(pieces)[pieces]
    if name.endswith("相交坡瓦屋面"):
        # Full closed roof and hip ridges under 61,596 overlapping tile ribbons.
        yield reduce_mesh(data.select(counts >= 16), 0)
        return
    if name.endswith("石阶与前庭"):
        # Keep the continuous topiary, without 30,680 disconnected leaf cards.
        yield reduce_mesh(data.select(counts > 1), 0)
        return
    area = face_area(data)
    folded = counts >= 300
    if folded.any():
        roof = data.select(folded)
        size = min(max(1100, budget // 3), max(1400, roof.tris // 6))
        simple = reduce_mesh(roof, size)
        yield simple
        budget = max(1500, budget - len(simple.faces))
    # Keep unified faces of pillars, arches and other low-sided curved solids.
    # Small disconnected trim receives one score per component.
    scores = area.copy()
    round_part = (counts > 6) & (counts < 100)
    mean = np.bincount(pieces, area)[pieces] / counts
    scores[round_part] = np.maximum(area[round_part], mean[round_part] * 1.4)
    slots = np.array(data.slots)
    is_glass = np.array([slot.startswith(("H_glass", "H_pane", "H_rGlass", "院窗", "g0",
                                         "g1", "g2", "g3", "g4", "g5"))
                         and "框" not in slot for slot in slots])
    scores[is_glass[data.material]] *= 8
    if name.startswith(("大门 ·", "G01 ·", "自卑亭 · 单檐")):
        # Single-sided roof backing, glazing and the gold inscription outlines.
        scores[counts <= 2] += 2
    if name.startswith(("H_hall", "H_oldlib")):
        scores[np.isin(slots, ["H_paint", "H_relief"])[data.material]] *= 2.2
    preserve = np.isin(slots, ["H_rGilt", "H_gold", "H_rPlate"])[data.material]
    if name.endswith("西门与东台"):
        # Retain the round wooden lattice windows and relief over the main stairs.
        preserve |= np.isin(slots, ["H_wood", "H_bronze", "H_cobalt", "H_relief", "H_cream"])[data.material]
    # A campus sign is typically thousands of disconnected planar glyph faces.
    # Preserve the entire inscription outside the ornamental detail budget.
    scores[preserve | folded] = -1
    order = np.argsort(-scores)
    cost = (data.sizes[order] - 2).cumsum()
    threshold = scores[order[min(len(order) - 1, np.searchsorted(cost, budget))]]
    # Round down to keep identical rows of frame elements coherent.
    mask = (scores >= max(1e-7, threshold * .985)) | (preserve & ~folded)
    if mask.any():
        yield reduce_mesh(data.select(mask), 0)
