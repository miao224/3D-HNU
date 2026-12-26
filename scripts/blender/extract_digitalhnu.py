"""One static DigitalHNU slice per Blender 5.3 background process. See run_extract.ps1."""

from pathlib import Path
import argparse
import json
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
from webmesh import Batches, lettering, reduce_mesh  # noqa: E402
from architecture import components, face_area, panels  # noqa: E402


SQUARE = "dongfanghong"
GATE = "yuelu_gate"
SOUTH = "south_landmarks"
PROPS = ("prop_bike", "prop_bench", "prop_stall", "prop_planter")
SLICES = (SQUARE, GATE, SOUTH, *PROPS)
CAMPUS = (-1330, 620, -50, 770)  # includes the near western ridge and riverside arch
PLAZA = (-630, -340, 275, 355)
COURT = (-975, -715, 310, 555)
WALKS = "人行道 · 缘石 · 建筑入口"
MARKS = "标线 · 分隔栏 · 井盖 · 灯杆"
PARK = "外语公园 · 藤架、坐凳、林间小路与院系门前广场"
FORECOURTS = "树池 · 铺地 · 讲堂转角 · 寄存点"


def zone(points, chunk):
    """Partition the *same* source faces between neighbouring files. No seam duplicates."""
    in_square = inside(points, PLAZA) | (points[:, 0] >= -340)
    in_gate = inside(points, COURT)
    region = {SQUARE: in_square, GATE: in_gate, SOUTH: ~(in_square | in_gate)}[chunk]
    return inside(points, CAMPUS) & region


def add_object(batches, name, group, limit=12000):
    kind, _, settings, mods, *_ = OBJECTS[name]
    if settings["hide_render"] or any(mod[0] == "NODES" for mod in mods):
        return
    if kind == "FONT":
        batches.add("D_Signs_" + group[2:], lettering(name))
    elif kind == "MESH":
        data = geometry(name)
        if not data.tris:
            return
        if name in (PAVEMENT, "校碑 · 石材与三层踏步", "校一 · 北立面前庭"):
            # Preserve every tile top and the continuous grout substrate. The
            # undersides and 14 mm inner faces would snag small physics bodies.
            p = data.vertices[data.corners]
            a = data.starts
            up = np.cross(p[a+1] - p[a], p[a+2] - p[a])[:, 2] > 0
            tile = np.array([slot.startswith("板") for slot in data.slots])
            # Weathered stone on the name monument shares the same seven
            # material slots. Only the six-sided paving blocks lose side faces.
            component = components(data)
            blocks = np.bincount(component)[component] == 6
            data = data.select(~tile[data.material] | ~blocks | up)
            limit = 0
        if name.startswith("四块对称"):
            # The original hedge contains tens of thousands of individual leaves.
            # Keep its physical stone borders and a deterministic subset of leaves.
            data = data.select((data.material == 8) | (np.arange(len(data.starts)) % 3 == 0))
            limit = 0
        if name.startswith("前坪 ·"):
            # All 16,108 cwbase2 faces are buried vertical tile edges.
            data = data.select(data.material != data.slots.index("cwbase2"))
            limit = 0
        if group == "B_Walls" and data.tris > 600:
            # Keep the continuous grey caps, without individual tile joints.
            data = data.select(face_area(data) > .039)
        if name.startswith("踏鼻与斜接石下垫层"):
            data = data.select(data.centres()[:, 1] > 300)
        if "广场·灯罩" in data.slots:
            shade = data.material == data.slots.index("广场·灯罩")
            batches.add("D_Glow_Plaza", reduce_mesh(data.select(shade), 0))
            data = data.select(~shade)
        if group in ("B_Hall", "B_RedHall", "B_Library", "B_OldLibrary"):
            glass = np.isin(data.slots, ["H_rGlass1", "H_rGlass4", "H_pane2", "H_glass1"])[data.material]
            if glass.any():
                batches.add(group + "_Glow", reduce_mesh(data.select(glass), 0))
                data = data.select(~glass)
        structural = group.startswith("B_") and group not in ("B_Monument", "B_NameStone")
        reduced = panels(data, name, limit) if structural else [reduce_mesh(data, limit)]
        count = 0
        for part in reduced:
            batches.add(group, part)
            count += len(part.faces)
        print(f"Source {name}: {data.tris:,} -> {count:,}", flush=True)


def surfaces(batches, chunk):
    # Polygon decisions are made before allocation in Blender. Large source
    # fields consist of shared indexed terrain or independent road triangles.
    for name in (TERRAIN, ROADS, "运动与水面", WALKS, "校园道路和园路 · 外沿垂直收口",
                 PARK, FORECOURTS, MARKS):
        bounds = CAMPUS if name in (TERRAIN, "运动与水面") else (-960, 530, 40, 610)
        data = clip_xy(geometry(name), bounds)
        xy = data.centres()
        mask = zone(xy, chunk)
        if name in (WALKS, MARKS):
            mask &= (inside(xy, (-870, -300, 120, 500)) | inside(xy, (-300, 510, 180, 390)))
        if name == WALKS:
            # Granite curb blocks have many tiny, fully internal vertical faces.
            # Keep all walking surfaces and the real adjacent road skirts.
            p = data.vertices[data.corners]
            a = data.starts
            up = np.cross(p[a+1] - p[a], p[a+2] - p[a])[:, 2] > 0
            mask &= (data.material != 0) | up
            del p
        if name == MARKS:
            close = (inside(xy, (-790, -396, 250, 444)) | inside(xy, (250, 498, 201, 335)))
            mask &= close | (data.material >= 4)
        if not mask.any():
            continue
        data = data.select(mask)
        xy = xy[mask]
        # Per-mesh 14-bit Meshopt quantization should never span the entire
        # kilometre-long site, especially at curbs and entrance steps.
        cell_size = 320 if name == TERRAIN else 200
        ids = (np.floor(xy[:, 0] / cell_size).astype(int) + 10) * 100 + np.floor(xy[:, 1] / cell_size).astype(int) + 10
        for cell in np.unique(ids):
            tile = data.select(ids == cell)
            if name == TERRAIN:
                # The river bank shares the ridge shader in the original
                # projected ground. Carry the campus turf up to the promenade.
                tile.material[inside(tile.centres(), (350, 456, 198, 370))] = tile.slots.index("lawn")
                group = f"S_Terrain_{cell}"
                # Keep the original 5 m grid near paths, simplify the distant ridge.
                ridge = tile.vertices[:, 0].max() <= -960
                part = reduce_mesh(tile, 2200 if ridge else 0)
                part.sharp[:] = False
            else:
                if name in ("运动与水面", MARKS):
                    water = name == "运动与水面"
                    select = tile.material == tile.slots.index("water" if water else "chalk")
                    if select.any():
                        tag = "S_Water_" if water else "D_Glow_Lamps_"
                        batches.add(tag + str(cell), reduce_mesh(tile.select(select), 0))
                        if select.all():
                            continue
                        tile = tile.select(~select)
                group = f"D_Lamps_{cell}" if name == MARKS else f"S_Paths_{cell}"
                part = reduce_mesh(tile, 6000 if name == MARKS else 0)
            batches.add(group, part)
        print(f"Clipped {name}: {data.tris:,} triangles", flush=True)
        if name == "运动与水面" and chunk == SQUARE:
            # The original river has small holes and an exposed green bed at
            # the arch. Bridge its channels just under the recorded waterline.
            river = data.select((data.material == data.slots.index("water")) & (xy[:, 0] > 425))
            level = float(np.median(river.vertices[:, 2])) - .025
            shore = [(486, -50), (474, 70), (461, 148), (451, 226), (445, 267),
                     (445, 278), (453, 338), (466, 445), (484, 570), (507, 770)]
            vertices = np.array([[x, y, level] for left, y in shore for x in (left, CAMPUS[1])], np.float32)
            count = len(shore) - 1
            quads = np.arange(count, dtype=np.int32)[:, None] * 2 + np.array([0, 1, 3, 2], np.int32)
            bed = Geometry(vertices, quads.ravel(), np.arange(count, dtype=np.int32) * 4,
                           np.zeros(count, dtype=np.int32), ["water"])
            batches.add("S_Water_Bank", reduce_mesh(bed, 0))


def plaza(batches):
    for name in members("11 广场与校碑"):
        group = "B_Monument"
        if name in (PAVEMENT, PLINTH, "行远路与登高路 · 广场接边", "校一 · 北立面前庭"):
            group = "S_Square"
        elif name.startswith("书院牌坊"):
            group = "B_RiversideArch"
            # A wayfinding adaptation on the source's two plain stone tablets.
            # The glyph order and typeface follow the right-to-left gate plaque.
            for angle in (0, np.pi):
                placement = (matrix(name) @ Matrix.Rotation(angle, 4, "Z")
                             @ Matrix.Translation((0, -.105, 4.035)) @ Matrix.Rotation(np.pi / 2, 4, "X"))
                batches.add("D_Signs_Riverside", lettering("字 · 府學年千", "院書麓岳", placement))
        elif name.startswith(("校碑", "老馆遗柱")):
            group = "B_NameStone"
        elif name.startswith("校名"):
            group = "D_Calligraphy"
        elif name.startswith("照壁后"):
            group = "F_Cedars"
        elif name.startswith("四块对称"):
            group = "F_Parterre"
        elif name.startswith("铭牌"):
            group = "D_PlinthInscription"
        add_object(batches, name, group, 20000 if group in ("F_Cedars", "D_Calligraphy") else 12000)
    add_object(batches, "广场东接路", "S_Square")
    for name in ("1544756430 · 牌楼路岗亭", "337163081 · 十四舍弧窗与错高院翼"):
        add_object(batches, name, "B_PailouRoad", 5000)


def academy(batches):
    for key in ("01 · 赫曦台大门与二门", "08 · 头门外坪与右门"):
        for name in members(key):
            group = "S_Courtyard" if name.startswith(("前坪", "台基", "轴线")) else "B_Academy"
            if name.startswith("大门 ·"):
                group = "B_SecondGate"
            add_object(batches, name, group, 42000 if name.startswith(("大门 ·", "G01 ·")) else 10500)
    for name in members("07 · 墙垣与山池"):
        if name[:1] in "ABCDEFGIJKL" and "细化" not in name:
            add_object(batches, name, "B_Walls", 900)
    for name in members("自卑亭"):
        if not any(word in name for word in ("书册", "吊顶", "短柜台", "转角柜", "柜边")):
            add_object(batches, name, "B_Zibei", 13000)
    for name in members("亭北 · 图书馆侧墙 R7"):
        add_object(batches, name, "B_Zibei", 4000)
    for name in members("中国书院博物馆"):
        add_object(batches, name, "B_Museum", 3500)
    add_object(batches, "踏鼻与斜接石下垫层 · 头门及工商南角", "S_Courtyard")


def landmarks(batches):
    sites = {
        "地标 · 大礼堂": "Hall",
        "地标 · 校一办公楼": "RedHall",
        "地标 · 图书馆总馆": "Library",
        "地标 · 图书馆特藏分馆": "OldLibrary",
        "复临舍 · 切角与中庭": "Fulin",
        "外语楼 · 二办公楼": "Office",
    }
    for key, group in sites.items():
        for name in members(key):
            # These overlays duplicate the solid ridge surfaces with millions
            # of individual tile grooves, invisible from street level.
            if name.startswith("泻水与瓦当"):
                continue
            cap = {"Office": 5700, "Fulin": 8300, "Hall": 13800, "Library": 15500,
                   "RedHall": 14000, "OldLibrary": 11000}[group]
            add_object(batches, name, "B_" + group, cap)
    nearby = ("1543940476", "1544638613", "1544638614", "272516788", "312886955", "312886965",
              "314215553", "337142414", "642861969", "272516776", "272516779", "337142411",
              "337142451", "337183033", "337183035", "310763589", "1544900234")
    for key in ("A · 历史区", "B · 北部教学区", "C · 教学与科研", "D · 南部教学区"):
        for name in COLLECTIONS[key][1]:
            if name.startswith(nearby):
                add_object(batches, name, "B_District_" + name.split(" ")[0], 3500)
    for name in ("登七 · 中心线纵坡 · 车行面、缘石、树池和街灯",
                 "登七 · 红褐面砖上层 · 分段挑檐、竖向百叶及排气管", "沿街商铺 · 310763586"):
        add_object(batches, name, "B_Denggao", 5500)


def prop(key):
    """Props have centred local foot pivots, independent of their film set location."""
    if key == "prop_bike":
        data = geometry("L_bike_00", local=True)
        parts = [reduce_mesh(data, 9600)]
    elif key == "prop_stall":
        name = "NW5 · 临时摊 07 · 长沙米粉"
        parts = []
        for n in (name, "NW5 · 长沙米粉", "NW5 · 长沙米粉.001"):
            data = geometry(n, local=True)
            data.vertices = transform(data.vertices, matrix(name).inverted() @ matrix(n))
            parts.append(reduce_mesh(data, 0))
    elif key == "prop_bench":
        # Isolate one timber and steel bench from the merged Houhu shoreline.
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
        # The first planter in the Lanzhi Road group precedes two matching boxes.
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


def export(key, output):
    start = time.perf_counter()
    assert bpy.app.background
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    output.parent.mkdir(parents=True, exist_ok=True)
    if key in PROPS:
        prop(key)
    else:
        from vegetation import plant
        reference = origin()
        print("DigitalHNU XYZ origin", reference, flush=True)
        output.with_suffix(".origin.json").write_text(json.dumps(reference.tolist()), encoding="utf8")
        batches = Batches(reference)
        surfaces(batches, key)
        {SQUARE: plaza, GATE: academy, SOUTH: landmarks}[key](batches)
        batches.bake()
        plant(key, zone, reference)
    if not bpy.context.scene.objects:
        raise ValueError("No selected geometry")
    # Coordinates remain in the original Z-up basis until this one conversion.
    result = bpy.ops.export_scene.gltf(
        filepath=str(output), export_format="GLB", export_yup=True, export_apply=True,
        export_materials="EXPORT", export_animations=False, export_skins=False,
        export_normals=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_texcoords=True, export_tangents=False, export_morph=False,
        export_cameras=False, export_lights=False, export_image_format="AUTO",
    )
    if "FINISHED" not in result or not output.is_file():
        raise RuntimeError("glTF export did not finish")
    print(f"{key}: {output.stat().st_size:,} raw bytes in {time.perf_counter()-start:.2f}s", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("slice", choices=SLICES)
    parser.add_argument("output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    export(args.slice, args.output.resolve())
