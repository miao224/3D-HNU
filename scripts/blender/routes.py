"""Multi-level walk routes that require explicit breaks in the outdoor floor."""
import math
import numpy as np

from architecture import CACHE, ENTRANCES, OWNER, SURVEY, load, read, write
from geometry_ops import (CORE, EAST, SOUTH, aperture, face_up, floor, frame, quad, solid,
                          triangles, valid)
import shapely as sh


# Local +Z descends from the leading nosing of the first 0.15 m tread.
# x=0 bisects the stair/escalator pair. Depths measured to back of landings.
STATIONS = [
    (449, 2, [231.79, -2.98155, -.77], math.pi/2, 3.70, 4.40, 15.45, -.22, 1.09, -.45),
    (508, 3, [336.71, -4.77811, .49], -math.pi/2, 2.53, 5.98, 14.40, -.47, .34, -.17),
    (527, 4, [298.61465, -2.49198, -179.0303], -.014, 3.12, 4.75, 14.07, -.43, 1.48, -.6),
]
FLIGHT = 10.99
DROP = 5.25
RAMP = frame([334.05158, -6.890155, 389.0609], math.pi/2 + .01383)
DECK = -14.8305


def cut_outdoor(tris):
    """Carve the actual station wells across all surface layers including markings."""
    idx = np.arange(len(tris))
    for _, _, p, yaw, w, _, end, *_ in STATIONS:
        tris, mapping = aperture(tris, frame(p, yaw), (-w, w, -.08, end))
        idx = idx[mapping]
    tris, mapping = aperture(tris, RAMP, (-3.75, 3.75, -.015, 21.32))
    return tris, idx[mapping]


def station_routes(batch):
    from surfaces import ribbon
    for n, number, point, yaw, w, top, end, divider, rise_run, rise in STATIONS:
        base, basis = frame(point, yaw)
        s = load(n)
        # The masonry parapets and the canopy are separate from the apron.
        apron = s.xyz[s.is_material("站广场板") & (s.normals[:, 1] > .8)]
        apron = aperture(ribbon(apron, .045, .075, 6., .2), (base, basis), (-w, w, -.08, end))[0]
        batch.collider(f"S_Metro{number}_Apron", apron)
        def put(label, t):
            batch.collider(label + str(number), t @ basis + base)
        ramp = floor(-w, w, 0, FLIGHT, 0, -DROP)
        put("S_Metro", np.concatenate([floor(-w, w, -top, 0), ramp,
            floor(-w, w, FLIGHT, end, -DROP), floor(-w, w, -top-rise_run, -top, rise, 0)]))
        # Close bottom and end on all three sides. No Rapier face across
        # the entrance at the top. Accommodate the original stair railing.
        walls = [solid(-w, w, end-.29, end+.01, -DROP-.25, 3.35)]
        for x in (-w, w):
            walls.append(solid(x-.155, x+.155, -top+.91, end, -DROP-.2, 3.35))
        for x in (divider, (w+divider)*.5):
            walls.append(quad([x, 0, 0], [x, 1.06, 0], [x, 1.06-DROP, FLIGHT], [x, -DROP, FLIGHT]))
        put("B_Col_Station", np.concatenate(walls))
        # A visible, brass-banded closure at the physical terminus.
        for i in range(10):
            left = -w + i * w / 5
            slab = solid(left+.003, left+w/5-.003, end-.305, end-.225, -DROP, -DROP+3.8)
            batch.faces("B_StationFinish", slab @ basis + base, "StationBlue", "pigment")
        for h in (.76, .845, 2.48):
            line = solid(-w, w, end-.32, end-.3, -DROP+h, -DROP+h+.04)
            batch.faces("B_StationFinish", line @ basis + base, "WarmTrim", "pigment")
    lift = load(5107)
    ground = lift.xyz[lift.is_material("站广场板", "站地砖") & (lift.normals[:, 1] > .95)]
    batch.collider("S_MetroLift", ribbon(ground, .04, .065, 4., .16))
    batch.collider("B_Col_Lift", solid(295.18, 298.51, -156.48, -152.5, -3.45, 2.31))

    # West exit #540. Keep asphalt, ramp soffit and bridge garden at their
    # respective levels. An xz-only footprint would seal the whole underpass.
    s = load(540)
    asphalt = s.xyz[s.is_material("asphalt") & (s.normals[:, 1] > .95)]
    batch.collider("S_WestExitRoad", asphalt)
    garden = s.xyz[s.is_material("绿建 · 白墙", "lawn") & (s.normals[:, 1] > .95)]
    batch.collider("S_BridgeGarden", garden)
    sides = np.concatenate([solid(x-.13, x+.13, 0, 21.30, -2.65, 2.94) for x in (-3.71, 3.71)])
    back = solid(-3.76, 3.76, 21.13, 21.32, -2.65, 2.94)
    base, basis = RAMP
    batch.collider("B_Col_WestExit", np.concatenate([sides, back]) @ basis + base)
    batch.faces("B_WestExit", back @ basis + base, "Graphite", "pigment")
    for x in np.arange(-3.5, 3.6, .5):
        band = solid(x, x+.24, 21.11, 21.135, -.95, -.62)
        batch.faces("B_WestExit", band @ basis + base, "StepEdge", "pigment")
    # Concrete soffit follows the measured garden structure, never the road.
    lid = s.xyz[s.is_material("concrete") & (s.normals[:, 1] < -.97) & (s.xyz[:, :, 1].mean(1) > -4.1)]
    batch.collider("B_Col_WestExit", lid)


def bridge(batch, ground):
    """Join mitred plank runs, the pavilion and both shore ramps as one solid."""
    posts = np.array(read(SURVEY / "bridgePosts.json"))
    # Use the outside edge lines. The east branch is widened into the square
    # pavilion floor. This leaves both approaches open between the four posts.
    path = posts[[0, 11, 21, 37, 53, 66, 52, 29, 10]]
    polygon = sh.union_all([sh.Polygon(path).buffer(0), sh.box(730.56, -51.39, 735.04, -46.89)])
    assert polygon.geom_type == "Polygon"
    outline = np.array(polygon.exterior.coords[:-1])
    height = np.full(len(outline), DECK)

    def sheet(xz, h):
        return np.stack((xz[..., 0], h, xz[..., 1]), axis=-1)

    deck = triangles(polygon)
    t = [face_up(sheet(deck, np.full(deck.shape[:2], DECK)))]
    sides = []

    def wall(a, b):
        drop = np.array([0., .16, 0.])
        sides.append(quad(a, b, b-drop, a-drop))

    edge = sheet(outline, height)
    for a, b in zip(edge, np.roll(edge, -1, axis=0)):
        ends = (a[2] < -78 and b[2] < -78) or (a[2] > -26 and b[2] > -26)
        if not ends:
            wall(a, b)
            continue
        north = a[2] < -78
        reach = np.array([.01, 0, -4.16]) if north else np.array([.756, 0, 3.79])
        d, c = a + reach, b + reach
        c[1], d[1] = ground.at(np.array([c, d])[:, [0, 2]]) + .01
        slope = face_up(quad(a, b, c, d))
        batch.faces("B_ShoreRamp", slope, "HoneyOak", "timber")
        t.append(slope)
        for u, v in ((a, d), (d, c), (c, b)):
            wall(u, v)
    top = np.concatenate(t)
    bottom = top[:, ::-1] - np.array([0, .16, 0])
    sides = np.concatenate(sides)
    batch.collider("S_ZigzagDeck", top)
    batch.collider("B_Col_DeckFascia", np.concatenate([bottom, sides]))
    # Close every plank joint visually from below with the same outline.
    batch.faces("B_DeckFascia", np.concatenate([bottom, sides, top-[0, .018, 0]]), "HoneyOak", "timber")
    centers = np.asarray(read(SURVEY / "bridgePlanks.json"))
    support = sh.covers(polygon, sh.points(centers[:, [0, 2]]))
    assert support.all(), centers[~support]


# Inward cut depth and finished sill are surveyed. Run is measured from the
# portal to the foot of the steps in the direction of the outward normal.
RUN = {
    "main_library": 8.4, "south_gym": 14.55, "fulin_hall": 5.7,
    "faculty_office": 5., "north_teaching": 2.6, "central_teaching": 4.7,
    "electrical_hall": 5.9, "business": 4.5, "yifu_hall": 3.9, "civil_eng": 5.,
    "law_school": 5.8, "fifth_canteen": 3.8, "peach_lake_design": 4.,
    "mechanical": 5.9, "organic_chem": 4.4, "dorm_14": 4., "engineering_lab": 3.,
    "green_building": 4.2,
}


def route_cuts(zone):
    inside, outside = zone["inside"], zone["outside"]
    run = RUN[zone["id"]]
    # The smaller interior recess preserves outer frames on oblique walls.
    return [
        ((-1.815, 1.815, -inside-.15, outside+.01), -.045, 3.24),
        ((-2.20, 2.20, .07, run+.10), -6. if zone["id"] == "south_gym" else -2.65, 3.24),
    ]


def trim_door(i, t):
    zone = OWNER.get(i)
    idx = np.arange(len(t))
    if zone:
        basis = frame(zone["entrancePosition"], zone["entranceYaw"])
        for rect, y0, y1 in route_cuts(zone):
            t, mapping = aperture(t, basis, rect, y0, y1)
            idx = idx[mapping]
    return t, idx


def entries(batch, ground):
    rows = []
    for z in ENTRANCES:
        p, r = frame(z["entrancePosition"], z["entranceYaw"])
        owner, key = z["chunkId"], z["id"]
        run = RUN[key]
        toe = p + r[2] * run
        base = float(ground.at(toe[[0, 2]])) - p[1]
        if key == "south_gym":
            base = -5.09
        landing = min(run-.85, max(1.18, z["outside"]+.12))
        if key == "main_library":
            landing = 2.1
        if key == "south_gym":
            landing = 2.35
        assert math.isfinite(base) and abs(base)/(run-landing) < .75, (key, base, run, landing)
        inside = max(2.55, z["inside"]+.3)
        rows.append(dict(id=key, base=base, run=run, landing=landing, inside=inside))
        def visible(t, color="Ashlar", mat="masonry"):
            batch.faces("B_Vestibules", t @ r + p, color, mat, owner)
        def collider(t, name="B_Col_Entrances"):
            batch.collider(name, t @ r + p, owner)

        # Continuous raised landing. Inward apron remains until the active
        # room supplies its own slab. Its bottom is kept off the street.
        width = 2.2
        podium = floor(-width, width, -inside, landing)
        collider(podium, "S_Entrances")
        visible(podium, "Granite")
        # Two jambs outside the complete 3.6 m route plus an overhead lintel.
        # Warm edges and the daylight lettering use a single runtime atlas.
        for sign in (-1, 1):
            x0, x1 = sorted((1.812*sign, 2.115*sign))
            jamb = solid(x0, x1, -.135, .24, -.08, 3.38)
            visible(jamb, "Graphite", "pigment")
            collider(solid(x0, x1, -z["inside"], .24, -.08, 3.38))
            side = solid(x0+.012, x1-.012, -z["inside"], -.125, -.01, 3.25)
            visible(side, "Glass", "glass")
            bar = solid(x0+.025, x1-.025, .241, .269, .065, 3.22)
            visible(bar, "WarmTrim", "lit")
        head = solid(-2.115, 2.115, -z["inside"], .32, 3.225, 3.37)
        visible(head, "Ashlar")
        collider(floor(-1.812, 1.812, -z["inside"], .32, 3.225)[:, ::-1])
        visible(floor(-1.64, 1.64, -.53, 1.04, .012), "StationBlue", "pigment")
        for v in (-.47, .94):
            visible(floor(-1.64, 1.64, v, v+.036, .015), "WarmTrim", "lit")

        # The gym rise is divided into flights around a true level landing.
        profile = [(landing, 0), (run, base)]
        if key == "south_gym":
            profile[1:1] = [(7.75, base*.5), (9.15, base*.5)]
        for (za, ya), (zb, yb) in zip(profile, profile[1:]):
            slope = floor(-width, width, za, zb, ya, yb)
            collider(slope, "S_Entrances")
            steps = max(1, math.ceil(abs(yb-ya)/.16))
            if abs(ya-yb) < .11 or ya < yb:
                visible(slope)
                continue
            for j in range(steps):
                a, b = np.interp([j/steps, (j+1)/steps], [0, 1], [za, zb])
                h, k = np.interp([j/steps, (j+1)/steps], [0, 1], [ya, yb])
                visible(floor(-width, width, a, b, h))
                visible(quad([-width, h, b], [-width, k, b], [width, k, b], [width, h, b]), "Granite")
                visible(floor(-width, width, b-.04, b, h+.004), "StepEdge", "pigment")
            for x in (-width, width):
                skirt = quad([x, ya, za], [x, yb, zb], [x, base-.2, zb], [x, base-.2, za])
                visible(skirt, "Granite")
                collider(skirt)
        if base < -.12:
            for x in (-width, width):
                face = quad([x, 0, -.06], [x, 0, landing], [x, base-.2, landing], [x, base-.2, -.06])
                visible(face, "Granite")
                collider(face)
        print("Entry", key, "rise", round(-base, 3), "run", run)
    write(CACHE / "approaches.json", rows)
