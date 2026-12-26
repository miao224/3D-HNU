"""Lightweight instances using DigitalHNU's point fields, bark and preview crowns."""

from dataclasses import replace

import bpy
import numpy as np

from digitalhnu import COLLECTIONS, geometry, inside, instances
from architecture import components
from webmesh import Batches, reduce_mesh


# Height-matched preview meshes referenced by the original Geometry Nodes switches.
PREVIEWS = {"avenue": "低模树冠", "park": "低模树冠.001", "shrub": "低模树冠.002",
            "forest": "低模树冠.003"}
BARK = {"avenue": "V_麓山香樟_01·木质部", "park": "V_庭院乔木_03·木质部"}
# Adjacent clusters retain the reference's layered silhouettes while breaking up
# the single broad crown at eye level. Entries are in fractions of tree height.
CLUSTERS = [
    (.010, .000, .819, .59), (.207, .037, .631, .60), (-.062, .238, .618, .52),
    (-.193, -.052, .554, .54), (.074, -.178, .530, .52), (.001, .080, .481, .43),
]


def canopy(source):
    """Weld the four rings of the original preview. Omit the hidden internal caps."""
    mask = source.material != 0
    caps = np.flatnonzero(mask & (source.sizes > 4))
    axis = source.centres()[caps, 2]
    mask[caps] = False
    mask[caps[axis.argmin()]] = mask[caps[axis.argmax()]] = True
    crown = source.select(mask)
    pts, ids = np.unique(crown.vertices, axis=0, return_inverse=True)
    crown.vertices = pts
    crown.corners = ids.ravel()[crown.corners]
    part = reduce_mesh(crown, 0)
    part.sharp[:] = False
    return part


def prototype(kind, detailed, variant):
    name = f"F_{kind}_{'near' if detailed else 'far'}_{variant}"
    batches = Batches(np.zeros(3, np.float32))
    source = geometry(PREVIEWS[kind], local=True)
    rng = np.random.default_rng(81 + variant)
    height = source.vertices[:, 2].max()
    crown = canopy(source)
    if detailed:
        # The film trees are 426–932 separate branch tubes. Remove the twigs
        # before decimating, leaving a complete trunk and the five main limbs.
        wood = geometry(BARK[kind], local=True)
        parts = components(wood)
        primary = np.bincount(parts).argsort()[-6:]
        branches = reduce_mesh(wood.select(np.isin(parts, primary)), 142)
        batches.add(name, branches)
        for x, y, z, scale in CLUSTERS:
            verts = crown.vertices.copy()
            verts[:, 2] -= .67 * height
            verts *= scale * rng.uniform(.91, 1.09)
            verts += rng.normal(0, .013 * height, size=verts.shape)
            verts += np.array([x, y, z]) * height
            foliage = replace(crown, vertices=verts)
            batches.add(name, foliage, swatches(kind, variant, .79 + .77 * (z - .55)))
    else:
        if kind == "shrub":
            # The ground cover is rooted directly in the soil. Remove its
            # narrow preview stem and carry the lower leaf ring into the earth.
            crown.vertices[:, 2] = (crown.vertices[:, 2] - height * .42) * 1.53
            crown.vertices += rng.normal(0, .032 * height, size=crown.vertices.shape)
        else:
            stem = reduce_mesh(source.select(source.material == 0), 0)
            stem.vertices[:, 2] -= height * .025
            stem.vertices[:, :2] *= 1.46
            batches.add(name, stem, swatches(kind, variant, 1))
        batches.add(name, crown, swatches(kind, variant, .9))
    batches.bake()
    return bpy.data.objects[name]


def swatches(kind, variant, brightness):
    # Linear colours, from teal in shadow to lime at the tips.
    green = np.array([[.169, .106, .081], [.059, .213, .108], [.172, .472, .096]])
    if variant == 1:
        green[1:] *= [1.38, 1.04, .83]
    if variant == 2:
        green[1:] *= [.72, .83, 1.27]
    if kind == "forest":
        green[1:] *= [.53, .67, .88]
    if kind == "shrub":
        green[1:] *= [1.29, .99, .74]
    green[1:] *= brightness
    return green.astype(np.float32)


def plant(chunk, zone, reference):
    occupied = set()
    prototypes = {}
    count = 0

    def place(kind, detailed, variant, position, yaw, scale):
        key = (kind, detailed, variant)
        if key not in prototypes:
            item = prototype(*key)
            prototypes[key] = item
        else:
            item = prototypes[key].copy()
            bpy.context.collection.objects.link(item)
        item.location = position
        item.rotation_euler.z = float(yaw)
        size = float(scale)
        item.scale = (size, size, size)

    for collection in ("08 植被", *COLLECTIONS["08 植被"][0]):
        for name in COLLECTIONS[collection][1]:
            kind = name.split(" · ")[0]
            if kind not in PREVIEWS:
                continue
            points, sizes, angles = instances(name)
            selected = zone(points, chunk)
            close = (inside(points, (-790, -416, 272, 447)) |
                     inside(points, (292, 470, 223, 317)) | inside(points, (-470, -398, 151, 220)))
            near = (inside(points, (-850, -323, 97, 507)) | inside(points, (249, 490, 206, 352)))
            for i in np.flatnonzero(selected):
                x, y, z = points[i]
                # Clear the walking axes where the film fields scatter trunks
                # across the library forecourt and the hall's west steps.
                u, v, _ = points[i] - reference
                if ((43 < u < 51 and 21 < v < 30) or (-186 < u < -174 and 67 < v < 73)):
                    continue
                detailed = bool(close[i]) and kind in BARK
                spacing = 4 if near[i] else 12
                if kind == "shrub":
                    if not near[i]:
                        continue
                    spacing = 2 if close[i] else 6
                if kind == "forest":
                    spacing = 17
                key = (kind, spacing, int(x // spacing), int(y // spacing))
                if key in occupied:
                    continue
                occupied.add(key)
                variant = int(abs(x*23 + y*31)) % (3 if detailed else 2)
                place(kind, detailed, variant, points[i] - reference, angles[i], sizes[i])
                count += 1
    print(f"Planted {count} source instances with {len(prototypes)} shared meshes", flush=True)
    if chunk == "dongfanghong":
        # Extend the same park specimens along the otherwise bare riverside
        # promenade. Foot elevations sampled on the clipped river bank.
        promenade = [
            (979, 44, -15.70, 1.06), (981, 62, -16.04, 1.2), (986, 39, -15.94, .99),
            (987, 46, -16.17, .94), (989, 64, -16.35, .91), (988, 69, -16.25, 1.17),
            (990, 76, -16.22, .98), (987, 33, -15.68, 1.07), (987, 85, -15.73, 1.21),
        ]
        for i, (x, y, z, size) in enumerate(promenade):
            place("park", True, i % 3, (x, -y, z), i * 1.84, size)
            for k in range(3):
                place("shrub", False, k % 2, (x - 1.5, -y + k - 1, z + .035), k, .84 + .13*k)
