"""Low-overhead interchange for the final Meshopt encoder and map renderer."""
from collections import defaultdict

import numpy as np

from architecture import CACHE, PALETTE, write
from geometry_ops import CHUNKS, Ground, partition, valid


EXTRA = {
    "HoneyOak": [0.46, 0.245, 0.109], "Ashlar": [.64, .622, .532],
    "StepEdge": [.93, .75, .4], "WarmTrim": [1., .75, .36],
    "Granite": [.44, .448, .425], "StationBlue": [.038, .116, .223],
    "Water": [.04, .33, .42], "Vermilion": [.756, .107, .048],
    "Graphite": [.062, .086, .102], "Glass": [.46, .796, .87],
}


def pigment(key):
    return EXTRA[key] if key in EXTRA else PALETTE[key][1]


def palette(slots):
    return np.asarray([pigment(k) for k in slots])


class Batch:
    """Names and collision layers stay distinct. Geometry batches use one material."""
    def __init__(self, target):
        self.target = target
        self.visual = defaultdict(list)
        self.instances = defaultdict(list)
        self.collision = defaultdict(list)

    def faces(self, name, t, rgb, material, chunk=None):
        if not len(t):
            return
        if isinstance(rgb, str):
            rgb = pigment(rgb)
        rgb = np.broadcast_to(rgb, (len(t), 3))
        if chunk is None:
            for owner, tri, indices in partition(t):
                self.faces(name, tri, rgb[indices], material, owner)
            return
        data = np.column_stack((t.reshape(-1, 9), rgb)).astype(np.float32)
        self.visual[chunk, name, material].append(data)

    def repeated(self, chunk, name, prototype, transforms):
        if len(transforms):
            self.instances[chunk, name, prototype].append(transforms.astype(np.float32))

    def collider(self, name, t, chunk=None):
        if chunk is None:
            for owner, tri, _ in partition(t):
                self.collider(name, tri, owner)
            return
        if len(t):
            self.collision[chunk, name].append(t.astype(np.float32))

    def ground(self):
        return Ground(np.concatenate([t for (owner, name), parts in self.collision.items()
                                      if name.startswith(("S_", "B_Col_Denggao")) for t in parts]))

    def save(self):
        root = CACHE / self.target
        root.mkdir(exist_ok=True)
        rows = []
        for kind, batches in (("visual", self.visual), ("instances", self.instances),
                              ("collision", self.collision)):
            total = 0
            for keys, parts in batches.items():
                data = np.concatenate(parts)
                if kind == "collision":
                    data = data[valid(data)]
                    if not len(data):
                        continue
                    # A single source triangle may be referenced by two collections.
                    # Drop exact duplicates only. Shared positions remain bit exact.
                    k = np.sort(data.view("V12").reshape(-1, 3), axis=1)
                    keep = np.unique(k.view("V36").ravel(), return_index=True)[1]
                    data = data[np.sort(keep)]
                elif kind == "visual":
                    data = data[valid(data[:, :9].reshape(-1, 3, 3))]
                if not len(data):
                    continue
                total += len(data)
                name = f"{len(rows):03}.bin"
                data.astype("<f4", copy=False).tofile(root / name)
                rows.append(dict(kind=kind, chunk=keys[0], name=keys[1], file=name,
                                 material=keys[2] if len(keys) > 2 else None, count=len(data)))
            print(self.target, kind, len(batches), total, flush=True)
        write(root / "batches.json", rows)
