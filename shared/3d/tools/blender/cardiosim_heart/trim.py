"""Shortens coronary branches in the exported heart.glb (customer's answer on plan stage 3: the first
diagonal branch of the model runs much further into the lateral wall than a real one does).

The artery tubes lie on an unbroken muscle surface, so taking the end of a tube away leaves nothing
behind it: a tube is cut off by a plane and the far side is dropped. This works on the .glb file itself,
with numpy and no Blender, so the same code runs after the Blender export (cli.py) and by hand on a
heart.glb that is already built (tools/trim-coronaries.py). Running it twice changes nothing.

"coronaries" -> "trims" in source/heart.build.json, one entry per branch:

    { "code": "D1", "at": [x, y, z], "toward": [x, y, z] }

Every coro_<CODE>_<n> mesh of that code loses the faces whose centre lies on the side of the plane
through "at" that "toward" points to (glTF metres, like the rest of the file). A piece cut off from
the rest of the tube goes too: only the biggest connected piece of what is left stays. Morph targets
(the `beat` clip and the platform probe) are cut to the same vertices; the plane is tested on the
shape at rest.
"""

import json
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

KEY = "trims"
COMPONENT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
JSON_CHUNK, BIN_CHUNK = 0x4E4F534A, 0x004E4942


class TrimError(Exception):
    """heart.build.json asks for something the model cannot do."""


# ----------------------------------------------------------------------------- heart.build.json


def settings(cfg: dict) -> list[dict]:
    """The "trims" of heart.build.json, checked: [{code, at, normal}], normal a unit vector."""
    entries = (cfg.get("coronaries") or {}).get(KEY) or []
    out, seen = [], set()
    point = lambda v: isinstance(v, list) and len(v) == 3 and all(isinstance(c, (int, float)) for c in v)
    for i, e in enumerate(entries):
        where = f"heart.build.json \"coronaries\" \"{KEY}\"[{i}]"
        if not (isinstance(e, dict) and isinstance(e.get("code"), str) and point(e.get("at")) and point(e.get("toward"))):
            raise TrimError(f"{where} needs \"code\" and the points \"at\" and \"toward\" ([x, y, z] in glTF metres)")
        if e["code"] in seen:
            raise TrimError(f"{where}: one trim per code, {e['code']} is listed twice")
        seen.add(e["code"])
        at, toward = np.array(e["at"], float), np.array(e["toward"], float)
        length = float(np.linalg.norm(toward - at))
        if length == 0:
            raise TrimError(f"{where}: \"toward\" must lie apart from \"at\"")
        out.append({"code": e["code"], "at": at, "normal": (toward - at) / length})
    return out


# ----------------------------------------------------------------------------- the .glb container


def read_glb(path: Path) -> tuple[dict, bytes]:
    data = Path(path).read_bytes()
    magic, _version, length = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF":
        raise TrimError(f"{path} is not a binary glTF file")
    gltf = blob = None
    at = 12
    while at < length:
        size, kind = struct.unpack_from("<II", data, at)
        chunk = data[at + 8:at + 8 + size]
        if kind == JSON_CHUNK:
            gltf = json.loads(chunk.decode("utf-8"))
        elif kind == BIN_CHUNK:
            blob = chunk
        at += 8 + size
    if gltf is None or blob is None:
        raise TrimError(f"{path} has no JSON or BIN chunk")
    return gltf, blob


def write_glb(path: Path, gltf: dict, blob: bytes) -> None:
    text = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    blob += b"\0" * (-len(blob) % 4)
    total = 12 + 8 + len(text) + 8 + len(blob)
    Path(path).write_bytes(
        struct.pack("<4sII", b"glTF", 2, total)
        + struct.pack("<II", len(text), JSON_CHUNK) + text
        + struct.pack("<II", len(blob), BIN_CHUNK) + blob)


def read_accessor(gltf: dict, blob: bytes, index: int) -> np.ndarray:
    acc = gltf["accessors"][index]
    view = gltf["bufferViews"][acc["bufferView"]]
    if acc.get("sparse") or view.get("byteStride"):
        raise TrimError(f"accessor {index} is sparse or interleaved; this reader does not handle those")
    dtype, width = COMPONENT[acc["componentType"]], WIDTH[acc["type"]]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    out = np.frombuffer(blob, dtype=dtype, count=acc["count"] * width, offset=start)
    return out.reshape(-1, width) if width > 1 else out


def _world_matrices(gltf: dict) -> dict:
    """{node index: 4x4 world matrix}, for the nodes that carry a mesh."""
    nodes = gltf["nodes"]
    parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}

    def local(n):
        if "matrix" in n:
            return np.array(n["matrix"], float).reshape(4, 4).T
        x, y, z, w = n.get("rotation", (0.0, 0.0, 0.0, 1.0))
        rot = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        m = np.eye(4)
        m[:3, :3] = rot * np.asarray(n.get("scale", (1.0, 1.0, 1.0)), float)
        m[:3, 3] = n.get("translation", (0.0, 0.0, 0.0))
        return m

    def world(i):
        return local(nodes[i]) if i not in parent else world(parent[i]) @ local(nodes[i])

    return {i: world(i) for i, n in enumerate(nodes) if n.get("mesh") is not None}


# ----------------------------------------------------------------------------- trimming


@dataclass
class Sparse:
    """New contents of a sparse accessor: `values` at the vertices `at`, zero at the rest of `count`."""
    at: np.ndarray
    values: np.ndarray
    count: int

    def dense(self) -> np.ndarray:
        out = np.zeros((self.count, self.values.shape[1]), self.values.dtype)
        out[self.at] = self.values
        return out


def _biggest_piece(faces: np.ndarray, positions: np.ndarray) -> np.ndarray:
    """Mask over `faces` of the largest piece that is connected through shared points (points that
    coincide, as at a UV seam, count as one)."""
    _, welded = np.unique(np.round(positions * 1e5).astype(np.int64), axis=0, return_inverse=True)
    welded = welded.reshape(-1)
    root = np.arange(welded.max() + 1)

    def find(a):
        while root[a] != a:
            root[a] = root[root[a]]
            a = root[a]
        return a

    for tri in welded[faces]:
        first = find(tri[0])
        for other in tri[1:]:
            root[find(other)] = first
    label = np.array([find(t[0]) for t in welded[faces]])
    ids, counts = np.unique(label, return_counts=True)
    return label == ids[counts.argmax()]


def _cut_sparse(gltf: dict, blob: bytes, index: int, used: np.ndarray) -> Sparse:
    """The sparse accessor `index` (a morph target: only the vertices that move are stored) cut to the
    vertices `used`."""
    acc = gltf["accessors"][index]
    sparse = acc["sparse"]
    if "bufferView" in acc:
        raise TrimError(f"accessor {index} is sparse over a base view; trimming does not handle those")

    def read(part, kind, width):
        view = gltf["bufferViews"][part["bufferView"]]
        start = view.get("byteOffset", 0) + part.get("byteOffset", 0)
        return np.frombuffer(blob, dtype=COMPONENT[kind], count=sparse["count"] * width, offset=start).reshape(-1, width)

    at = read(sparse["indices"], sparse["indices"]["componentType"], 1)[:, 0]
    values = read(sparse["values"], acc["componentType"], WIDTH[acc["type"]])
    keep = np.isin(at, used)
    cut = Sparse(np.searchsorted(used, at[keep]).astype(at.dtype), values[keep], len(used))
    if not keep.any():  # nothing left moves: glTF has no empty views, so the first vertex gets its zero
        cut = Sparse(np.zeros(1, at.dtype), np.zeros((1, values.shape[1]), values.dtype), len(used))
    return cut


def _cut_mesh(gltf: dict, blob: bytes, mesh: dict, world: np.ndarray, trim: dict) -> dict | None:
    """{accessor index: new array, or Sparse} for the primitive of `mesh` once cut, or None when nothing
    is beyond the plane."""
    (prim,) = mesh["primitives"]
    attrs = {name: read_accessor(gltf, blob, i) for name, i in prim["attributes"].items()}
    faces = read_accessor(gltf, blob, prim["indices"]).astype(np.int64).reshape(-1, 3)
    positions = attrs["POSITION"].astype(np.float64)
    placed = positions @ world[:3, :3].T + world[:3, 3]
    beyond = (placed[faces].mean(axis=1) - trim["at"]) @ trim["normal"] > 0
    if not beyond.any():
        return None
    if beyond.all():
        raise TrimError(f"the trim of {trim['code']} takes away all of {mesh['name']}: check \"at\" and \"toward\"")
    faces = faces[~beyond]
    faces = faces[_biggest_piece(faces, placed)]
    used, renumbered = np.unique(faces, return_inverse=True)
    out = {prim["indices"]: renumbered.reshape(-1).astype(read_accessor(gltf, blob, prim["indices"]).dtype)}
    if len(used) > 65535 and out[prim["indices"]].dtype == np.uint16:
        out[prim["indices"]] = out[prim["indices"]].astype(np.uint32)
    for i in prim["attributes"].values():
        out[i] = read_accessor(gltf, blob, i)[used]
    for i in (i for target in prim.get("targets", []) for i in target.values()):
        sparse = "sparse" in gltf["accessors"][i]
        out[i] = _cut_sparse(gltf, blob, i, used) if sparse else read_accessor(gltf, blob, i)[used]
    return out


def apply(cfg: dict, glb: Path) -> list[str]:
    """Trims the branches heart.build.json asks for, in the file `glb`. Returns notes; the file is
    written only when something was cut."""
    trims = settings(cfg)
    if not trims:
        return []
    gltf, blob = read_glb(glb)
    worlds = _world_matrices(gltf)
    nodes_of = {}
    for i, n in enumerate(gltf["nodes"]):
        if n.get("mesh") is not None:
            nodes_of.setdefault(n["mesh"], []).append(i)

    new, notes = {}, []
    for trim in trims:
        found = [(k, m) for k, m in enumerate(gltf["meshes"]) if m.get("name", "").startswith(f"coro_{trim['code']}_")]
        if not found:
            raise TrimError(f"the trim of {trim['code']}: the model has no coro_{trim['code']}_* mesh")
        for k, mesh in found:
            if len(nodes_of.get(k, [])) != 1:
                raise TrimError(f"{mesh['name']} must be used by exactly one node to be trimmed")
            before = gltf["accessors"][mesh["primitives"][0]["indices"]]["count"] // 3
            cut = _cut_mesh(gltf, blob, mesh, worlds[nodes_of[k][0]], trim)
            if cut is None:
                continue
            new.update(cut)
            notes.append(f"trimmed {mesh['name']}: {before} -> {len(cut[mesh['primitives'][0]['indices']]) // 3} faces")
    if not new:
        return [f"trims: nothing beyond the planes ({', '.join(t['code'] for t in trims)}); {Path(glb).name} unchanged"]

    # Rebuild the binary chunk: the views of the cut accessors get their new data, the rest is copied as is.
    replaced = {}
    for i, data in new.items():
        acc = gltf["accessors"][i]
        if isinstance(data, Sparse):
            replaced[acc["sparse"]["indices"]["bufferView"]] = data.at
            replaced[acc["sparse"]["values"]["bufferView"]] = data.values
        else:
            replaced[acc["bufferView"]] = data
    source, chunks, cursor = memoryview(blob), [], 0
    for index, view in enumerate(gltf["bufferViews"]):
        start = view.get("byteOffset", 0)
        data = replaced[index].tobytes() if index in replaced else bytes(source[start:start + view["byteLength"]])
        pad = -cursor % 4
        chunks.append(b"\0" * pad + data)
        view["byteOffset"], view["byteLength"] = cursor + pad, len(data)
        cursor += pad + len(data)
    for i, data in new.items():
        acc = gltf["accessors"][i]
        if isinstance(data, Sparse):
            acc["sparse"]["count"] = len(data.at)
            data = data.dense()
        acc["count"] = len(data)
        if acc["type"] == "VEC3" and "min" in acc:       # POSITION carries its bounds
            acc["min"], acc["max"] = data.min(axis=0).tolist(), data.max(axis=0).tolist()
        acc["componentType"] = next(c for c, t in COMPONENT.items() if t == data.dtype.type)
    gltf["buffers"][0]["byteLength"] = cursor
    write_glb(glb, gltf, b"".join(chunks))
    return notes
