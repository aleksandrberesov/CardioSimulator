"""The axes of the ECG lead scheme (plan stage 5, asset-spec §4.1 `leads_*`).

The artist's scheme has two rings (`leads_electrodes`): one in the frontal plane, one in the horizontal
plane, both around the heart. Its labels (`leads_labels`) sit outside the rings, with a thin spoke from
the centre to each label. The model this one replaced also had a mesh `ECG_Leads_Axes`; it was lost
when the model was replaced. This stage builds `leads_axes` instead:

  - every lead is an axis through the centre of its ring: a solid half with an arrowhead at the positive
    pole, and a dashed half towards the negative pole, both ending at the ring;
  - the frontal plane holds the hexaxial system of the six limb leads, at the standard angles the app's
    EOS window uses (I 0°, II +60°, III +120°, aVF +90°, aVL -30°, aVR -150°);
  - the horizontal plane holds V1-V6, each pointing at its electrode label on the model.

Two more sets stand ready beside the twelve leads, for the viewers to show when asked for (step D5 of the
final-answers plan); each is a pair of meshes, so the scheme as the customer accepted it does not change:

  - `leads_axes_extra`, `leads_labels_extra`: the right-sided chest leads V3R-V6R and the posterior ones V7-V9,
    in the horizontal plane like V1-V6. They have no negative halves: V3R-V6R lie nearly opposite V7 and V8, and
    the dashes of the ones would run along the axes of the others;
  - `leads_axes_nehb`, `leads_labels_nehb`: the Nehb leads D, A and I, a triangle between three electrodes, each
    lead an arrow from its negative electrode to its positive one.

The rings decide the centre, the two planes and the radius, so the axes follow the scheme if the
artist moves or scales it. The angles come from source/heart.build.json, which also lists what to take
out of the labels mesh: the artist's spokes (the axes replace them; the frontal ones were up to 5° off
the standard angles), labels of no lead of the twelve, and labels to add.

"leads" in source/heart.build.json:

    "rings"        export name of the mesh with the two rings (leads_electrodes)
    "labels"       export name of the labels mesh (leads_labels)
    "frontal"      {lead: angle}: degrees from the subject's left (+X), positive downwards, as on the
                   ECG (aVF is +90)
    "horizontal"   {lead: angle}: degrees from the subject's left (+X), positive towards the front (+Z)
    "tube_mm"      diameter of an axis
    "arrow_mm"     {"length", "width"} of an arrowhead
    "dash_mm"      {"length", "gap"} of the dashes of a negative half
    "spoke_reach_mm"  a piece of the labels mesh that comes this close to the centre is a spoke: dropped
    "drop_labels"  [{"what", "at": [x, y, z], "radius_mm"}]: pieces of the labels mesh whose centre lies
                   within radius_mm of "at" are dropped ("what" says why; each entry must match)
    "add_labels"   [{"text", "at": [x, y, z], "height_mm", "facing": [x, y, z], "up": [x, y, z]}]:
                   text added to the labels mesh in Blender's built-in font, centred on "at", facing
                   the front unless "facing" says otherwise
    "extra"        (optional) {"horizontal": {lead: angle}, "label_mm": {"height", "above", "radius"}}:
                   the additional chest leads; their labels stand upright, "above" the plane and "radius"
                   from the centre, facing outwards like those of V1-V6
    "nehb"         (optional) {"electrodes": {name: [x, y, z] or a chest lead}, "leads": {lead: [negative,
                   positive electrode, where its label stands: 0 .. 1 of the way]}, "label": text with {} for
                   the lead, "label_height_mm", "label_facing": [x, y, z], level}

Points and directions are glTF metres, like the sidecars. When two axes share a half-line (lead I and
V6 both point at the subject's left), it is built once.
"""

from dataclasses import dataclass

import bmesh
import bpy
import numpy as np

from . import naming
from .config import BuildError
from .coronaries import linear_rgb
from .frame import gltf_to_blender
from .layout import Collections, free_name, tag

AXES_NAME = "leads_axes"
INK = "#3B444F"  # the lead ink the viewers use on a light background (setTheme() in the runtime)
SIDES = 8        # faces around an axis
WELD_M = 1e-6    # vertices this close count as one when the labels and rings are split into pieces
HEXAXIAL = {"I": 0, "II": 60, "III": 120, "aVF": 90, "aVL": -30, "aVR": -150}
PRECORDIAL = ("V1", "V2", "V3", "V4", "V5", "V6")
EXTRA = ("V3R", "V4R", "V5R", "V6R", "V7", "V8", "V9")
NEHB = ("D", "A", "I")
EXTRA_SUFFIX, NEHB_SUFFIX = "_extra", "_nehb"  # leadSetOfMesh() in the runtime reads them

# glTF directions in Blender's frame
LEFT = np.array(gltf_to_blender((1.0, 0.0, 0.0)))   # the subject's left
DOWN = np.array(gltf_to_blender((0.0, -1.0, 0.0)))
FRONT = np.array(gltf_to_blender((0.0, 0.0, 1.0)))
UP = -DOWN


@dataclass
class Ring:
    centre: np.ndarray   # Blender world space
    normal: np.ndarray
    inner: float         # distance from the centre to the inside of the ring tube
    e1: np.ndarray       # in-plane unit vectors: angle 0 and angle +90
    e2: np.ndarray

    def direction(self, degrees: float) -> np.ndarray:
        a = np.radians(degrees)
        return np.cos(a) * self.e1 + np.sin(a) * self.e2


@dataclass
class Spec:
    rings: str
    labels: str
    frontal: dict
    horizontal: dict
    tube: float
    arrow_length: float
    arrow_width: float
    dash: float
    gap: float
    spoke_reach: float
    drop: list
    add: list
    extra: dict          # {lead: angle} in the horizontal plane; empty: none
    label: tuple         # (height, above, radius) of the labels of `extra`
    electrodes: dict     # {name: point, or the name of a chest lead}
    nehb: dict           # {lead: (negative, positive electrode, place of the label)}; empty: none
    nehb_label: str
    nehb_height: float
    nehb_facing: np.ndarray


# ----------------------------------------------------------------------------- heart.build.json


def _number(value, where: str, positive: bool = True) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or (positive and not value > 0):
        raise BuildError(f"heart.build.json \"leads\": {where} must be a {'positive ' if positive else ''}number, got {value!r}")
    return float(value)


def _point(value, where: str) -> np.ndarray:
    if not (isinstance(value, list) and len(value) == 3 and all(isinstance(c, (int, float)) for c in value)):
        raise BuildError(f"heart.build.json \"leads\": {where} must be [x, y, z] (glTF metres), got {value!r}")
    return np.array(gltf_to_blender(value), dtype=np.float64)


def _angles(value, known, where: str) -> dict:
    if not isinstance(value, dict) or not value:
        raise BuildError(f"heart.build.json \"leads\": \"{where}\" must map leads to angles")
    unknown = sorted(set(value) - set(known))
    if unknown:
        raise BuildError(f"heart.build.json \"leads\" \"{where}\": unknown lead(s) {', '.join(unknown)}; known: {', '.join(known)}")
    return {lead: _number(a, f"\"{where}\" {lead}", positive=False) for lead, a in value.items()}


def settings(cfg: dict) -> Spec | None:
    """The "leads" of heart.build.json, checked; None when there is none."""
    e = cfg.get("leads")
    if e is None:
        return None
    if not isinstance(e, dict):
        raise BuildError("heart.build.json: \"leads\" must be an object")
    known = {"rings", "labels", "frontal", "horizontal", "tube_mm", "arrow_mm", "dash_mm", "spoke_reach_mm",
             "drop_labels", "add_labels", "extra", "nehb"}
    if set(e) - known:
        raise BuildError(f"heart.build.json \"leads\": unknown key(s) {sorted(set(e) - known)}; known: {', '.join(sorted(known))}")
    for key in ("rings", "labels"):
        if not isinstance(e.get(key), str):
            raise BuildError(f"heart.build.json \"leads\": \"{key}\" must name an export mesh")
    arrow, dash = e.get("arrow_mm") or {}, e.get("dash_mm") or {}
    drop = []
    for i, d in enumerate(e.get("drop_labels") or []):
        where = f"\"drop_labels\"[{i}]"
        if not (isinstance(d, dict) and isinstance(d.get("what"), str) and d["what"].strip()):
            raise BuildError(f"heart.build.json \"leads\" {where} needs \"what\": why the piece goes")
        drop.append((d["what"], _point(d.get("at"), f"{where} \"at\""), _number(d.get("radius_mm"), f"{where} \"radius_mm\"") / 1000))
    add = []
    for i, a in enumerate(e.get("add_labels") or []):
        where = f"\"add_labels\"[{i}]"
        if not (isinstance(a, dict) and isinstance(a.get("text"), str) and a["text"].strip()):
            raise BuildError(f"heart.build.json \"leads\" {where} needs \"text\"")
        facing = _point(a.get("facing", [0, 0, 1]), f"{where} \"facing\"")
        up = _point(a.get("up", [0, 1, 0]), f"{where} \"up\"")
        if abs(float(np.dot(facing, up))) > 1e-6 * np.linalg.norm(facing) * np.linalg.norm(up) or not (
                np.linalg.norm(facing) > 0 and np.linalg.norm(up) > 0):
            raise BuildError(f"heart.build.json \"leads\" {where}: \"facing\" and \"up\" must be non-zero and at right angles")
        add.append((a["text"], _point(a.get("at"), f"{where} \"at\""),
                    _number(a.get("height_mm"), f"{where} \"height_mm\"") / 1000,
                    facing / np.linalg.norm(facing), up / np.linalg.norm(up)))
    extra, label, nehb = e.get("extra") or {}, {}, e.get("nehb") or {}
    if extra:
        label = extra.get("label_mm") or {}
    electrodes, pairs = {}, {}
    for name, at in (nehb.get("electrodes") or {}).items():
        if not (isinstance(at, str) and at in PRECORDIAL + EXTRA):
            at = _point(at, f"\"nehb\" electrode {name}")
        electrodes[name] = at
    for lead, pair in (nehb.get("leads") or {}).items():
        if lead not in NEHB or not (isinstance(pair, list) and len(pair) == 3 and all(p in electrodes for p in pair[:2])
                                    and isinstance(pair[2], (int, float)) and 0 <= pair[2] <= 1):
            raise BuildError(f"heart.build.json \"leads\" \"nehb\": {lead!r} must be one of {', '.join(NEHB)}, with two of the "
                             "electrodes and the place of its label between them, 0 to 1")
        pairs[lead] = tuple(pair)
    if nehb and not (set(pairs) == set(NEHB) and "{}" in str(nehb.get("label"))):
        raise BuildError("heart.build.json \"leads\" \"nehb\" needs the leads D, A and I and a \"label\" with {} for the lead")
    facing = _point(nehb.get("label_facing", [0, 0, 1]), "\"nehb\" \"label_facing\"")
    if not np.linalg.norm(facing) > 0 or abs(float(facing @ UP)) > 1e-9:
        raise BuildError("heart.build.json \"leads\" \"nehb\": \"label_facing\" must be a level direction")
    spec = Spec(
        rings=e["rings"], labels=e["labels"],
        frontal=_angles(e.get("frontal"), HEXAXIAL, "frontal"),
        horizontal=_angles(e.get("horizontal"), PRECORDIAL, "horizontal"),
        tube=_number(e.get("tube_mm"), "\"tube_mm\"") / 1000,
        arrow_length=_number(arrow.get("length"), "\"arrow_mm\" \"length\"") / 1000,
        arrow_width=_number(arrow.get("width"), "\"arrow_mm\" \"width\"") / 1000,
        dash=_number(dash.get("length"), "\"dash_mm\" \"length\"") / 1000,
        gap=_number(dash.get("gap"), "\"dash_mm\" \"gap\"") / 1000,
        spoke_reach=_number(e.get("spoke_reach_mm"), "\"spoke_reach_mm\"") / 1000,
        drop=drop, add=add,
        extra=_angles(extra.get("horizontal"), EXTRA, "extra horizontal") if extra else {},
        label=tuple(_number(label.get(k), f"\"extra\" \"label_mm\" \"{k}\"") / 1000 for k in ("height", "above", "radius")) if extra else (),
        electrodes=electrodes, nehb=pairs, nehb_label=str(nehb.get("label", "")),
        nehb_height=_number(nehb.get("label_height_mm"), "\"nehb\" \"label_height_mm\"") / 1000 if nehb else 0.0,
        nehb_facing=facing / np.linalg.norm(facing),
    )
    off = {lead: a for lead, a in spec.frontal.items() if (a - HEXAXIAL[lead] + 180) % 360 - 180 != 0}
    if off:
        raise BuildError("heart.build.json \"leads\" \"frontal\": the hexaxial system has fixed angles "
                         + ", ".join(f"{lead} {HEXAXIAL[lead]:+d}" for lead in off))
    if spec.arrow_width <= spec.tube:
        raise BuildError("heart.build.json \"leads\": an arrowhead must be wider than the axis (\"arrow_mm\" \"width\" > \"tube_mm\")")
    return spec


# ----------------------------------------------------------------------------- the rings


def _world(ob) -> np.ndarray:
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    m = np.array(ob.matrix_world, dtype=np.float64)
    return co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def _unit(v) -> np.ndarray:
    return np.asarray(v, dtype=np.float64) / np.linalg.norm(v)


@dataclass
class Piece:
    faces: np.ndarray    # polygon indices
    points: np.ndarray   # world positions of its vertices


def pieces(ob) -> list[Piece]:
    """The connected pieces of `ob`, joining faces that touch at a point even where the artist left
    the vertices unwelded (the letters and spokes of the lead scheme are made of loose faces)."""
    me = ob.data
    world = _world(ob)
    _, pos = np.unique(np.round(world / WELD_M).astype(np.int64), axis=0, return_inverse=True)
    pos = pos.reshape(-1)
    parent = list(range(int(pos.max()) + 1 if len(pos) else 0))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    edges = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", edges)
    for a, b in pos[edges].reshape(-1, 2).tolist():
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
    loop_start = np.empty(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get("loop_start", loop_start)
    corner_vert = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", corner_vert)
    root = np.array([find(p) for p in range(len(parent))])
    face_root = root[pos[corner_vert[loop_start]]]
    vert_root = root[pos]
    out = []
    for r in np.unique(face_root):
        out.append(Piece(np.flatnonzero(face_root == r), world[vert_root == r]))
    return out


def find_rings(ob) -> tuple[Ring, Ring]:
    """(frontal, horizontal): the two rings of the lead scheme, from the pieces of `ob`."""
    rings = []
    for piece in pieces(ob):
        verts = piece.points
        centre = (verts.min(axis=0) + verts.max(axis=0)) / 2
        _, s, vt = np.linalg.svd(verts - centre, full_matrices=False)
        normal = vt[2]
        flat = s[2] / s[0]
        rel = verts - centre
        in_plane = rel - np.outer(rel @ normal, normal)
        r = np.linalg.norm(in_plane, axis=1)
        if flat > 0.1 or r.min() < 0.5 * r.max():
            continue  # not a ring
        rings.append((centre, normal, float(r.min()), len(piece.faces)))
    if len(rings) != 2:
        raise BuildError(f"{ob.name!r} should hold two rings (the frontal and the horizontal plane of the "
                         f"lead scheme); found {len(rings)}")

    def pick(axis):
        return max(rings, key=lambda ring: abs(float(ring[1] @ axis)))

    f, h = pick(FRONT), pick(UP)
    if f is h:
        raise BuildError(f"the two rings of {ob.name!r} do not lie in the frontal and the horizontal plane")

    def ring(found, zero, ninety):
        centre, normal, inner, _ = found
        e1 = _unit(zero - (zero @ normal) * normal)
        e2 = _unit(np.cross(normal, e1))
        if e2 @ ninety < 0:
            e2 = -e2
        return Ring(centre, normal, inner, e1, e2)

    return ring(f, LEFT, DOWN), ring(h, LEFT, FRONT)


# ----------------------------------------------------------------------------- geometry


class Builder:
    """Vertices and faces of the axes mesh, in Blender world space."""

    def __init__(self):
        self.verts, self.faces, self.smooth = [], [], []

    def _ring(self, at, d, u, radius):
        v = np.cross(d, u)
        phi = 2 * np.pi * (np.arange(SIDES) + 0.5) / SIDES
        pts = at + radius * (np.cos(phi)[:, None] * u + np.sin(phi)[:, None] * v)
        start = len(self.verts)
        self.verts += pts.tolist()
        return list(range(start, start + SIDES))

    def cylinder(self, a, b, u, radius):
        d = _unit(b - a)
        lo, hi = self._ring(a, d, u, radius), self._ring(b, d, u, radius)
        for k in range(SIDES):
            n = (k + 1) % SIDES
            self.faces.append((lo[k], lo[n], hi[n], hi[k]))  # outward: the ring runs anticlockwise about d
            self.smooth.append(True)
        # The caps get vertices of their own, so the sides shade round and the caps flat.
        self.faces.append(tuple(self._ring(a, d, u, radius)[::-1]))  # faces -d
        self.faces.append(tuple(self._ring(b, d, u, radius)))        # faces +d
        self.smooth += [False, False]

    def cone(self, base, tip, u, radius):
        d = _unit(tip - base)
        ring = self._ring(base, d, u, radius)
        apex = len(self.verts)
        self.verts.append(tip.tolist())
        for k in range(SIDES):
            self.faces.append((ring[k], ring[(k + 1) % SIDES], apex))
            self.smooth.append(False)
        cap = self._ring(base, d, u, radius)
        self.faces.append(tuple(cap[::-1]))
        self.smooth.append(False)


def _half_lines(spec: Spec, frontal: Ring, horizontal: Ring) -> list:
    """(ring, direction, positive, lead) of every half-axis, each half-line once (the rings share
    their centre, build() checks)."""
    out, seen = [], {}
    for ring, angles in ((frontal, spec.frontal), (horizontal, spec.horizontal)):
        for lead, angle in angles.items():
            d = ring.direction(angle)
            for sign, positive in ((1, True), (-1, False)):
                key = (tuple(np.round(sign * d, 4) + 0.0), positive)
                if key in seen:
                    continue
                seen[key] = lead
                out.append((ring, sign * d, positive, lead))
    return out


def _axes_mesh(spec: Spec, frontal: Ring, horizontal: Ring):
    b = Builder()
    halves = _half_lines(spec, frontal, horizontal)
    for ring, d, positive, _lead in halves:
        c, reach = ring.centre, ring.inner
        u = ring.normal
        if positive:
            neck = c + d * (reach - spec.arrow_length)
            b.cylinder(c, neck, u, spec.tube / 2)
            b.cone(neck, c + d * reach, u, spec.arrow_width / 2)
        else:
            end = reach
            while end - spec.dash > spec.arrow_width:  # dashes from the ring inwards; none at the centre
                b.cylinder(c + d * (end - spec.dash), c + d * end, u, spec.tube / 2)
                end -= spec.dash + spec.gap
    mesh = tag(bpy.data.meshes.new(AXES_NAME))
    mesh.from_pydata(b.verts, [], b.faces)
    mesh.polygons.foreach_set("use_smooth", b.smooth)
    mesh.update()
    return mesh, halves


def _ink_mesh(name: str, b: Builder, material, cols: Collections):
    """An export object from what `b` holds, in the lead ink."""
    free_name(bpy.data.objects, name, "object")
    free_name(bpy.data.meshes, name, "mesh")
    mesh = tag(bpy.data.meshes.new(name))
    mesh.from_pydata(b.verts, [], b.faces)
    mesh.polygons.foreach_set("use_smooth", b.smooth)
    mesh.update()
    mesh.materials.append(material)
    ob = tag(bpy.data.objects.new(name, mesh))
    ob.color = (*linear_rgb(INK), 1.0)
    cols.export.objects.link(ob)
    return ob


def _label_mesh(name: str, texts: list, depth: float, material, cols: Collections):
    """An export object with `texts`: (text, at, height, facing, up), like the artist's labels."""
    tris = []
    for text, at, height, facing, up in texts:
        rot = np.stack([np.cross(up, facing), up, facing], axis=1)  # columns: where the text's x, y, z go
        tris.append(_text_mesh(text, height, depth, cols) @ rot.T + at)
    corners = np.concatenate(tris).reshape(-1, 3)
    _, first, index = np.unique(np.round(corners / 1e-7).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    free_name(bpy.data.objects, name, "object")
    free_name(bpy.data.meshes, name, "mesh")
    mesh = tag(bpy.data.meshes.new(name))
    mesh.from_pydata(corners[first].tolist(), [], index.reshape(-1, 3).tolist())
    mesh.update()
    mesh.materials.append(material)
    ob = tag(bpy.data.objects.new(name, mesh))
    cols.export.objects.link(ob)
    return ob


def _arrow(b: Builder, spec: Spec, start, end, u) -> None:
    d = _unit(end - start)
    neck = end - d * spec.arrow_length
    b.cylinder(start, neck, u, spec.tube / 2)
    b.cone(neck, end, u, spec.arrow_width / 2)


def _more_leads(spec: Spec, horizontal: Ring, depth: float, ink, letters, cols: Collections) -> list[str]:
    """The meshes of the additional chest leads and of the Nehb leads, each a set of its own."""
    notes = []
    if spec.extra:
        b, texts = Builder(), []
        height, above, radius = spec.label
        for lead, angle in spec.extra.items():
            d = horizontal.direction(angle)
            _arrow(b, spec, horizontal.centre, horizontal.centre + d * horizontal.inner, horizontal.normal)
            texts.append((lead, horizontal.centre + d * radius + UP * above, height, d, UP))
        _ink_mesh(AXES_NAME + EXTRA_SUFFIX, b, ink, cols)
        _label_mesh(spec.labels + EXTRA_SUFFIX, texts, depth, letters, cols)
        notes.append(f"{AXES_NAME}{EXTRA_SUFFIX}, {spec.labels}{EXTRA_SUFFIX}: {', '.join(spec.extra)}")
    if spec.nehb:
        chest = {**spec.horizontal, **spec.extra}
        points = {}
        for name, at in spec.electrodes.items():
            if isinstance(at, str):
                if at not in chest:
                    raise BuildError(f"heart.build.json \"leads\" \"nehb\": electrode {name} stands at {at}, which has no angle")
                at = horizontal.centre + horizontal.direction(chest[at]) * horizontal.inner
            points[name] = np.asarray(at, dtype=np.float64)
        b, texts = Builder(), []
        ball = spec.arrow_width * 0.7
        for lead, (minus, plus, where) in spec.nehb.items():
            start, end = points[minus], points[plus]
            d = _unit(end - start)
            u = _unit(np.cross(d, UP if abs(d @ UP) < 0.9 else FRONT))
            _arrow(b, spec, start + d * ball, end - d * ball, u)
            at = start + where * (end - start)
            texts.append((spec.nehb_label.format(lead), at + _unit(at - horizontal.centre) * spec.nehb_height,
                          spec.nehb_height, spec.nehb_facing, UP))
        for at in points.values():  # an electrode: two cones base to base
            b.cone(at, at + UP * ball, FRONT, ball)
            b.cone(at, at - UP * ball, FRONT, ball)
        _ink_mesh(AXES_NAME + NEHB_SUFFIX, b, ink, cols)
        _label_mesh(spec.labels + NEHB_SUFFIX, texts, depth, letters, cols)
        notes.append(f"{AXES_NAME}{NEHB_SUFFIX}, {spec.labels}{NEHB_SUFFIX}: {', '.join(spec.nehb)} between {', '.join(points)}")
    return notes


def _ink_material():
    free_name(bpy.data.materials, AXES_NAME, "material")
    mat = tag(bpy.data.materials.new(AXES_NAME))
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs["Base Color"].default_value = (*linear_rgb(INK), 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.5
    return mat


# ----------------------------------------------------------------------------- the labels


def _text_mesh(text: str, height: float, depth: float, cols: Collections) -> np.ndarray:
    """(n, 3, 3) triangles of `text` in Blender's built-in font, `height` tall from its lowest to its
    highest point and `depth` thick, centred on the origin, reading along +X with +Y up and facing +Z."""
    curve = tag(bpy.data.curves.new("leads_label_text", 'FONT'))
    curve.body = text
    curve.size = 1.0
    curve.extrude = 0.5
    curve.resolution_u = 3  # steps per curved stretch of a letter
    tmp = tag(bpy.data.objects.new("leads_label_text", curve))
    cols.export.objects.link(tmp)
    try:
        ev = tmp.evaluated_get(bpy.context.evaluated_depsgraph_get())
        me = ev.to_mesh()
        try:
            me.calc_loop_triangles()
            co = np.empty(len(me.vertices) * 3, dtype=np.float64)
            me.vertices.foreach_get("co", co)
            tri = np.empty(len(me.loop_triangles) * 3, dtype=np.int64)
            me.loop_triangles.foreach_get("vertices", tri)
        finally:
            ev.to_mesh_clear()
    finally:
        bpy.data.objects.remove(tmp, do_unlink=True)
        bpy.data.curves.remove(curve)
    co = co.reshape(-1, 3)
    if not len(tri):
        raise BuildError(f"heart.build.json \"leads\" \"add_labels\": the text {text!r} has no shape in the built-in font")
    lo, hi = co.min(axis=0), co.max(axis=0)
    co = (co - (lo + hi) / 2) * np.array([height / (hi[1] - lo[1])] * 2 + [depth / (hi[2] - lo[2])])
    return co[tri.reshape(-1, 3)]


def _labels_depth(letters: list, normal: np.ndarray) -> float:
    """How thick the artist's letters are along `normal`: the median over the letters that face that
    way (their vertices given), 3 mm when none does."""
    depths = []
    for pts in letters:
        _, _, vt = np.linalg.svd(pts - pts.mean(axis=0), full_matrices=False)
        if abs(float(vt[2] @ normal)) > 0.95:  # thinnest across `normal`: a letter facing that way
            depths.append(float(np.ptp(pts @ normal)))
    return float(np.median(depths)) if depths else 0.003


def _edit_labels(spec: Spec, ob, centre: np.ndarray, cols: Collections) -> tuple[list[str], float]:
    """Drops the spokes and the listed pieces from the labels mesh and adds the listed text. Returns notes and
    how thick the artist's letters are."""
    me = ob.data
    drop = np.zeros(len(me.polygons), dtype=bool)
    spokes, matched = 0, [0] * len(spec.drop)
    kept = []
    for piece in pieces(ob):
        pts = piece.points
        if np.linalg.norm(pts - centre, axis=1).min() < spec.spoke_reach:
            drop[piece.faces] = True
            spokes += 1
            continue
        mid = (pts.min(axis=0) + pts.max(axis=0)) / 2
        hit = [i for i, (_, at, radius) in enumerate(spec.drop) if np.linalg.norm(mid - at) <= radius]
        for i in hit:
            matched[i] += 1
        if hit:
            drop[piece.faces] = True
        else:
            kept.append(pts)
    unmatched = [spec.drop[i][0] for i, n in enumerate(matched) if n == 0]
    if unmatched:
        raise BuildError("heart.build.json \"leads\" \"drop_labels\": no piece of "
                         f"{ob.name!r} lies at the entry for: {'; '.join(unmatched)}")
    if spokes == 0:
        raise BuildError(f"{ob.name!r} has no spokes to replace (pieces within "
                         f"{spec.spoke_reach * 1000:g} mm of the centre)")

    notes = [f"{ob.name}: dropped {spokes} spoke piece(s), replaced by {AXES_NAME}"]
    notes += [f"{ob.name}: dropped {n} piece(s): {what}" for (what, _, _), n in zip(spec.drop, matched)]

    new = naming.mesh_with_faces(me, ~drop)
    if spec.add:
        inv = np.linalg.inv(np.array(ob.matrix_world, dtype=np.float64))
        bm = bmesh.new()
        try:
            bm.from_mesh(new)
            for text, at, height, facing, up in spec.add:
                depth = _labels_depth(kept, facing)
                tris = _text_mesh(text, height, depth, cols)
                right = np.cross(up, facing)
                rot = np.stack([right, up, facing], axis=1)  # columns: where the text's x, y, z go
                pts = tris.reshape(-1, 3) @ rot.T + at
                pts = pts @ inv[:3, :3].T + inv[:3, 3]
                for t in pts.reshape(-1, 3, 3):
                    bm.faces.new([bm.verts.new(p) for p in t.tolist()])
                notes.append(f"{ob.name}: added the label {text!r}")
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
            bm.to_mesh(new)
        finally:
            bm.free()
    old = ob.data
    ob.data = tag(new)
    bpy.data.meshes.remove(old)
    new.name = ob.name
    return notes, _labels_depth(kept, FRONT)


# ----------------------------------------------------------------------------- build


def build(cfg: dict, cols: Collections) -> list[str]:
    """Makes leads_axes and replaces the artist's spokes in the labels mesh with it. Returns notes."""
    spec = settings(cfg)
    if spec is None:
        return ["no \"leads\" in heart.build.json: the lead scheme keeps the artist's spokes, without axes"]
    rings_ob = cols.export.all_objects.get(spec.rings)
    labels_ob = cols.export.all_objects.get(spec.labels)
    for name, ob in ((spec.rings, rings_ob), (spec.labels, labels_ob)):
        if ob is None or ob.type != 'MESH':
            raise BuildError(f"heart.build.json \"leads\": the export collection has no mesh {name!r} "
                             "(the \"parts\" stage makes it)")
    frontal, horizontal = find_rings(rings_ob)
    if np.linalg.norm(frontal.centre - horizontal.centre) > spec.spoke_reach:
        raise BuildError(f"the two rings of {spec.rings!r} do not share a centre")

    notes, depth = _edit_labels(spec, labels_ob, (frontal.centre + horizontal.centre) / 2, cols)

    free_name(bpy.data.objects, AXES_NAME, "object")
    free_name(bpy.data.meshes, AXES_NAME, "mesh")
    mesh, halves = _axes_mesh(spec, frontal, horizontal)
    ink = _ink_material()
    mesh.materials.append(ink)
    ob = tag(bpy.data.objects.new(AXES_NAME, mesh))
    ob.color = (*linear_rgb(INK), 1.0)
    cols.export.objects.link(ob)
    shared = len(spec.frontal) * 2 + len(spec.horizontal) * 2 - len(halves)
    notes.append(f"{AXES_NAME}: {len(spec.frontal)} frontal and {len(spec.horizontal)} horizontal axes, "
                 f"{len(halves)} half-axes ({shared} shared by two leads), "
                 f"{sum(len(p.vertices) - 2 for p in mesh.polygons):,} triangles; "
                 f"rings {frontal.inner * 1000:.1f} mm inside")
    notes += _more_leads(spec, horizontal, depth, ink, labels_ob.material_slots[0].material, cols)
    return notes
