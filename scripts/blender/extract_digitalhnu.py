"""Read DigitalHNU in headless Blender. Build a lossless, named, Y-up staging set.

The source remains read-only. All connected districts, station entrances and
walk layers are staged once, before shared boundary clipping or GLB packing.
Run via run_extract.ps1. The cache is an intermediate, not a public asset.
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
    COLLECTIONS, OBJECTS, PAVEMENT, PLINTH, ROADS, TERRAIN, geometry, inside,
    matrix, members, origin, transform,
)
from webmesh import Batches, albedo, clear_material_cache, lettering, reduce_mesh  # noqa: E402

PROPS = ("prop_bike", "prop_bench", "prop_stall", "prop_planter")
TREES = ("tree_camphor", "tree_courtyard", "tree_ginkgo", "tree_willow")
OBJECT_NAMES = list(OBJECTS)
ORDINAL = {name: i for i, name in enumerate(OBJECT_NAMES)}
SLICES = ("campus", *PROPS, *TREES, "trees_sample")
WALKS = "人行道 · 缘石 · 建筑入口"
MARKS = "标线 · 分隔栏 · 井盖 · 灯杆"
PARK = "外语公园 · 藤架、坐凳、林间小路与院系门前广场"
FORECOURTS = "树池 · 铺地 · 讲堂转角 · 寄存点"

# Membership is explicit. These are disjoint source systems, never inferred by
# applying a building-centre test to a neighbourhood or a convex hull.
RESTORED = {
    449: ("湖南大学站 2号口", "B_Metro2"),
    508: ("湖南大学站 3号口", "B_Metro3"),
    527: ("湖南大学站 4号口", "B_Metro4"),
    5107: ("四号口南侧独立无障碍电梯", "B_MetroLift"),
    2570: ("二号口接广场", "S_MetroPlaza"),
    540: ("西出口、坡道与桥上花园", "B_GreenRamp"),
    2932: ("弧墙门斗与开启双扇", "B_Fulin"),
    2933: ("斜纹石阵、入口花台与踏步", "B_Fulin"),
    5528: ("自卑亭 · 板根", "B_Zibei"),
    5610: ("西南折桥", "B_PeachLakeBridge"),
    2164: ("白色移动护栏", "D_Street"),
}


def selection():
    groups = {}
    for n, (token, group) in RESTORED.items():
        assert token in OBJECT_NAMES[n], (n, OBJECT_NAMES[n])
        groups[OBJECT_NAMES[n]] = group
    for name, group in [
        (TERRAIN, "S_Terrain"), (ROADS, "S_Roads"), ("运动与水面", "S_Sports"),
        (WALKS, "S_Walks"), ("校园道路和园路 · 外沿垂直收口", "D_Kerbs"),
        (PARK, "S_Park"), (FORECOURTS, "S_Forecourt"), (MARKS, "D_Street"),
        ("牌楼路 · 沿路人车分隔", "D_Street"), ("广场东接路", "S_Square"),
        ("研楼 · 蔚起路、南北停车场及西辅道", "S_Walks"),
        ("踏鼻与斜接石下垫层 · 头门及工商南角", "S_Courtyard"),
        ("登七 · 中心线纵坡 · 车行面、缘石、树池和街灯", "B_Denggao"),
        ("登七 · 红褐面砖上层 · 分段挑檐、竖向百叶及排气管", "B_DenggaoShops"),
        ("沿街商铺 · 310763586", "B_DenggaoShops"),
        ("运动场 · 木芯橱窗", "D_Kiosk"), ("实习安排 · 木芯橱窗", "D_Kiosk"),
        ("出站指引 · 木芯橱窗", "D_Kiosk"), ("兰芷路 · 路牌及花箱", "D_Kiosk"),
    ]:
        groups[name] = group
    for name in members("东方红广场"):
        groups[name] = ("S_Square" if name in (PAVEMENT, PLINTH, "行远路与登高路 · 广场接边", "校一 · 北立面前庭")
                        else "F_Parterre" if name.startswith("四块对称")
                        else "F_Cedars" if name.startswith("照壁后")
                        else "D_PlinthInscription" if name.startswith("铭牌") else "B_Monument")
    for name in members("校碑与书院牌坊"):
        groups[name] = ("B_RiversideArch" if name.startswith("书院牌坊") else "D_Calligraphy"
                        if name.startswith("校名") else "B_NameStone")
    for collection, group in [
        ("地标 · 校一办公楼", "B_RedHall"), ("地标 · 图书馆总馆", "B_Library"),
        ("复临舍 · 切角与中庭", "B_Fulin"), ("外语楼 · 二办公楼", "B_Office"),
        ("老图书馆遗址", "B_OldLibraryRuins"), ("教学北楼门廊", "B_NorthTeaching"),
        ("自卑亭", "B_Zibei"), ("亭北 · 图书馆侧墙 R7", "B_Zibei"),
        ("运动区 · 南校体育馆", "B_Gym"), ("南校区运动场", "B_Stadium"),
        ("01 · 赫曦台大门与二门", "B_Academy"), ("02 · 教学斋半学斋", "B_Academy_02"),
        ("03 · 讲堂", "B_Academy_03"), ("04 · 御书楼与专祠", "B_Academy_04"),
        ("05 · 文庙", "B_Academy_05"), ("06 · 百泉轩与碑廊", "B_Academy_06"),
        ("07 · 墙垣与山池", "B_Walls"), ("08 · 头门外坪与右门", "S_Courtyard"),
        ("09 · 文庙两庑与门院", "B_Academy_09"), ("中国书院博物馆", "B_Museum"),
        ("胜利斋 · 柳式圆窗", "B_Academy_SLZ"), ("地标 · 大礼堂", "B_Hall"),
        ("地标 · 图书馆特藏分馆", "B_OldLibrary"), ("西侧小运动场", "S_Courtyard"),
        ("A · 水文", "S_Water_PeachLake"), ("B · 湖畔与驳岸", "S_PeachLakeBank"),
        ("G · 桃子湖教学区", "B_PeachLakeArt"), ("H · 方叔章公馆", "B_FangMansion"),
        ("I · 北段创新园", "B_InnovationPark"), ("近代建筑 · 七舍", "B_Heritage_Qishe"),
    ]:
        for name in members(collection):
            if name.startswith("大门 ·"):
                groups[name] = "B_SecondGate"
            elif name.startswith(("前坪", "台基", "轴线")):
                groups[name] = "S_Courtyard"
            else:
                groups.setdefault(name, group)
    for name in COLLECTIONS["03 岳麓书院与古建"][1]:
        groups.setdefault(name, "B_Academy")
    groups[OBJECT_NAMES[814]] = "B_Gym"

    def district(label, group):
        if label in {"铭牌与导向", "门前老樟", "院内乔灌", "庭院补植"}:
            return
        children, names, _ = COLLECTIONS[label]
        for name in names:
            protected = any(k in name for k in ("二院", "一舍", "工程馆", "老九舍", "肖劲光", "旧址"))
            groups.setdefault(name, "B_Heritage" if protected else group)
        for child in children:
            district(child, group)

    for label, suffix in zip(("A · 历史区", "B · 北部教学区", "C · 教学与科研", "D · 南部教学区",
                              "工程楼与实验院落", "生产实习与餐饮", "街巷与住宅"),
                             ("A", "B", "C", "D", "Eng", "East", "Res")):
        district(label, "B_District_" + suffix)
    for zone in json.loads((HERE / "survey/entrances.json").read_text(encoding="utf8")):
        for src in zone["sources"]:
            assert OBJECT_NAMES[src["id"]] == src["name"]
            groups.setdefault(src["name"], "B_District")
    return groups


def stage(folder, ref):
    """One bounded Blender mesh at a time. Preserve authored material and UV splits."""
    folder.mkdir(exist_ok=True, parents=True)
    ledger, palette = [], {}

    def save(n, name, group, part, source_tris):
        points = (part.vertices - ref)[:, (0, 2, 1)].copy()
        points[:, 2] *= -1
        if not len(part.faces):
            return
        a, b = points.min(0), points.max(0)
        if b[0] < -950 or a[0] > 1020 or b[2] < -470 or a[2] > 440:
            return
        for key in part.slots:
            if key not in palette:
                texture, rgb = albedo(key)
                palette[key] = [texture, rgb.tolist()]
        fields = dict(points=points, faces=part.faces, materials=part.indices, sharp=part.sharp)
        if part.uv is not None:
            fields["uv"] = part.uv
        np.savez(folder / f"{n}.npz", **fields)
        ledger.append(dict(id=n, name=name, group=group, slots=part.slots, bounds=np.r_[a, b].tolist(),
                           source=source_tris, triangles=len(part.faces), uv=part.uv is not None))

    for i, (name, group) in enumerate(selection().items()):
        kind, _, settings, mods, *_ = OBJECTS[name]
        if settings["hide_render"] or any(mod[0] == "NODES" for mod in mods):
            continue
        n = ORDINAL[name]
        if kind == "FONT":
            if not group.startswith("B_District"):
                part = lettering(name)
                save(n, name, "D_Signs_" + group[2:], part, len(part.faces))
            continue
        if kind != "MESH":
            continue
        data = geometry(name)
        if not data.tris:
            continue
        # Large height fields must preserve every vertex here. The common
        # terrain TIN and border constraints are evaluated in surfaces.py.
        part = reduce_mesh(data, group.startswith("B_") and n not in (540, 5610))
        save(n, name, group, part, data.tris)
        if group == "B_RiversideArch":
            for j, angle in enumerate((0, np.pi)):
                place = (matrix(name) @ Matrix.Rotation(angle, 4, "Z")
                         @ Matrix.Translation((0, -.105, 4.035)) @ Matrix.Rotation(np.pi / 2, 4, "X"))
                sign = lettering("字 · 府學年千", "院書麓岳", place)
                save(-1 - j, "书院牌坊 · 题额", "D_Signs_Riverside", sign, len(sign.faces))
        if i % 50 == 0:
            print(f"Staged {i}: {name}", flush=True)
        del part, data
    assert set(RESTORED).issubset({v["id"] for v in ledger})
    (folder / "ledger.json").write_text(json.dumps(dict(origin=ref.tolist(), objects=ledger,
                                                        palette=palette), ensure_ascii=False), encoding="utf8")
    print(f"Staged {len(ledger)} objects, {sum(t['triangles'] for t in ledger):,} triangles", flush=True)


def extract_prop(key):
    if key == "prop_bike":
        data = geometry("L_bike_00", local=True)
        parts = [reduce_mesh(data, True)]
    elif key == "prop_stall":
        name = "NW5 · 临时摊 07 · 长沙米粉"
        parts = []
        for n in (name, "NW5 · 长沙米粉", "NW5 · 长沙米粉.001"):
            data = geometry(n, local=True)
            data.vertices = transform(data.vertices, matrix(name).inverted() @ matrix(n))
            parts.append(reduce_mesh(data))
    elif key == "prop_bench":
        data = geometry("后湖 · 低位垂柳 · 座椅与园灯")
        mask = inside(data.centres(), (-304, -300, -1357, -1354)) & np.isin(data.material, [3, 4, 6, 7])
        data = data.select(mask)
        boards = data.vertices[data.corners[data.starts[data.material == 6][0]:][:2]]
        dx, dy, _ = boards[1] - boards[0]
        angle = np.arctan2(dy, dx)
        c, s = np.cos(angle), np.sin(angle)
        data.vertices = (data.vertices - boards[0]) @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], np.float32)
        parts = [reduce_mesh(data)]
    else:
        data = geometry("兰芷路 · 路牌及花箱")
        starts = np.flatnonzero((data.material == 1) & (np.roll(data.material, 1) != 1))
        boxes = starts[data.centres()[starts, 1] < -60]
        mask = np.zeros(len(data.starts), bool)
        mask[boxes[0]:boxes[1]] = True
        data = data.select(mask)
        parts = [reduce_mesh(data)]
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

    stage(output, origin())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("slice", choices=SLICES)
    parser.add_argument("output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    run(args.slice, args.output.resolve())
