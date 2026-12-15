"""The coronary arteries (plan stage 2, asset-spec §5): the artist's artery tubes become
coro_<CODE>_<n> meshes and leave the realistic skin. Every triangle keeps its positions, normals, UVs
and material, so only the grouping changes.

"coronaries" in source/heart.build.json:

    "part"    the base object the tubes are pieces of (base_hear)
    "rule"    which of its pieces are artery tubes: the limits of a split rule (naming.py), plus
              "min_faces", which leaves 1-2 face scraps in the skin
    "tubes"   which branch each tube is: {"code": "LAD", "at": [[x, y, z], ...]}, each point lying on
              one tube (glTF metres, like the sidecars). The tubes of one entry become one mesh.
    "splits"  where one tube holds two branches: {"code": "D2", "at": [...], "toward": [...],
              "radius_mm": 3}. The tube is cut at "at", and what lies on the side of "toward" gets
              "code".

The meshes are numbered per code in the order of "tubes", each entry followed by the branches cut
from its tubes, so coro_LAD_1 is the proximal segment.

The cuts live in heart.blend as empties guides/coro_split_<CODE>: the arrow starts at the cut, points
into the branch and is as long as the cut is wide. The build creates a missing one from
heart.build.json; from then on the empty decides, so moving it in Blender moves the cut.
"""

import json
import re
from dataclasses import dataclass
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

from . import naming
from .config import BuildError
from .frame import blender_to_gltf, gltf_to_blender
from .layout import Collections

CODES = ("LM", "LAD", "D1", "D2", "S1", "LCX", "OM1", "OM2", "RCA", "AM", "PDA", "PLB")  # asset-spec §5
REQUIRED = ("LAD", "LCX", "RCA")  # the three the infarct by artery needs (§5)
LEADS = ("I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6",
         "V3R", "V4R", "V5R", "V6R", "V7", "V8", "V9")  # the twelve, the right chest leads, the posterior ones
MESH_PATTERN = re.compile(r"^coro_([A-Z0-9]+)_([1-9][0-9]*)$")
SPLIT_PREFIX = "coro_split_"
SIDECAR = "heart.coronaries.json"
MATCH_TOLERANCE_M = 0.0005  # a "tubes" point must lie this close to its tube

# sRGB, for telling the branches apart in the viewport and on the review renders
COLOURS = {
    "LM": "#8E24AA", "LAD": "#E53935", "D1": "#FB8C00", "D2": "#FDD835", "S1": "#795548",
    "LCX": "#1E88E5", "OM1": "#00ACC1", "OM2": "#3949AB", "RCA": "#43A047", "AM": "#AFB42B",
    "PDA": "#D81B60", "PLB": "#6D4C41",
}
SKIN_COLOUR = "#C9C6C2"


def linear_rgb(hex_colour: str) -> tuple:
    """"#RRGGBB" (sRGB) as the linear values Blender colours are given in."""
    out = []
    for i in (1, 3, 5):
        c = int(hex_colour[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def code_of(name: str) -> str | None:
    """"LAD" for coro_LAD_2, None for anything that is not a branch mesh name."""
    m = MESH_PATTERN.match(name)
    return m.group(1) if m and m.group(1) in CODES else None


# ----------------------------------------------------------------------------- heart.build.json


@dataclass
class Tube:
    code: str
    points: list  # Blender coordinates, one per tube of the entry


@dataclass
class Split:
    code: str
    at: np.ndarray      # Blender coordinates
    normal: np.ndarray  # unit, into the branch that gets `code`
    radius: float       # metres


@dataclass
class Spec:
    part: str
    rule: naming.SplitRule
    min_faces: int
    tubes: list
    splits: list


def _point(value, where: str) -> np.ndarray:
    if not (isinstance(value, list) and len(value) == 3 and all(isinstance(v, (int, float)) for v in value)):
        raise BuildError(f"heart.build.json \"coronaries\": {where} needs [x, y, z] in glTF metres, got {value!r}")
    return np.array(gltf_to_blender(value), dtype=np.float64)


def _code(value, where: str) -> str:
    if value not in CODES:
        raise BuildError(f"heart.build.json \"coronaries\": {where} has code {value!r}; "
                         f"the codes of asset-spec §5 are {', '.join(CODES)}")
    return value


def settings(cfg: dict) -> Spec | None:
    """The "coronaries" of heart.build.json, checked, or None when there is no such section."""
    c = cfg.get("coronaries")
    if c is None:
        return None
    if not (isinstance(c, dict) and isinstance(c.get("part"), str) and isinstance(c.get("rule"), dict)):
        raise BuildError("heart.build.json \"coronaries\" needs \"part\", \"rule\", \"tubes\" and \"splits\"")
    limits = dict(c["rule"])
    min_faces = limits.pop("min_faces", 1)
    unknown = set(limits) - set(naming.RULE_LIMITS)
    if unknown or not all(isinstance(v, (int, float)) for v in (*limits.values(), min_faces)):
        raise BuildError(f"heart.build.json \"coronaries\" rule: use numbers under min_faces, "
                         f"{', '.join(naming.RULE_LIMITS)}")
    tubes = []
    for i, t in enumerate(c.get("tubes") or []):
        where = f"tubes[{i}]"
        if not (isinstance(t, dict) and isinstance(t.get("at"), list) and t["at"]):
            raise BuildError(f"heart.build.json \"coronaries\": {where} needs \"code\" and a list of points \"at\"")
        tubes.append(Tube(_code(t.get("code"), where), [_point(p, f"{where}.at") for p in t["at"]]))
    if not tubes:
        raise BuildError("heart.build.json \"coronaries\": \"tubes\" is empty")
    splits = []
    for i, s in enumerate(c.get("splits") or []):
        where = f"splits[{i}]"
        if not isinstance(s, dict):
            raise BuildError(f"heart.build.json \"coronaries\": {where} is not an object")
        code = _code(s.get("code"), where)
        at, toward = _point(s.get("at"), f"{where}.at"), _point(s.get("toward"), f"{where}.toward")
        radius = s.get("radius_mm")
        length = float(np.linalg.norm(toward - at))
        if not (isinstance(radius, (int, float)) and radius > 0 and length > 0):
            raise BuildError(f"heart.build.json \"coronaries\": {where} needs radius_mm > 0 and \"toward\" "
                             "apart from \"at\"")
        splits.append(Split(code, at, (toward - at) / length, radius / 1000))
    if len({s.code for s in splits}) != len(splits):
        raise BuildError("heart.build.json \"coronaries\": one split per code (the guide is named after it)")
    return Spec(c["part"], naming.SplitRule("coronaries", limits), int(min_faces), tubes, splits)


# ----------------------------------------------------------------------------- guides


def _guides(spec: Spec, cols: Collections, notes: list) -> list[Split]:
    """The cuts as the guides say, creating the missing empties from heart.build.json."""
    out = []
    for s in spec.splits:
        name = SPLIT_PREFIX + s.code
        ob = bpy.data.objects.get(name)
        if ob is None:
            ob = bpy.data.objects.new(name, None)  # not tagged as generated: guides stay
            ob.empty_display_type = 'SINGLE_ARROW'
            ob.empty_display_size = s.radius
            ob.location = Vector(s.at)
            ob.rotation_mode = 'XYZ'
            ob.rotation_euler = Vector((0, 0, 1)).rotation_difference(Vector(s.normal)).to_euler()
            ob.show_in_front = True
            ob.show_name = True
            cols.guides.objects.link(ob)
            notes.append(f"created guides/{name} from heart.build.json (build with --save to keep it)")
        elif ob.name not in cols.guides.all_objects or ob.parent is not None:
            raise BuildError(f"{name!r} must be an unparented object in the guides collection")
        m = ob.matrix_basis
        normal = m.to_3x3() @ Vector((0, 0, 1))
        cut = Split(s.code, np.array(m.translation, dtype=np.float64),
                    np.array(normal.normalized(), dtype=np.float64),
                    float(ob.empty_display_size * max(abs(v) for v in ob.scale)))
        if (np.linalg.norm(cut.at - s.at) > 1e-4 or float(cut.normal @ s.normal) < 0.999
                or abs(cut.radius - s.radius) > 1e-4):
            notes.append(f"guides/{name} differs from heart.build.json: the guide decides")
        out.append(cut)
    wanted = {SPLIT_PREFIX + s.code for s in spec.splits}
    for ob in sorted(cols.guides.all_objects, key=lambda o: o.name):
        if ob.name.startswith(SPLIT_PREFIX) and ob.name not in wanted:
            notes.append(f"warning: guides/{ob.name} has no entry in heart.build.json \"splits\", so it cuts nothing")
    return out


# ----------------------------------------------------------------------------- geometry


def _world_vertices(ob) -> np.ndarray:
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    m = np.array(ob.matrix_world, dtype=np.float64)
    return co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def _gltf_text(p) -> str:
    return "[" + ", ".join(f"{v:.4f}" for v in blender_to_gltf(p)) + "]"


def _nearest(point: np.ndarray, vertex_sets: list) -> tuple[int, float]:
    """(index, distance) of the vertex set that comes closest to the point."""
    d = [float(np.linalg.norm(v - point, axis=1).min()) for v in vertex_sets]
    i = int(np.argmin(d))
    return i, d[i]


def _cut(me, faces: np.ndarray, world: np.ndarray, splits: list) -> dict:
    """Cuts one tube. Returns {code or None (the rest): face indices}. A cut separates the faces on
    its two sides where their shared edge lies within the radius; what is then connected to its
    forward side is the branch."""
    if not splits:
        return {None: faces}
    centre, edge_faces, edge_mid = {}, {}, {}
    for f in faces.tolist():
        poly = me.polygons[f]
        centre[f] = world[list(poly.vertices)].mean(axis=0)
        for li in poly.loop_indices:
            edge_faces.setdefault(me.loops[li].edge_index, []).append(f)
    for e in edge_faces:
        edge_mid[e] = world[list(me.edges[e].vertices)].mean(axis=0)

    neighbours = {f: [] for f in centre}
    sides = [(set(), set()) for _ in splits]  # (forward faces, backward faces) along each cut
    for e, shared in edge_faces.items():
        for a, b in ((a, b) for i, a in enumerate(shared) for b in shared[i + 1:]):
            blocked = False
            for s, (forward, backward) in zip(splits, sides):
                da, db = float((centre[a] - s.at) @ s.normal), float((centre[b] - s.at) @ s.normal)
                if (da > 0) != (db > 0) and np.linalg.norm(edge_mid[e] - s.at) < s.radius:
                    forward.add(a if da > 0 else b)
                    backward.add(b if da > 0 else a)
                    blocked = True
            if not blocked:
                neighbours[a].append(b)
                neighbours[b].append(a)

    label, sizes = {}, []
    for start in neighbours:
        if start in label:
            continue
        label[start], stack, size = len(sizes), [start], 0
        while stack:
            f = stack.pop()
            size += 1
            for g in neighbours[f]:
                if g not in label:
                    label[g] = label[start]
                    stack.append(g)
        sizes.append(size)

    claimed = {}
    for s, (forward, backward) in zip(splits, sides):
        name = SPLIT_PREFIX + s.code
        ahead = {label[f] for f in forward}
        if not ahead:
            raise BuildError(f"{name} cuts nothing: its plane does not cross the tube within the radius")
        if ahead & {label[f] for f in backward}:
            raise BuildError(f"{name} does not separate the tube: make the arrow longer (a wider cut) or move it "
                             "to where the branch is a single tube")
        for part in ahead:
            if part in claimed:
                raise BuildError(f"{name} and {SPLIT_PREFIX}{claimed[part]} claim the same piece: "
                                 "check which way their arrows point")
            claimed[part] = s.code
    rest = [i for i in range(len(sizes)) if i not in claimed]
    if len(rest) != 1:
        raise BuildError(f"cutting at {', '.join(SPLIT_PREFIX + s.code for s in splits)} leaves "
                         f"{len(rest)} pieces without a code ({sorted((sizes[i] for i in rest), reverse=True)} faces): "
                         "a cut is clipping a neighbouring part of the tube, make its arrow shorter or move it")
    out = {}
    for f, part in label.items():
        out.setdefault(claimed.get(part), []).append(f)
    return {code: np.array(sorted(v), dtype=np.int64) for code, v in out.items()}


# ----------------------------------------------------------------------------- build


def build(cfg: dict, cols: Collections) -> list[str]:
    """Makes the coro_<CODE>_<n> meshes and takes their faces out of the skin. Returns notes."""
    spec = settings(cfg)
    if spec is None:
        return ["no \"coronaries\" in heart.build.json: the arteries stay in the skin"]
    notes = []
    src = bpy.data.objects.get(spec.part)
    if src is None or src.name not in cols.base.all_objects or src.type != 'MESH':
        raise BuildError(f"heart.build.json \"coronaries\": the base collection has no mesh {spec.part!r}")
    part = next((p for p in naming.parts(cfg) if p.base == spec.part), None)
    if part is None:
        raise BuildError(f"heart.build.json \"coronaries\": {spec.part!r} is not in \"parts\"")

    pieces = naming.islands(src)
    arteries = [p for p in pieces if len(p.faces) >= spec.min_faces and spec.rule.takes(p)]
    me, world = src.data, _world_vertices(src)
    verts = [world[sorted({v for f in p.faces.tolist() for v in me.polygons[f].vertices})] for p in arteries]

    owner = {}  # artery index -> index of its "tubes" entry
    for k, tube in enumerate(spec.tubes):
        for point in tube.points:
            i, d = _nearest(point, verts)
            if d > MATCH_TOLERANCE_M:
                raise BuildError(f"heart.build.json \"coronaries\": no artery tube at {_gltf_text(point)} "
                                 f"({tube.code}); the nearest is {d * 1000:.1f} mm away")
            if i in owner:
                raise BuildError(f"heart.build.json \"coronaries\": the tube at {_gltf_text(point)} is listed twice")
            owner[i] = k
    missing = [_gltf_text(verts[i][0]) for i in range(len(arteries)) if i not in owner]
    if missing:
        raise BuildError(f"{len(missing)} artery tube(s) have no code; add them to heart.build.json "
                         f"\"coronaries\" \"tubes\" (a point on each: {', '.join(missing)})")

    cuts = {}  # artery index -> [Split]
    for split in _guides(spec, cols, notes):
        i, d = _nearest(split.at, verts)
        if d > split.radius:
            raise BuildError(f"{SPLIT_PREFIX}{split.code} is {d * 1000:.1f} mm from the nearest artery tube, "
                             "further than its arrow is long")
        cuts.setdefault(i, []).append(split)
    order = [s.code for s in spec.splits]

    meshes, count = [], {}  # (name, code, face indices)

    def add(code, faces):
        count[code] = count.get(code, 0) + 1
        meshes.append((f"coro_{code}_{count[code]}", code, faces))

    for k, tube in enumerate(spec.tubes):
        rest, branches = [], []
        for i in sorted(i for i, entry in owner.items() if entry == k):
            regions = _cut(me, arteries[i].faces, world, cuts.get(i, []))
            rest.append(regions.pop(None))
            branches += regions.items()
        add(tube.code, np.concatenate(rest))
        for code, faces in sorted(branches, key=lambda b: order.index(b[0])):
            add(code, faces)

    taken = np.zeros(len(me.polygons), dtype=bool)
    cut_tubes = np.zeros(len(me.polygons), dtype=bool)
    for i in cuts:
        cut_tubes[arteries[i].faces] = True
    for name, code, faces in meshes:
        keep = np.zeros(len(me.polygons), dtype=bool)
        keep[faces] = True
        taken |= keep
        mesh = naming.mesh_with_faces(me, keep, hold_normals=bool((keep & cut_tubes).any()))
        ob = naming.export_copy(src, mesh, name, cols)
        ob.color = (*linear_rgb(COLOURS[code]), 1.0)

    # The skin the tubes were part of is made again without them.
    for name, mask in naming.part_faces(part, src, pieces).items():
        if not (mask & taken).any():
            continue
        old = cols.export.all_objects.get(name)
        if old is not None:
            data = old.data
            bpy.data.objects.remove(old, do_unlink=True)
            bpy.data.meshes.remove(data)
        naming.export_copy(src, naming.mesh_with_faces(me, mask & ~taken), name, cols)
        notes.append(f"took {int((mask & taken).sum()):,} artery faces out of {name}")
    for ob in cols.export.all_objects:
        if ob.type == 'MESH' and code_of(ob.name) is None:
            ob.color = (*linear_rgb(SKIN_COLOUR), 1.0)

    codes = [c for c in CODES if c in count]
    notes.append(f"coronaries: {len(arteries)} tubes -> {len(meshes)} meshes, "
                 f"{', '.join(f'{c} {count[c]}' for c in codes)}")
    return notes


# ----------------------------------------------------------------------------- heart.coronaries.json


def check_sidecar(path: Path, mesh_codes: set) -> tuple[list, list]:
    """(errors, warnings) of heart.coronaries.json (asset-spec §5) against the codes in the model."""
    if not path.is_file():
        return [], [f"no {SIDECAR}: the viewers cannot name the branches"] if mesh_codes else []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        vessels = data["vessels"]
        assert data["version"] == 1 and isinstance(vessels, list) and all(isinstance(v, dict) for v in vessels)
    except (OSError, ValueError, KeyError, TypeError, AssertionError):
        return [f"{SIDECAR} is not UTF-8 JSON of the form {{\"version\": 1, \"vessels\": [...]}} (asset-spec §5)"], []
    errors = []
    parents = {}
    for v in vessels:
        code = v.get("code")
        if code not in CODES:
            errors.append(f"{SIDECAR}: unknown code {code!r}")
            continue
        if code in parents:
            errors.append(f"{SIDECAR}: {code} is listed twice")
        parents[code] = v.get("parent")
        for key in ("name_ru", "name_en"):
            if not (isinstance(v.get(key), str) and v[key].strip()):
                errors.append(f"{SIDECAR}: {code} has no {key}")
        leads = v.get("affectedLeads")
        if not (isinstance(leads, list) and all(lead in LEADS for lead in leads)):
            errors.append(f"{SIDECAR}: affectedLeads of {code} must list leads from {', '.join(LEADS)}")
    for code, parent in parents.items():
        seen = {code}
        while parent is not None:
            if parent not in parents or parent in seen:
                errors.append(f"{SIDECAR}: the parents of {code} must be codes of the file and end at null")
                break
            seen.add(parent)
            parent = parents[parent]
    if set(parents) != mesh_codes:
        only_file, only_model = sorted(set(parents) - mesh_codes), sorted(mesh_codes - set(parents))
        errors.append(f"codes of {SIDECAR} and the coro_* meshes differ (asset-spec §14): "
                      f"only in the file: {', '.join(only_file) or 'none'}; only in the model: "
                      f"{', '.join(only_model) or 'none'}")
    return errors, []
