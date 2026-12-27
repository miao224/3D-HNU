"""Index full-precision world surfaces and build DigitalHNU WebP textures.

Neither the generic glTF quantizer nor a per-chunk floating origin can keep
shared boundary positions bit-identical. Keep those in float32 all the way
into the lossless Meshopt stream. Use a common millimetre grid for trim only.
"""
from collections import defaultdict
from pathlib import Path
import os

import numpy as np
from PIL import Image

from architecture import CACHE, read, write
from geometry_ops import valid, solid, floor

SOURCE = Path(os.getenv("DIGITALHNU_SOURCE",
    r"D:\3D校园\建模\来自httpsgithub.comRiverFloodCityDigitalHNU\DigitalHNU-main")) / "source"
TARGET = CACHE / "streams"
TEXTURES = {
    "grass": (0, 9.), "asphalt": (2, 5.6), "masonry": (4, 4.25), "paving": (42, 4.),
    "brick": (44, 3.6), "tile": (46, 2.7),
}


def bake_maps():
    """Keep linear tints independent from the sRGB detail and roughness."""
    for tag, (base, _) in TEXTURES.items():
        # 00, 02 etc. are the actual PBR image pairs in the source database.
        src = SOURCE / "textures"
        albedo = Image.open(src / f"{base:02}.jpg").convert("RGB")
        a = np.array(albedo.resize((1024, 1024), Image.Resampling.LANCZOS), float)
        ratio = a / a.mean((0, 1))
        level = .34 if tag in ("paving", "tile", "brick") else .25
        rgb = np.clip(228 * (1 + level*(ratio-1)), 4, 255).astype(np.uint8)
        Image.fromarray(rgb).save(TARGET / f"{tag}.webp", quality=61, method=6)
        rough = Image.open(src / f"{base+1:02}.jpg").convert("L")
        rough = np.array(rough.resize((384, 384), Image.Resampling.LANCZOS), float)
        orm = np.zeros(rough.shape + (3,), np.uint8)
        orm[:, :, 0] = 255
        orm[:, :, 1] = np.clip(.79*rough + 65, 110, 255)
        Image.fromarray(orm).save(TARGET / f"{tag}-orm.webp", quality=66, method=6)


def prototype(tag):
    from planting import FAMILIES, prototype as sample
    if tag in FAMILIES:
        return sample(tag)
    if tag in ("box", "stoneBox"):
        return solid(-.5, .5, -.5, .5, -.5, .5)
    if tag == "quad":
        return floor(-.5, .5, -.5, .5)
    import re
    profile, count = re.fullmatch(r"([a-z]+)(\d+)", tag).groups()
    sides = int(count)
    phi = np.arange(sides)*2*np.pi/sides
    ring = np.column_stack([np.cos(phi), np.full(sides, -.5), np.sin(phi)])
    r = {"tube": 1., "taper": .81, "cone": .9, "cap": .68}[profile]
    upper = ring*[r, -1., r]
    t = []
    for i in range(sides):
        t.extend([[ring[i-1], upper[i-1], upper[i]], [ring[i-1], upper[i], ring[i]]])
    for i in range(2, sides):
        t.extend([[ring[0], ring[i-1], ring[i]], [upper[0], upper[i], upper[i-1]]])
    return np.array(t)


def uvs(t, tile):
    """Metre-accurate face projection with shared UVs on adjacent triangles."""
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    dominant = np.abs(n).argmax(1)
    uv = t[:, :, [0, 2]].copy()
    for axis, horizontal in [(0, 2), (2, 0)]:
        mask = dominant == axis
        uv[mask, :, 0] = t[mask, :, horizontal]
        uv[mask, :, 1] = -t[mask, :, 1]
    return np.rint(uv.reshape(-1, 2)*1024/tile)/1024


def poses(tag, values):
    # Group repeating lengths and rotations as runs. This is a lossless
    # rearrangement of the same transforms and colours, not a spatial LOD.
    p = values[:, :3]
    organic = tag in ("leaf", "cedar", "topiary", "sedge", "shore")
    precision = 128 if organic else 512
    p[:] = np.rint(p * precision)/precision
    scale = values[:, 7:10]
    grid = np.where(scale < .032, 2048, 512)
    if organic:
        grid = np.full_like(scale, 128)
    scale[:] = np.maximum(1, np.rint(scale*grid))/grid
    # Clean numerical scatter on a repeated axis. Keep the original on
    # long beams and broad walls to avoid any visible shift at their ends.
    rot = values[:, 3:7]
    rounded = np.rint(rot * 4096)
    rounded /= np.linalg.norm(rounded, axis=1)[:, None]
    deviation = np.linalg.norm(rounded - rot, axis=1)*scale.max(1)
    rot[deviation < .0008] = rounded[deviation < .0008]
    q = np.rint(rot * 32767).astype("<i2")
    col = np.full((len(values), 4), 255, np.uint8)
    col[:, :3] = np.clip(np.rint(values[:, 10:]*255), 0, 255).astype(np.uint8)
    order = np.lexsort((p[:, 1], p[:, 2], p[:, 0], values[:, 7], values[:, 8],
                        values[:, 9], q[:, 1], q[:, 0], q[:, 2], col.view("<u4").ravel()))
    if tag != "quad" and not organic:
        order = np.lexsort((q[:, 2], q[:, 0], q[:, 1], scale[:, 0], scale[:, 2], scale[:, 1],
                            col.view("<u4").ravel()))
    if organic:
        order = np.lexsort((p[:, 1], p[:, 0], p[:, 2], q[:, 1], q[:, 3], col.view("<u4").ravel()))
    return {"TRANSLATION": values[order, :3], "SCALE": values[order, 7:10],
            "ROTATION": q[order], "_COLOR_0": col[order]}


def index(tris, colors, mat, exact):
    t = np.asarray(tris, dtype="<f4")
    if not exact:
        t = np.rint(t*512)/512
        keep = valid(t)
        t = t[keep]
        colors = colors[keep]
    fields = {"POSITION": t.reshape(-1, 3)}
    if colors is not None:
        rgba = np.full((len(t), 4), 255, np.uint8)
        rgba[:, :3] = np.clip(np.rint(colors*255), 0, 255)
        fields["COLOR_0"] = np.repeat(rgba, 3, axis=0)
    if mat in TEXTURES:
        fields["TEXCOORD_0"] = uvs(t, TEXTURES[mat][1])
    # Compact only identical vertex tuples. Preserve colour seams and UVs.
    record = np.column_stack([np.ascontiguousarray(v).view("u4") for v in fields.values()])
    unique, first, inv = np.unique(record.view(f"V{record.strides[0]}").ravel(),
                                   return_inverse=True, return_index=True)
    # Retain the source's excellent locality for connected primitives.
    order = np.argsort(first)
    reindex = np.empty(len(order), dtype="<u4")
    reindex[order] = np.arange(len(order))
    return {**{k: v[first[order]] for k, v in fields.items()}, "indices": reindex[inv.ravel()]}


def collect():
    batches = defaultdict(list)
    for source in ("outdoor", "shells", "walls"):
        root = CACHE/source
        for item in read(root/"batches.json"):
            kind, name, mat = (item[k] for k in ("kind", "name", "material"))
            width = {"collision": 9, "visual": 12, "instances": 13}[kind]
            data = np.fromfile(root/item["file"], "<f4").reshape(-1, width)
            if kind == "visual":
                if name == "S_Walks":
                    mat = "paving"
                if name in ("B_StationFinish", "B_WestExit", "B_DeckFascia", "B_ShoreRamp",
                            "B_Vestibules", "B_Fulin"):
                    name = {"lit": "D_Glow", "glass": "B_Glazing"}.get(mat, "B_"+mat.title())
                if name == "S_Stadium" and item["chunk"] != "core_plaza":
                    name = "B_" + mat.title()
                if name == "D_Signs":
                    mat = "pigment"
            if kind == "instances":
                if len(data) < 45:
                    # Low-frequency moulds are cheaper in the main draw.
                    # Expand their full profile, never substitute a prism.
                    from scipy.spatial.transform import Rotation
                    t = prototype(mat)
                    matrix = Rotation.from_quat(data[:, 3:7]).as_matrix()
                    local = np.einsum("nij,ntbj->ntbi", matrix, t[None] * data[:, None, None, 7:10])
                    world = local + data[:, None, None, :3]
                    data = np.column_stack((world.reshape(-1, 9),
                            np.repeat(data[:, 10:13], len(t), axis=0))).astype("<f4")
                    kind, name, mat = "visual", "B_Pigment", "pigment"
                else:
                    name += "_" + mat
            key = (item["chunk"], kind, name, mat)
            batches[key].append(data)
    for key, pieces in batches.items():
        yield key, np.concatenate(pieces)


def build():
    TARGET.mkdir(exist_ok=True)
    bake_maps()
    rows = []
    for (chunk, kind, name, mat), data in collect():
        if kind == "instances":
            if mat == "stoneBox":
                t = prototype(mat).astype("<f4")
                n = np.cross(t[:, 1]-t[:, 0], t[:, 2]-t[:, 0])
                fields = {"POSITION": t.reshape(-1, 3), "NORMAL": np.repeat(n, 3, axis=0),
                          "TEXCOORD_0": uvs(t, 1.) + .5, "indices": np.arange(36, dtype="<u4")}
            else:
                fields = index(prototype(mat), None, None, True)
            fields.update(poses(mat, data))
        else:
            colors = data[:, 9:] if kind == "visual" else None
            fields = index(data[:, :9].reshape(-1, 3, 3), colors, mat,
                           kind == "collision" or name.startswith("S_"))
        out = {}
        for semantic, stream in fields.items():
            name_bin = f"{len(rows):03}-{semantic}.bin"
            stream.tofile(TARGET/name_bin)
            out[semantic] = dict(count=len(stream), file=name_bin)
        rows.append(dict(name=name, mat=mat, kind=kind, chunk=chunk, fields=out))
    write(TARGET/"streams.json", rows)
    print("Encoded", len(rows), "indexed meshes")


if __name__ == "__main__":
    build()
