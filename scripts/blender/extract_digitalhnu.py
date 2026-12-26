"""4-chunk 1:1 South Campus DigitalHNU extractor + low-poly colliders for Blender 5.3.

Exports one chunk (visual GLB + dedicated <14K-tri collider GLB), prop, tree prototype,
or campus tree sample per headless Blender process (peak RAM < 2 GiB).
"""

from pathlib import Path
import argparse
import json
import math
import sys
import time

import bpy
import numpy as np
from mathutils import Matrix

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))

from digitalhnu import (  # noqa: E402
    COLLECTIONS, OBJECTS, PAVEMENT, PLINTH, ROADS, TERRAIN, Geometry, clip_xy, geometry, inside,
    matrix, members, origin, transform,
)
from webmesh import (  # noqa: E402
    Batches, building_hull_collider, clear_material_cache, lettering, reduce_collider, reduce_mesh,
)
from architecture import components, face_area, panels  # noqa: E402


CHUNKS = ("core_plaza", "yuelu_academy", "peach_lake_east", "south_engineering")
PROPS = ("prop_bike", "prop_bench", "prop_stall", "prop_planter")
TREES = ("tree_camphor", "tree_courtyard", "tree_ginkgo", "tree_willow")
SLICES = (*CHUNKS, *PROPS, *TREES, "trees_sample")

CHUNK_WORLD_BOUNDS = {
    "core_plaza":        (-90.0, 330.0, -470.0, 190.0),
    "yuelu_academy":     (-950.0, -90.0, -470.0, 440.0),
    "peach_lake_east":   (330.0, 1020.0, -470.0, 190.0),
    "south_engineering": (-90.0, 1020.0, 190.0, 440.0),
}
GLOBAL_WORLD_BOUNDS = (-950.0, 1020.0, -470.0, 440.0)

WALKS = "人行道 · 缘石 · 建筑入口"
MARKS = "标线 · 分隔栏 · 井盖 · 灯杆"
PARK = "外语公园 · 藤架、坐凳、林间小路与院系门前广场"
FORECOURTS = "树池 · 铺地 · 讲堂转角 · 寄存点"

NORTH, EAST, WEST, SOUTH = math.pi, math.pi / 2, -math.pi / 2, 0.0
# Curated 12 non-protected modern enterable buildings (world x, z, width, depth, yaw, offset).
# Their solid collider hulls are skipped so InteriorStreamer provides exact open-door interiors
# while 100% real DigitalHNU visual facades stay completely intact!
ENTERABLE_CARVES = [
    ("fulin_hall",        114.0,  156.0, 42.0, 50.0, NORTH, -14.0),
    ("main_library",       46.0,  -82.0, 44.0, 48.0, SOUTH,   0.0),
    ("faculty_office",    103.0,   83.0, 40.0, 36.0, WEST,    0.0),
    ("north_teaching",    198.0,   56.0, 56.0, 18.0, NORTH,   0.0),
    ("central_teaching",  198.0,  163.0, 54.0, 20.0, NORTH,   0.0),
    ("electrical_hall",   166.0, -209.0, 52.0, 22.0, SOUTH,   0.0),
    ("business",          126.0,  258.0, 46.0, 34.0, WEST,    0.0),
    ("yifu_hall",         -13.0,  222.0, 54.0, 42.0, NORTH,   8.0),
    ("civil_eng",         276.0,  246.0, 50.0, 32.0, NORTH,   0.0),
    ("law_school",        338.0,   70.0, 48.0, 22.0, NORTH,   0.0),
    ("fifth_canteen",     460.0,   93.0, 34.0, 32.0, WEST,    0.0),
    ("peach_lake_design", 651.0,  -95.0, 36.0, 18.0, WEST,    0.0),
]

# Strict per-batch triangle caps guaranteeing total visual <= 450K and total colliders <= 44K
VISUAL_CAPS = {
    # core_plaza (<= 132K total)
    "S_Terrain_core_plaza": 7000, "S_Roads_core_plaza": 3300, "S_Walks_core_plaza": 4800,
    "S_Square": 8800, "S_Stadium": 7500, "B_Stadium": 4500, "B_Gym": 8200,
    "B_Monument": 7200, "F_Parterre": 2600, "F_Cedars": 1600, "D_PlinthInscription": 1800,
    "B_RedHall": 8800, "D_Signs_RedHall": 2400, "B_Library": 8200, "B_Fulin": 8200, "B_Office": 4800,
    "B_Zibei": 7200, "B_OldLibraryRuins": 2800,
    "B_District_A": 6800, "B_District_B": 7600, "B_District_C": 6200,
    # yuelu_academy (<= 115K total)
    "S_Terrain_yuelu_academy": 7000, "S_Roads_yuelu_academy": 3000, "S_Walks_yuelu_academy": 4000,
    "S_Courtyard": 6200, "B_Academy": 9200, "B_SecondGate": 2400, "D_Signs_Academy": 4000,
    "B_Academy_02": 4800, "B_Academy_03": 5200, "B_Academy_04": 4800,
    "B_Academy_05": 4500, "B_Academy_06": 3400, "B_Walls": 3400,
    "B_Academy_09": 3400, "B_Museum": 3200, "B_Academy_SLZ": 2200,
    "B_Hall": 9200, "B_OldLibrary": 6800, "B_Denggao": 4400,
    # peach_lake_east (<= 100K total)
    "S_Terrain_peach_lake_east": 7500, "S_Roads_peach_lake_east": 3500, "S_Walks_peach_lake_east": 4500,
    "S_Water_PeachLake": 2500, "S_PeachLakeBank": 6500, "B_PeachLakeBridge": 5500,
    "B_PeachLakeArt": 12000, "B_FangMansion": 4500, "B_InnovationPark": 5500,
    "B_RiversideArch": 7500, "B_NameStone": 6500, "D_Calligraphy": 3000,
    "B_Heritage_Qishe": 5000, "B_District_East": 7500,
    # south_engineering (<= 85K total)
    "S_Terrain_south_engineering": 6500, "S_Roads_south_engineering": 3200, "S_Walks_south_engineering": 4000,
    "B_District_D": 15000, "B_District_Eng": 9500, "B_District_Res": 8500,
}

COLLIDER_CAPS = {
    # core_plaza (<= 13K)
    "S_Terrain_core_plaza": 2200, "S_Roads_core_plaza": 2400, "S_Walks_core_plaza": 1200,
    "S_Square": 2000, "S_Stadium": 1200, "S_Paths_core_plaza": 450,
    "B_Col_District": 1400, "B_Col_Monument": 240, "B_Col_RedHall": 240,
    "B_Col_Library": 200, "B_Col_Fulin": 200, "B_Col_Office": 180,
    "B_Col_Zibei": 200, "B_Col_Gym": 220, "B_Col_Stadium": 300, "B_Col_OldLibraryRuins": 140,
    # yuelu_academy (<= 9.5K)
    "S_Terrain_yuelu_academy": 1800, "S_Roads_yuelu_academy": 1600, "S_Walks_yuelu_academy": 900,
    "S_Courtyard": 1400, "S_Paths_yuelu_academy": 300,
    "B_Col_Academy": 450, "B_Col_Hall": 260, "B_Col_OldLibrary": 220, "B_Col_Denggao": 300,
    "B_Col_Walls": 300, "B_Col_Museum": 120,
    # peach_lake_east (<= 9.5K)
    "S_Terrain_peach_lake_east": 1800, "S_Roads_peach_lake_east": 1800, "S_Walks_peach_lake_east": 900,
    "S_PeachLakeBank": 1200, "S_Paths_peach_lake_east": 300,
    "B_Col_PeachLakeBridge": 280, "B_Col_PeachLakeArt": 260, "B_Col_FangMansion": 140,
    "B_Col_InnovationPark": 160, "B_Col_RiversideArch": 200, "B_Col_NameStone": 180,
    "B_Col_Heritage_Qishe": 160,
    # south_engineering (<= 9.0K)
    "S_Terrain_south_engineering": 1800, "S_Roads_south_engineering": 1800, "S_Walks_south_engineering": 900,
    "S_Paths_south_engineering": 300,
}


def world_to_dhnu_bounds(wb, ref):
    wx1, wx2, wz1, wz2 = wb
    return (wx1 + float(ref[0]), wx2 + float(ref[0]), float(ref[1]) - wz2, float(ref[1]) - wz1)


def zone(points, chunk, ref):
    wx = points[:, 0] - ref[0]
    wz = ref[1] - points[:, 1]
    in_global = (wx >= -950.0) & (wx <= 1020.0) & (wz >= -470.0) & (wz <= 440.0)
    if chunk == "yuelu_academy":
        return in_global & (wx < -90.0)
    if chunk == "core_plaza":
        return in_global & (wx >= -90.0) & (wx < 330.0) & (wz < 190.0)
    if chunk == "peach_lake_east":
        return in_global & (wx >= 330.0) & (wz < 190.0)
    if chunk == "south_engineering":
        return in_global & (wx >= -90.0) & (wz >= 190.0)
    raise ValueError(f"Unknown chunk: {chunk}")


def chunk_for_world_xz(wx, wz):
    if not (-950.0 <= wx <= 1020.0 and -470.0 <= wz <= 440.0):
        return None
    if wx < -90.0:
        return "yuelu_academy"
    if wz >= 190.0:
        return "south_engineering"
    if wx < 330.0:
        return "core_plaza"
    return "peach_lake_east"


def intersects_enterable(wx, wz):
    """True if a building's center lies inside one of our 12 curated enterable modern footprints."""
    for _, bx, bz, w, d, yaw, _ in ENTERABLE_CARVES:
        dx, dz = wx - bx, wz - bz
        c, s = math.cos(yaw), math.sin(yaw)
        lx = dx * c - dz * s
        lz = dx * s + dz * c
        if abs(lx) <= w / 2 + 4.0 and abs(lz) <= d / 2 + 4.0:
            return True
    return False


def add_object(batches, col_batches, name, group, ref, limit=3500, col_tris=28,
               untextured=False, add_collider=True, include_fonts=False, carve=False):
    if name not in OBJECTS:
        return 0
    kind, _, settings, mods, *_ = OBJECTS[name]
    if settings["hide_render"] or any(mod[0] == "NODES" for mod in mods):
        return 0
    if kind == "FONT":
        if include_fonts:
            batches.add("D_Signs_" + group[2:], lettering(name), untextured=True)
        return 0
    if kind != "MESH":
        return 0
    data = geometry(name)
    if not data.tris:
        return 0

    if name in (PAVEMENT, "校碑 · 石材与三层踏步", "校一 · 北立面前庭"):
        p = data.vertices[data.corners]
        a = data.starts
        up = np.cross(p[a + 1] - p[a], p[a + 2] - p[a])[:, 2] > 0
        tile = np.array([slot.startswith("板") for slot in data.slots])
        component = components(data)
        blocks = np.bincount(component)[component] == 6
        data = data.select(~tile[data.material] | ~blocks | up)
        if not data.tris:
            return 0
    if name.startswith("四块对称"):
        data = data.select((data.material == 8) | (np.arange(len(data.starts)) % 4 == 0))
    if name.startswith("前坪 ·") and "cwbase2" in data.slots:
        data = data.select(data.material != data.slots.index("cwbase2"))
    if group == "B_Walls" and data.tris > 400:
        data = data.select(face_area(data) > .05)
    if name.startswith("踏鼻与斜接石下垫层"):
        data = data.select(data.centres()[:, 1] > 300)
    if not data.tris:
        return 0

    if "广场·灯罩" in data.slots:
        shade = data.material == data.slots.index("广场·灯罩")
        if shade.any():
            batches.add("D_Glow_Plaza", reduce_mesh(data.select(shade), 0), untextured=True)
            data = data.select(~shade)
    if group in ("B_Hall", "B_RedHall", "B_Library", "B_OldLibrary"):
        glass = np.isin(data.slots, ["H_rGlass1", "H_rGlass4", "H_pane2", "H_glass1"])[data.material]
        if glass.any():
            batches.add(group + "_Glow", reduce_mesh(data.select(glass), 1200), untextured=True)
            data = data.select(~glass)
    if not data.tris:
        return 0

    structural = group.startswith("B_") and group not in ("B_Monument", "B_NameStone")
    reduced = list(panels(data, name, limit)) if (structural and limit) else [reduce_mesh(data, limit)]
    v_tris = 0
    for part in reduced:
        batches.add(group, part, untextured=untextured)
        v_tris += len(part.faces)

    if add_collider and col_batches is not None and not group.startswith(("D_", "F_")):
        is_walk = group.startswith("S_") or group == "B_Denggao"
        if is_walk:
            cpart = reduce_collider(data, col_tris, planar_angle=0.03, walkable_only=(group in ("S_Stadium", "B_Denggao")))
            col_batches.add(group if group.startswith("S_") else "B_Col_Denggao", cpart, untextured=True)
        else:
            c = data.centres()
            wx = float((c[:, 0].min() + c[:, 0].max()) * 0.5 - ref[0])
            wz = float(ref[1] - (c[:, 1].min() + c[:, 1].max()) * 0.5)
            if carve and intersects_enterable(wx, wz):
                return v_tris
            # Tight watertight 2.5D convex prism hull (12-28 tris per building object!)
            cpart = building_hull_collider(data, max_tris=col_tris)
            col_group = "B_Col_" + group[2:]
            col_batches.add(col_group, cpart, untextured=True)
    return v_tris


def extract_surfaces(batches, col_batches, chunk, ref):
    g_dhnu = world_to_dhnu_bounds(GLOBAL_WORLD_BOUNDS, ref)
    walk_dhnu = world_to_dhnu_bounds((-460.0, 1015.0, -460.0, 435.0), ref)

    terrain_col = COLLIDER_CAPS[f"S_Terrain_{chunk}"]
    roads_col = COLLIDER_CAPS[f"S_Roads_{chunk}"]

    for name in (TERRAIN, ROADS, "运动与水面", WALKS, "校园道路和园路 · 外沿垂直收口",
                 PARK, FORECOURTS, "牌楼路 · 沿路人车分隔", "研楼 · 蔚起路、南北停车场及西辅道", MARKS):
        if name not in OBJECTS:
            continue
        bounds = g_dhnu if name in (TERRAIN, "运动与水面", ROADS) else walk_dhnu
        raw = geometry(name)
        if raw.uv is not None:
            raw.uv = None
        data = clip_xy(raw, bounds)
        if not data.tris:
            continue
        xy = data.centres()
        mask = zone(xy, chunk, ref)
        if name == WALKS:
            p = data.vertices[data.corners]
            a = data.starts
            up = np.cross(p[a + 1] - p[a], p[a + 2] - p[a])[:, 2] > 0
            mask &= (data.material != 0) | up
            del p
        if name == MARKS:
            wx = xy[:, 0] - ref[0]
            wz = ref[1] - xy[:, 1]
            mask &= (wx >= -240) & (wx <= 990) & (wz >= -200) & (wz <= 240) & (data.material >= 4)
        if not mask.any():
            continue
        data = data.select(mask)
        xy = xy[mask]

        if name == TERRAIN:
            wx = xy[:, 0] - ref[0]
            wz = ref[1] - xy[:, 1]
            if "lawn" in data.slots:
                data.material[(wx >= 899) & (wx <= 1005) & (wz >= -41) & (wz <= 131)] = data.slots.index("lawn")
            vlimit = VISUAL_CAPS[f"S_Terrain_{chunk}"]
            part = reduce_mesh(data, vlimit)
            part.sharp[:] = False
            batches.add(f"S_Terrain_{chunk}", part)
            if chunk == "yuelu_academy":
                # Keep walkable foothills (wx >= -260) high precision and decimate far mountain ridge separately
                near_mask = wx >= -260.0
                if near_mask.any():
                    cn = reduce_collider(data.select(near_mask), 1300, planar_angle=0.03)
                    cn.vertices[:, 2] -= 0.06
                    col_batches.add(f"S_Terrain_{chunk}", cn, untextured=True)
                if (~near_mask).any():
                    cf = reduce_collider(data.select(~near_mask), 500, planar_angle=0.08)
                    cf.vertices[:, 2] -= 0.08
                    col_batches.add(f"S_Terrain_{chunk}", cf, untextured=True)
            else:
                cterr = reduce_collider(data, terrain_col, planar_angle=0.04)
                cterr.vertices[:, 2] -= 0.08
                col_batches.add(f"S_Terrain_{chunk}", cterr, untextured=True)
        elif name == "运动与水面":
            water_idx = data.slots.index("water") if "water" in data.slots else -1
            if water_idx >= 0:
                is_water = data.material == water_idx
                if is_water.any():
                    batches.add(f"S_Water_{chunk}", reduce_mesh(data.select(is_water), 2000))
                if (~is_water).any():
                    non_w = data.select(~is_water)
                    batches.add(f"S_Sports_{chunk}", reduce_mesh(non_w, 3000), untextured=True)
                    col_batches.add(f"S_Paths_{chunk}", reduce_collider(non_w, 400, planar_angle=0.04, walkable_only=True), untextured=True)
            else:
                batches.add(f"S_Sports_{chunk}", reduce_mesh(data, 2500), untextured=True)
        elif name == MARKS:
            chalk = data.slots.index("chalk") if "chalk" in data.slots else -1
            if chalk >= 0:
                sel = data.material == chalk
                if sel.any():
                    batches.add(f"D_Glow_Lamps_{chunk}", reduce_mesh(data.select(sel), 900), untextured=True)
                if (~sel).any():
                    batches.add(f"D_Lamps_{chunk}", reduce_mesh(data.select(~sel), 1600), untextured=True)
            else:
                batches.add(f"D_Lamps_{chunk}", reduce_mesh(data, 1600), untextured=True)
        elif name == ROADS:
            vlimit = VISUAL_CAPS[f"S_Roads_{chunk}"]
            batches.add(f"S_Roads_{chunk}", reduce_mesh(data, vlimit))
            col_batches.add(f"S_Roads_{chunk}", reduce_collider(data, roads_col, planar_angle=0.03), untextured=True)
        else:
            vlimit = 3200 if name == WALKS else 1800
            batches.add(f"S_Walks_{chunk}", reduce_mesh(data, vlimit), untextured=True)
            climit = 650 if name == WALKS else 280
            col_batches.add(f"S_Walks_{chunk}", reduce_collider(data, climit, planar_angle=0.04, walkable_only=True), untextured=True)


def extract_district_buildings(batches, col_batches, chunk, ref, handled_names):
    district_specs = [
        ("A · 历史区",          "B_District_A",    360, True),
        ("B · 北部教学区",       "B_District_B",    520, True),
        ("C · 教学与科研",       "B_District_C",    560, True),
        ("D · 南部教学区",       "B_District_D",    420, False),
        ("工程楼与实验院落",      "B_District_Eng",  620, True),
        ("生产实习与餐饮",        "B_District_East", 520, True),
        ("街巷与住宅",           "B_District_Res",  340, False),
    ]
    skip_subcolls = {"铭牌与导向", "门前老樟", "院内乔灌", "庭院补植", "外语楼 · 二办公楼", "老图书馆遗址"}

    def walk_coll(c_name):
        if c_name in skip_subcolls or c_name not in COLLECTIONS:
            return []
        ch, obs, _ = COLLECTIONS[c_name]
        out = list(obs)
        for sub in ch:
            out.extend(walk_coll(sub))
        return out

    count = 0
    total_vis = 0
    for coll_name, group_name, v_cap, can_carve in district_specs:
        for name in walk_coll(coll_name):
            if name in handled_names or name not in OBJECTS:
                continue
            kind, _, settings, mods, *_ = OBJECTS[name]
            if kind != "MESH" or settings["hide_render"] or any(m[0] == "NODES" for m in mods):
                continue
            data = geometry(name)
            if not data.tris:
                continue
            c = data.centres()
            wx = float((c[:, 0].min() + c[:, 0].max()) * 0.5 - ref[0])
            wz = float(ref[1] - (c[:, 1].min() + c[:, 1].max()) * 0.5)
            owner = chunk_for_world_xz(wx, wz)
            if owner != chunk:
                continue
            handled_names.add(name)

            is_major = any(k in name for k in (
                "教学北楼", "教学中楼", "教学东楼", "逸夫楼", "工商管理", "电气", "土木", "机械",
                "法学院", "五食堂", "十四舍", "化工", "建筑", "纳米", "环境", "融媒体", "集贤"
            ))
            cap = int(v_cap * 1.5) if is_major else v_cap
            grp = group_name
            if any(k in name for k in ("二院", "一舍", "工程馆", "老九舍", "肖劲光", "旧址")):
                grp = "B_Heritage_" + chunk
                can_c = False
            else:
                can_c = can_carve

            reduced = list(panels(data, name, cap))
            for part in reduced:
                batches.add(grp, part, untextured=True)
                total_vis += len(part.faces)
            if not (can_c and intersects_enterable(wx, wz)):
                cpart = building_hull_collider(data, max_tris=20)
                col_batches.add("B_Col_District", cpart, untextured=True)
            count += 1
    print(f"Districts [{chunk}]: {count} real buildings, {total_vis:,} visual tris", flush=True)


def extract_core_plaza(batches, col_batches, ref):
    handled = set()
    for name in members("东方红广场"):
        handled.add(name)
        group = "B_Monument"
        if name in (PAVEMENT, PLINTH, "行远路与登高路 · 广场接边", "校一 · 北立面前庭"):
            group = "S_Square"
        elif name.startswith("校名"):
            group = "D_Calligraphy"
        elif name.startswith("照壁后"):
            group = "F_Cedars"
        elif name.startswith("四块对称"):
            group = "F_Parterre"
        elif name.startswith("铭牌"):
            group = "D_PlinthInscription"
        vlim = 4500 if group in ("F_Cedars", "D_Calligraphy", "S_Square") else 3200
        col_t = 900 if group == "S_Square" else 24
        add_object(batches, col_batches, name, group, ref, limit=vlim, col_tris=col_t,
                   include_fonts=(group in ("D_Calligraphy", "D_PlinthInscription")))

    add_object(batches, col_batches, "广场东接路", "S_Square", ref, limit=1500, col_tris=250)
    handled.add("广场东接路")

    heroes = [
        ("地标 · 校一办公楼", "B_RedHall", 3200, 28, False),
        ("地标 · 图书馆总馆", "B_Library", 4200, 28, True),
        ("复临舍 · 切角与中庭", "B_Fulin", 2800, 28, True),
        ("外语楼 · 二办公楼", "B_Office", 2400, 24, True),
        ("老图书馆遗址", "B_OldLibraryRuins", 1600, 20, False),
        ("教学北楼门廊", "S_Square", 800, 140, False),
    ]
    for coll, grp, vlim, ct, carve in heroes:
        if coll not in COLLECTIONS:
            continue
        for name in members(coll):
            handled.add(name)
            if name.startswith("泻水与瓦当"):
                continue
            add_object(batches, col_batches, name, grp, ref, limit=vlim, col_tris=ct,
                       include_fonts=(grp in ("B_RedHall", "B_Fulin")), carve=carve)

    for coll in ("自卑亭", "亭北 · 图书馆侧墙 R7"):
        if coll not in COLLECTIONS:
            continue
        for name in members(coll):
            handled.add(name)
            if any(w in name for w in ("书册", "吊顶", "短柜台", "转角柜", "柜边")):
                continue
            # Keep Zibei Pavilion's central body solid without blocking the walkway at x=83
            is_pavilion_core = coll == "自卑亭" and not any(w in name for w in ("路", "坪", "台阶", "踏步", "园", "草", "树", "栏"))
            add_object(batches, col_batches, name, "B_Zibei", ref, limit=2200, col_tris=20,
                       add_collider=is_pavilion_core, include_fonts=True)

    for coll, grp, vlim, ct in (
        ("运动区 · 南校体育馆", "B_Gym", 3800, 32),
        ("南校区运动场", "S_Stadium", 4500, 650),
        ("R4 · 场边与看台", "B_Stadium", 1200, 20),
    ):
        if coll not in COLLECTIONS:
            continue
        for name in members(coll):
            handled.add(name)
            # Never create a giant convex hull over the stadium track/pitch from field equipment or light towers!
            skip_col = (grp in ("B_Stadium", "B_Gym")) and any(w in name for w in ("四塔", "投光灯", "围网", "球门", "标语", "场北", "训练架"))
            add_object(batches, col_batches, name, grp, ref, limit=vlim, col_tris=ct,
                       untextured=True, add_collider=(not skip_col))

    extract_district_buildings(batches, col_batches, "core_plaza", ref, handled)


def extract_yuelu_academy(batches, col_batches, ref):
    handled = set()
    academy_subs = [
        ("01 · 赫曦台大门与二门", "B_Academy",     1600, 20),
        ("02 · 教学斋半学斋",     "B_Academy_02",   800, 16),
        ("03 · 讲堂",            "B_Academy_03",   900, 16),
        ("04 · 御书楼与专祠",     "B_Academy_04",   800, 16),
        ("05 · 文庙",            "B_Academy_05",  1800, 24),
        ("06 · 百泉轩与碑廊",     "B_Academy_06",  1000, 16),
        ("07 · 墙垣与山池",       "B_Walls",        350, 12),
        ("08 · 头门外坪与右门",   "S_Courtyard",   1800, 240),
        ("09 · 文庙两庑与门院",   "B_Academy_09",   700, 16),
        ("中国书院博物馆",        "B_Museum",      1200, 20),
        ("胜利斋 · 柳式圆窗",     "B_Academy_SLZ",  800, 16),
    ]
    for coll, grp, vlim, ct in academy_subs:
        if coll not in COLLECTIONS:
            continue
        for name in members(coll):
            handled.add(name)
            if coll == "07 · 墙垣与山池" and "细化" in name:
                continue
            if name.startswith("泻水与瓦当"):
                continue
            out_grp = "S_Courtyard" if name.startswith(("前坪", "台基", "轴线")) else grp
            if name.startswith("大门 ·"):
                out_grp = "B_SecondGate"
            untex = coll not in ("01 · 赫曦台大门与二门", "08 · 头门外坪与右门")
            add_object(batches, col_batches, name, out_grp, ref, limit=vlim, col_tris=ct,
                       untextured=untex, include_fonts=(coll == "01 · 赫曦台大门与二门"))

    for name in COLLECTIONS["03 岳麓书院与古建"][1]:
        if name in handled:
            continue
        handled.add(name)
        add_object(batches, col_batches, name, "B_Academy", ref, limit=900, col_tris=16, untextured=True)

    add_object(batches, col_batches, "踏鼻与斜接石下垫层 · 头门及工商南角", "S_Courtyard", ref, limit=900, col_tris=180)
    handled.add("踏鼻与斜接石下垫层 · 头门及工商南角")

    for coll, grp, vlim, ct in (
        ("地标 · 大礼堂", "B_Hall", 3000, 28),
        ("地标 · 图书馆特藏分馆", "B_OldLibrary", 2400, 24),
        ("西侧小运动场", "S_Courtyard", 1200, 200),
    ):
        if coll not in COLLECTIONS:
            continue
        for name in members(coll):
            handled.add(name)
            if name.startswith("泻水与瓦当"):
                continue
            add_object(batches, col_batches, name, grp, ref, limit=vlim, col_tris=ct)

    for name in ("登七 · 中心线纵坡 · 车行面、缘石、树池和街灯",
                 "登七 · 红褐面砖上层 · 分段挑檐、竖向百叶及排气管", "沿街商铺 · 310763586"):
        handled.add(name)
        add_object(batches, col_batches, name, "B_Denggao", ref, limit=2400, col_tris=220, untextured=True)

    extract_district_buildings(batches, col_batches, "yuelu_academy", ref, handled)


def extract_peach_lake_east(batches, col_batches, ref):
    handled = set()
    for name in members("校碑与书院牌坊"):
        handled.add(name)
        if name.startswith("书院牌坊"):
            group = "B_RiversideArch"
            for angle in (0, np.pi):
                placement = (matrix(name) @ Matrix.Rotation(angle, 4, "Z")
                             @ Matrix.Translation((0, -.105, 4.035)) @ Matrix.Rotation(np.pi / 2, 4, "X"))
                batches.add("D_Signs_Riverside", lettering("字 · 府學年千", "院書麓岳", placement), untextured=True)
        elif name.startswith(("校碑", "老馆遗柱")):
            group = "B_NameStone"
        else:
            group = "D_Calligraphy"
        add_object(batches, col_batches, name, group, ref, limit=4000, col_tris=28,
                   include_fonts=(group == "D_Calligraphy"))

    peach_subs = [
        ("A · 水文",       "S_Water_PeachLake", 2200, 0,   False, False),
        ("B · 湖畔与驳岸",  "S_PeachLakeBank",   2400, 320, True,  False),
        ("G · 桃子湖教学区", "B_PeachLakeArt",    2200, 24,  True,  True),
        ("H · 方叔章公馆",  "B_FangMansion",     2800, 24,  True,  False),
        ("I · 北段创新园",  "B_InnovationPark",  1200, 20,  True,  False),
    ]
    for coll, grp, vlim, ct, add_col, carve in peach_subs:
        if coll not in COLLECTIONS:
            continue
        for name in members(coll):
            handled.add(name)
            out_grp = "B_PeachLakeBridge" if "折桥" in name else grp
            add_object(batches, col_batches, name, out_grp, ref, limit=vlim, col_tris=ct,
                       untextured=True, add_collider=add_col, carve=carve)

    if "近代建筑 · 七舍" in COLLECTIONS:
        for name in members("近代建筑 · 七舍"):
            handled.add(name)
            add_object(batches, col_batches, name, "B_Heritage_Qishe", ref, limit=1500, col_tris=20, untextured=True)

    extract_district_buildings(batches, col_batches, "peach_lake_east", ref, handled)


def extract_south_engineering(batches, col_batches, ref):
    handled = set()
    extract_district_buildings(batches, col_batches, "south_engineering", ref, handled)


def extract_prop(key):
    if key == "prop_bike":
        data = geometry("L_bike_00", local=True)
        parts = [reduce_mesh(data, 6400)]
    elif key == "prop_stall":
        name = "NW5 · 临时摊 07 · 长沙米粉"
        parts = []
        for n in (name, "NW5 · 长沙米粉", "NW5 · 长沙米粉.001"):
            data = geometry(n, local=True)
            data.vertices = transform(data.vertices, matrix(name).inverted() @ matrix(n))
            parts.append(reduce_mesh(data, 0))
    elif key == "prop_bench":
        data = geometry("后湖 · 低位垂柳 · 座椅与园灯")
        mask = inside(data.centres(), (-304, -300, -1357, -1354)) & np.isin(data.material, [3, 4, 6, 7])
        data = data.select(mask)
        boards = data.vertices[data.corners[data.starts[data.material == 6][0]:][:2]]
        dx, dy, _ = boards[1] - boards[0]
        angle = np.arctan2(dy, dx)
        c, s = np.cos(angle), np.sin(angle)
        data.vertices = (data.vertices - boards[0]) @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], np.float32)
        parts = [reduce_mesh(data, 0)]
    else:
        data = geometry("兰芷路 · 路牌及花箱")
        starts = np.flatnonzero((data.material == 1) & (np.roll(data.material, 1) != 1))
        boxes = starts[data.centres()[starts, 1] < -60]
        mask = np.zeros(len(data.starts), bool)
        mask[boxes[0]:boxes[1]] = True
        data = data.select(mask)
        parts = [reduce_mesh(data, 0)]
    points = np.concatenate([part.vertices for part in parts])
    foot = (points.min(axis=0) + points.max(axis=0)) * .5
    foot[2] = points[:, 2].min()
    batches = Batches(foot)
    for part in parts:
        batches.add(key, part)
    batches.bake()


def export_glb(output: Path, include_colors=True, include_uvs=True):
    result = bpy.ops.export_scene.gltf(
        filepath=str(output), export_format="GLB", export_yup=True, export_apply=True,
        export_materials="EXPORT", export_animations=False, export_skins=False,
        export_normals=include_colors, export_vertex_color="ACTIVE" if include_colors else "NONE",
        export_all_vertex_colors=False, export_texcoords=include_uvs, export_tangents=False,
        export_morph=False, export_cameras=False, export_lights=False, export_image_format="AUTO",
    )
    if "FINISHED" not in result or not output.is_file():
        raise RuntimeError(f"glTF export did not finish for {output}")


def run(key, output: Path):
    start = time.perf_counter()
    assert bpy.app.background
    bpy.ops.wm.read_factory_settings(use_empty=True)
    clear_material_cache()
    bpy.context.scene.unit_settings.system = "METRIC"
    output.parent.mkdir(parents=True, exist_ok=True)

    if key in TREES:
        from vegetation import export_tree_prototype
        export_tree_prototype(key.replace("tree_", ""), output)
        print(f"{key}: {output.stat().st_size:,} raw bytes in {time.perf_counter()-start:.2f}s", flush=True)
        return

    if key == "trees_sample":
        from vegetation import sample_campus_trees
        ref = origin()
        sample_campus_trees(ref, output)
        return

    if key in PROPS:
        extract_prop(key)
        export_glb(output)
        print(f"{key}: {output.stat().st_size:,} raw bytes in {time.perf_counter()-start:.2f}s", flush=True)
        return

    ref = origin()
    print(f"DigitalHNU XYZ origin: {ref.tolist()} | chunk={key}", flush=True)
    output.with_suffix(".origin.json").write_text(json.dumps(ref.tolist()), encoding="utf8")

    batches = Batches(ref, strip_textures=False)
    col_batches = Batches(ref, strip_textures=True)
    extract_surfaces(batches, col_batches, key, ref)
    {
        "core_plaza": extract_core_plaza,
        "yuelu_academy": extract_yuelu_academy,
        "peach_lake_east": extract_peach_lake_east,
        "south_engineering": extract_south_engineering,
    }[key](batches, col_batches, ref)

    batches.bake(caps=VISUAL_CAPS)
    if key == "yuelu_academy":
        from vegetation import plant_distant_mountain_forest
        plant_distant_mountain_forest(ref)
    if not bpy.context.scene.objects:
        raise ValueError(f"No visual geometry for {key}")
    export_glb(output, include_colors=True, include_uvs=True)
    v_size = output.stat().st_size

    bpy.ops.wm.read_factory_settings(use_empty=True)
    clear_material_cache()
    bpy.context.scene.unit_settings.system = "METRIC"
    col_batches.bake(caps=COLLIDER_CAPS)
    col_output = output.with_name(output.stem + "_collider.glb")
    if not bpy.context.scene.objects:
        raise ValueError(f"No collider geometry for {key}")
    export_glb(col_output, include_colors=False, include_uvs=False)
    c_size = col_output.stat().st_size
    print(f"{key}: visual={v_size:,}B collider={c_size:,}B in {time.perf_counter()-start:.2f}s", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("slice", choices=SLICES)
    parser.add_argument("output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    run(args.slice, args.output.resolve())
