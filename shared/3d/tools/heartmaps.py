"""
Shared by the scripts that paint maps of the 3D heart's UV atlas from heart.glb
(make-heart-infarct-maps.py, make-heart-territories.py): reading the binary glTF, and finding the
atlas pixels a triangle covers. Plain Python with numpy; no Blender.
"""

import json
import struct
import sys

import numpy as np

# The realistic outer skin, split from the artist's `hear` into myocardium and veins; the coronary
# branches (coro_*, see coronary_meshes) lie on it and darken with it. All use one texture atlas (the
# cutaway skin has its own). Keep in step with INFARCT_MESHES in tools/blender/cardiosim_heart/validate.py.
HEART_MESHES = ("heart_real_myocardium", "heart_real_veins")

COMPONENT = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
COMPONENT_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
NUM = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_glb(path):
    """Returns (gltf json, BIN chunk bytes)."""
    with open(path, "rb") as f:
        _magic, _ver, length = struct.unpack("<III", f.read(12))
        chunks = []
        while f.tell() < length:
            clen, ctype = struct.unpack("<II", f.read(8))
            chunks.append((ctype, f.read(clen)))
    gltf = json.loads(next(d for t, d in chunks if t == 0x4E4F534A).decode("utf-8"))
    return gltf, next(d for t, d in chunks if t == 0x004E4942)


def accessor(gltf, blob, index):
    acc = gltf["accessors"][index]
    view = gltf["bufferViews"][acc["bufferView"]]
    fmt = COMPONENT[acc["componentType"]]
    size = COMPONENT_SIZE[acc["componentType"]]
    n = NUM[acc["type"]]
    stride = view.get("byteStride") or size * n
    base = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    raw = np.frombuffer(blob, dtype=np.uint8)
    out = np.zeros((acc["count"], n), dtype=np.dtype(fmt))
    for k in range(acc["count"]):
        start = base + k * stride
        out[k] = np.frombuffer(raw[start:start + size * n].tobytes(), dtype=np.dtype(fmt), count=n)
    return out.reshape(-1) if n == 1 else out


def local_matrix(node):
    """A node's local 4x4 transform. glTF stores it either as a column-major `matrix` (3ds Max
    exports do) or as separate `translation` / `rotation` / `scale` (Blender exports do); missing
    parts are identity. The 3ds Max heart's vertices are in millimetres with a 0.001 node scale, so
    ignoring either form makes the heart 1000x too big and a territory lands in the wrong place."""
    if "matrix" in node:
        return np.array(node["matrix"], dtype=np.float64).reshape(4, 4).T
    x, y, z, w = node.get("rotation", (0.0, 0.0, 0.0, 1.0))
    rot = np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])
    m = np.eye(4)
    m[:3, :3] = rot * np.asarray(node.get("scale", (1.0, 1.0, 1.0)), dtype=np.float64)  # R @ diag(S)
    m[:3, 3] = node.get("translation", (0.0, 0.0, 0.0))
    return m


def mesh_world(gltf, blob, name):
    """World-space positions, triangle indices and UVs of the named mesh."""
    nodes = gltf["nodes"]
    children = {c for n in nodes for c in n.get("children", [])}
    ident = np.eye(4)
    found = []

    def walk(i, parent):
        node = nodes[i]
        world = parent @ local_matrix(node)
        if node.get("mesh") is not None and gltf["meshes"][node["mesh"]].get("name") == name:
            for prim in gltf["meshes"][node["mesh"]]["primitives"]:
                pos = accessor(gltf, blob, prim["attributes"]["POSITION"]).astype(np.float64)
                found.append((
                    (world[:3, :3] @ pos.T).T + world[:3, 3],
                    accessor(gltf, blob, prim["indices"]).astype(np.int64).reshape(-1, 3),
                    accessor(gltf, blob, prim["attributes"]["TEXCOORD_0"]).astype(np.float64),
                ))
        for c in node.get("children", []):
            walk(c, world)

    for i in range(len(nodes)):
        if i not in children:
            walk(i, ident)
    if not found:
        sys.exit(f"mesh {name!r} not found in the model")
    if len(found) > 1:
        sys.exit(f"mesh {name!r} has {len(found)} primitives; this script assumes one")
    return found[0]


def coronary_meshes(gltf):
    """The names of the coronary branch meshes, coro_<CODE>_<n>."""
    return tuple(sorted(m["name"] for m in gltf["meshes"] if m.get("name", "").startswith("coro_")))


def skin_world(gltf, blob, names):
    """mesh_world() of several meshes joined into one (positions, triangles, UVs)."""
    parts = [mesh_world(gltf, blob, name) for name in names]
    offsets = np.cumsum([0] + [len(V) for V, _, _ in parts[:-1]])
    return (np.concatenate([V for V, _, _ in parts]),
            np.concatenate([T + off for (_, T, _), off in zip(parts, offsets)]),
            np.concatenate([uv for _, _, uv in parts]))


def triangle_pixels(p, width, height, eps):
    """The pixels of a width x height raster that the triangle with corners `p` (3 x 2, pixel
    coordinates) covers: (x0, y0, l0, l1, l2, inside) over its bounding box, where l* are the
    barycentric weights and `inside` flags the pixels with all of them >= eps (negative: bleed a
    hair past the edge). None for a degenerate triangle or one off the raster."""
    x0, x1 = max(int(np.floor(p[:, 0].min())), 0), min(int(np.ceil(p[:, 0].max())), width - 1)
    y0, y1 = max(int(np.floor(p[:, 1].min())), 0), min(int(np.ceil(p[:, 1].max())), height - 1)
    if x1 < x0 or y1 < y0:
        return None
    det = (p[1, 1] - p[2, 1]) * (p[0, 0] - p[2, 0]) + (p[2, 0] - p[1, 0]) * (p[0, 1] - p[2, 1])
    if abs(det) < 1e-9:
        return None
    gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
    l0 = ((p[1, 1] - p[2, 1]) * (gx - p[2, 0]) + (p[2, 0] - p[1, 0]) * (gy - p[2, 1])) / det
    l1 = ((p[2, 1] - p[0, 1]) * (gx - p[2, 0]) + (p[0, 0] - p[2, 0]) * (gy - p[2, 1])) / det
    l2 = 1 - l0 - l1
    inside = (l0 >= eps) & (l1 >= eps) & (l2 >= eps)
    return x0, y0, l0, l1, l2, inside
