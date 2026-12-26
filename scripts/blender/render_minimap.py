"""Render an exact 1:1 North-Up orthographic top-down campus minimap in Blender 5.3.

World frame bounds: minX=-420, maxX=1010, minZ=-470, maxZ=440 (1430m x 910m).
Output resolution: 1600 x 1018 px -> converted to WebP (<= 250 KB).
"""

from pathlib import Path
import argparse
import json
import sys

import bpy
import bmesh
from mathutils import Vector

CHUNKS = ("core_plaza", "yuelu_academy", "peach_lake_east", "south_engineering")
BOUNDS = {"minX": -420.0, "maxX": 1010.0, "minZ": -470.0, "maxZ": 440.0}
RES_X = 1600
RES_Y = 1018


def add_tree_canopies(trees_json: Path):
    """Place crisp emerald canopy discs at the real sampled tree positions for map readability."""
    if not trees_json.is_file():
        return
    trees = json.loads(trees_json.read_text(encoding="utf8"))
    if not trees:
        return
    bm = bmesh.new()
    color_layer = bm.loops.layers.color.new("Tint")
    palette = {
        "camphor":   (0.11, 0.36, 0.13, 1.0),
        "courtyard": (0.16, 0.42, 0.14, 1.0),
        "ginkgo":    (0.48, 0.44, 0.10, 1.0),
        "willow":    (0.14, 0.45, 0.17, 1.0),
    }
    for t in trees:
        wx, wy, wz = t["position"]
        r = max(2.2, float(t.get("canopyRadius", 3.2)) * 0.92)
        h = float(t.get("height", 8.5))
        # In Blender Z-up after glTF Y-up import: (bx, by, bz) = (wx, -wz, wy)
        cx, cy, cz = wx, -wz, wy + h * 0.72
        ret = bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=8,
            radius1=r, radius2=r * 0.35, depth=1.6,
        )
        col = palette.get(t.get("prototypeId", "camphor"), palette["camphor"])
        for v in ret["verts"]:
            v.co += Vector((cx, cy, cz))
            for f in v.link_faces:
                f.smooth = True
                for loop in f.loops:
                    loop[color_layer] = col
    mesh = bpy.data.meshes.new("MinimapTrees")
    bm.to_mesh(mesh)
    bm.free()
    mat = bpy.data.materials.new("MinimapTreesMat")
    nodes = mat.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.9
    vc = nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Tint"
    mat.node_tree.links.new(vc.outputs["Color"], shader.inputs["Base Color"])
    mesh.materials.append(mat)
    mesh.color_attributes.active_color = mesh.color_attributes["Tint"]
    obj = bpy.data.objects.new("MinimapTrees", mesh)
    bpy.context.collection.objects.link(obj)
    print(f"Added {len(trees)} tree canopies to minimap", flush=True)


def render(input_dir: Path, trees_json: Path, output_png: Path):
    assert bpy.app.background
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"

    # Import all 4 extracted visual chunks (raw GLBs from cache)
    loaded = 0
    for cid in CHUNKS:
        glb = input_dir / f"{cid}.glb"
        if not glb.is_file():
            glb = input_dir / f"chunk_{cid}.glb"
        if not glb.is_file():
            raise FileNotFoundError(f"Missing chunk GLB for minimap: {glb}")
        bpy.ops.import_scene.gltf(filepath=str(glb))
        loaded += 1
        print(f"Loaded {glb.name} for minimap", flush=True)

    add_tree_canopies(trees_json)

    # Ensure vertex-color-tinted materials show brightly under Cycles
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        # Ensure vertex colors ("Tint" / "COLOR_0") multiply into Base Color if not linked
        has_vc = any(n.type in ("VERTEX_COLOR", "ATTRIBUTE") for n in nodes)
        if not has_vc:
            vc = nodes.new("ShaderNodeVertexColor")
            vc.layer_name = "Tint"
            base_in = bsdf.inputs["Base Color"]
            if base_in.is_linked:
                src_socket = base_in.links[0].from_socket
                mix = nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                mix.inputs["Factor"].default_value = 1.0
                links.new(src_socket, mix.inputs["A"])
                links.new(vc.outputs["Color"], mix.inputs["B"])
                links.new(mix.outputs["Result"], base_in)
            else:
                links.new(vc.outputs["Color"], base_in)
        bsdf.inputs["Roughness"].default_value = 0.85

    # Exact North-Up orthographic top-down camera
    # In Blender Z-up after glTF Y-up import: bx = wx, by = -wz, bz = wy
    cx = (BOUNDS["minX"] + BOUNDS["maxX"]) * 0.5        # 295.0
    cy = -(BOUNDS["minZ"] + BOUNDS["maxZ"]) * 0.5       # +15.0
    width = BOUNDS["maxX"] - BOUNDS["minX"]             # 1430.0

    cam_data = bpy.data.cameras.new("MinimapCam")
    cam_data.type = "ORTHO"
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.ortho_scale = width
    cam_data.clip_start = 1.0
    cam_data.clip_end = 1000.0
    cam_obj = bpy.data.objects.new("MinimapCam", cam_data)
    cam_obj.location = (cx, cy, 420.0)
    cam_obj.rotation_euler = (0.0, 0.0, 0.0)  # looks straight -Z, +Y = up (-Z world = North!)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # Bright crisp daytime sun + soft sky fill for clear architectural readability
    world = bpy.data.worlds.new("MinimapWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.78, 0.86, 0.92, 1.0)
        bg.inputs["Strength"].default_value = 1.15
    scene.world = world

    sun_data = bpy.data.lights.new("MinimapSun", type="SUN")
    sun_data.energy = 3.0
    sun_data.angle = 0.08
    sun_data.color = (1.0, 0.97, 0.91)
    sun_obj = bpy.data.objects.new("MinimapSun", sun_data)
    sun_obj.rotation_euler = (0.52, 0.22, -0.58)
    bpy.context.collection.objects.link(sun_obj)

    # Render with Cycles CPU (fast, deterministic headless, crisp shadows, no GPU driver flakiness)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1
    scene.cycles.transparent_max_bounces = 2

    scene.render.resolution_x = RES_X
    scene.render.resolution_y = RES_Y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.15

    output_png.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(output_png)
    bpy.ops.render.render(write_still=True)
    if not output_png.is_file():
        raise RuntimeError(f"Minimap PNG was not written to {output_png}")
    print(f"Rendered 1:1 North-Up minimap PNG: {output_png} ({output_png.stat().st_size:,} bytes)", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--trees-json", type=Path, required=True)
    parser.add_argument("--output-png", type=Path, required=True)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    render(args.input_dir.resolve(), args.trees_json.resolve(), args.output_png.resolve())
