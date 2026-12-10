"""Mesh roles and export names.

The viewers give every glTF mesh a role from its name: classifyMesh() in runtime/cardiosim3d.js and
Heart3DDialog in the Windows app. classify() below applies the same rules so the checks see the model
the way the viewers will.

The export names come from "parts" in source/heart.build.json, one entry per base object (plan stage 1,
decision Р2):

    {"base": "base_heart_half", "export": "heart_cutaway_myocardium"}

A part can also be split by its disconnected pieces ("islands"): the artist's `hear` holds the
myocardium, the great vessels and the coronary vessels as separate tubes. Each "split" rule names an
export mesh and the islands it takes, by mesh density and by the average colour of the island in the
base-colour texture; islands no rule takes stay in the part's own "export" mesh:

    {"base": "base_hear", "export": "heart_real_myocardium",
     "split": [{"export": "heart_real_veins", "min_faces_per_cm2": 300, "min_blue_minus_red": 0.0}]}

Every split mesh keeps the artist's material, UVs and normals.
"""

from dataclasses import dataclass, field

import bmesh
import bpy
import numpy as np

from .config import BuildError
from .layout import BASE_PREFIX, Collections, free_name, tag

NON_HEART_TOKENS = ("silhouette", "human", "ecg", "lead", "axes", "text")
SILHOUETTE_TOKENS = ("silhouette", "human", "body", "torso", "mannequin")
CUTAWAY_SKIN_TOKENS = ("_half", "half_", "cutaway", "cross_section", "crosssection", "heart_edu", "_edu")

HEART_ROLES = ("outer", "cutaway", "coronary", "conduction")


def classify(name: str) -> str:
    """outer | cutaway | coronary | conduction | leads | silhouette, as classifyMesh() decides."""
    n = name.lower()
    if n.startswith("scaffold_") or any(t in n for t in SILHOUETTE_TOKENS):
        return "silhouette"
    if n.startswith("leads_") or any(t in n for t in NON_HEART_TOKENS):
        return "leads"
    if n.startswith("coro_"):
        return "coronary"
    if n.startswith("cond_"):
        return "conduction"
    if any(t in n for t in CUTAWAY_SKIN_TOKENS):
        return "cutaway"
    return "outer"


# ----------------------------------------------------------------------------- heart.build.json "parts"

RULE_LIMITS = ("min_faces_per_cm2", "max_faces_per_cm2", "min_blue_minus_red", "max_blue_minus_red")


@dataclass
class SplitRule:
    export: str
    limits: dict  # RULE_LIMITS key -> number

    def takes(self, island) -> bool:
        value = {"faces_per_cm2": island.faces_per_cm2, "blue_minus_red": island.blue_minus_red}
        for key, limit in self.limits.items():
            kind, metric = key.split("_", 1)
            if (kind == "min" and value[metric] < limit) or (kind == "max" and value[metric] > limit):
                return False
        return True


@dataclass
class Part:
    base: str
    export: str
    split: list = field(default_factory=list)

    @property
    def exports(self) -> list:
        return [self.export] + [r.export for r in self.split]


def _name(value, where: str) -> str:
    if not isinstance(value, str) or not value:
        raise BuildError(f"heart.build.json: {where} needs a name, got {value!r}")
    if value.startswith(BASE_PREFIX):
        raise BuildError(f"heart.build.json: export name {value!r} must not start with {BASE_PREFIX!r}")
    return value


def parts(cfg: dict) -> list[Part]:
    """The "parts" of heart.build.json, checked."""
    entries = cfg.get("parts")
    if not isinstance(entries, list) or not entries:
        raise BuildError("heart.build.json: \"parts\" must list the base objects to export")
    out = []
    for e in entries:
        if not (isinstance(e, dict) and isinstance(e.get("base"), str)):
            raise BuildError(f"heart.build.json: each part needs a \"base\" object name, got {e!r}")
        rules = []
        for r in e.get("split", []):
            if not isinstance(r, dict):
                raise BuildError(f"heart.build.json: a split rule of {e['base']!r} is not an object: {r!r}")
            unknown = set(r) - {"export", *RULE_LIMITS}
            if unknown:
                raise BuildError(f"heart.build.json: unknown split key(s) {sorted(unknown)} in {e['base']!r}; "
                                 f"known: export, {', '.join(RULE_LIMITS)}")
            limits = {k: r[k] for k in RULE_LIMITS if k in r}
            if not all(isinstance(v, (int, float)) for v in limits.values()):
                raise BuildError(f"heart.build.json: split limits of {e['base']!r} must be numbers")
            rules.append(SplitRule(_name(r.get("export"), f"a split rule of {e['base']!r}"), limits))
        out.append(Part(e["base"], _name(e.get("export"), f"part {e['base']!r}"), rules))
    exports = [x for p in out for x in p.exports]
    if len(set(exports)) != len(exports):
        raise BuildError("heart.build.json: two parts or split rules share an export name")
    return out


# ----------------------------------------------------------------------------- islands


@dataclass
class Island:
    faces: np.ndarray        # polygon indices
    area_cm2: float
    faces_per_cm2: float
    rgb: np.ndarray          # area-weighted mean base colour, 0..1
    blue_minus_red: float


def _base_colour_image(ob):
    """The image feeding the Base Color input of the object's first material (following links)."""
    mat = ob.material_slots[0].material if ob.material_slots else None
    if not (mat and mat.node_tree):
        return None
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)

    def upstream(socket, depth=0):
        for link in socket.links:
            node = link.from_node
            if node.type == 'TEX_IMAGE' and node.image:
                return node.image
            if depth < 8:
                for inp in node.inputs:
                    if (img := upstream(inp, depth + 1)) is not None:
                        return img
        return None

    return upstream(bsdf.inputs["Base Color"]) if bsdf else None


def islands(ob) -> list[Island]:
    """The object's disconnected pieces, with their density and mean base colour, largest first."""
    me = ob.data
    nv = len(me.vertices)
    edges = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", edges)
    parent = list(range(nv))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b in edges.reshape(-1, 2).tolist():
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
    root = np.array([find(i) for i in range(nv)])

    loop_start = np.empty(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get("loop_start", loop_start)
    corner_vert = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", corner_vert)
    face_island = root[corner_vert[loop_start]]

    me.calc_loop_triangles()
    n_tri = len(me.loop_triangles)
    tri_vert = np.empty(n_tri * 3, dtype=np.int64)
    me.loop_triangles.foreach_get("vertices", tri_vert)
    tri_loop = np.empty(n_tri * 3, dtype=np.int64)
    me.loop_triangles.foreach_get("loops", tri_loop)
    tri_face = np.empty(n_tri, dtype=np.int64)
    me.loop_triangles.foreach_get("polygon_index", tri_face)
    co = np.empty(nv * 3)
    me.vertices.foreach_get("co", co)
    m = np.array(ob.matrix_world)
    world = co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
    t = world[tri_vert.reshape(-1, 3)]
    tri_area = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)

    tri_rgb = np.zeros((n_tri, 3))
    img = _base_colour_image(ob)
    if img is not None and me.uv_layers.active is not None:
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)  # bottom row first, like Blender's UV v
        px = px.reshape(h, w, 4)
        uv = np.empty(len(me.loops) * 2)
        me.uv_layers.active.uv.foreach_get("vector", uv)
        tri_uv = uv.reshape(-1, 2)[tri_loop.reshape(-1, 3)].mean(axis=1)
        x = np.clip((tri_uv[:, 0] * w).astype(np.int64), 0, w - 1)
        y = np.clip((tri_uv[:, 1] * h).astype(np.int64), 0, h - 1)
        tri_rgb = px[y, x, :3].astype(np.float64)

    tri_island = face_island[tri_face]
    out = []
    for isl in np.unique(face_island):
        faces = np.flatnonzero(face_island == isl)
        sel = tri_island == isl
        area = tri_area[sel].sum()
        rgb = (tri_rgb[sel] * tri_area[sel, None]).sum(axis=0) / area if area > 0 else tri_rgb[sel].mean(axis=0)
        area_cm2 = area * 1e4
        out.append(Island(faces, area_cm2, len(faces) / area_cm2 if area_cm2 > 0 else float("inf"),
                          rgb, float(rgb[2] - rgb[0])))
    out.sort(key=lambda i: (-i.area_cm2, int(i.faces[0])))
    return out


# ----------------------------------------------------------------------------- build


def part_pieces(part: Part, pieces: list) -> dict:
    """{export name: its islands} of a split part: each island goes to the first rule that takes it,
    else to the part's own mesh."""
    owner = {}
    for isl in pieces:
        rule = next((r for r in part.split if r.takes(isl)), None)
        owner.setdefault(rule.export if rule else part.export, []).append(isl)
    return owner


def part_faces(part: Part, src, pieces: list) -> dict:
    """{export name: face mask over the base mesh}, for the names of the part that take a face."""
    out = {}
    for name, taken in part_pieces(part, pieces).items():
        keep = np.zeros(len(src.data.polygons), dtype=bool)
        for isl in taken:
            keep[isl.faces] = True
        out[name] = keep
    return out


def export_copy(src, mesh, name: str, cols: Collections):
    """A generated object named `name` with `mesh`, at the source object's place."""
    free_name(bpy.data.objects, name, "object")
    free_name(bpy.data.meshes, name, "mesh")
    ob = tag(src.copy())
    ob.data = tag(mesh)
    ob.name = ob.data.name = name
    ob.parent = None
    ob.matrix_world = src.matrix_world.copy()
    ob.hide_viewport = ob.hide_render = False
    cols.export.objects.link(ob)
    return ob


def mesh_with_faces(src_mesh, keep: np.ndarray, hold_normals: bool = False):
    """A copy of the mesh with only the faces where keep is true (and their edges and vertices);
    attributes such as UVs and custom normals come along.

    Blender stores a custom normal relative to the faces around its corner, so where the cut goes
    through a connected surface (not between two pieces of it) the normals along the new edge would
    drift and show as a seam. hold_normals writes the source's corner normals back."""
    mesh = src_mesh.copy()
    held = "cardiosim_normal"
    if hold_normals:
        normals = np.empty(len(src_mesh.loops) * 3, dtype=np.float32)
        src_mesh.corner_normals.foreach_get("vector", normals)
        mesh.attributes.new(held, 'FLOAT_VECTOR', 'CORNER').data.foreach_set("vector", normals)
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        bm.faces.ensure_lookup_table()
        drop = [bm.faces[i] for i in np.flatnonzero(~keep).tolist()]
        if drop:
            bmesh.ops.delete(bm, geom=drop, context='FACES')
        bm.to_mesh(mesh)
    finally:
        bm.free()
    if hold_normals:
        normals = np.empty(len(mesh.loops) * 3, dtype=np.float32)
        mesh.attributes[held].data.foreach_get("vector", normals)
        mesh.attributes.remove(mesh.attributes[held])
        mesh.normals_split_custom_set(normals.reshape(-1, 3).tolist())
    return mesh


def build_parts(cfg: dict, cols: Collections) -> list[str]:
    """Copies each base object into the export collection under its export name(s). Each copy has its
    own mesh data, named like the object (the viewers read the mesh name, other apps the object name),
    and shares the artist's materials, so textures and UVs come along unchanged. Returns notes."""
    notes = []
    for part in parts(cfg):
        src = bpy.data.objects.get(part.base)
        if src is None or src.name not in cols.base.all_objects:
            raise BuildError(f"heart.build.json lists {part.base!r}, but the base collection has no such object")
        if src.type != 'MESH':
            raise BuildError(f"base object {part.base!r} is a {src.type}, expected a mesh")
        if not part.split:
            export_copy(src, src.data.copy(), part.export, cols)
            continue

        pieces = islands(src)
        owner, masks = part_pieces(part, pieces), part_faces(part, src, pieces)
        summary = []
        for name in part.exports:
            if name not in masks:
                notes.append(f"warning: no piece of {part.base!r} matches the split rule for {name!r}")
                continue
            export_copy(src, mesh_with_faces(src.data, masks[name]), name, cols)
            summary.append(f"{name} {len(owner[name])} ({int(masks[name].sum()):,} faces)")
        notes.append(f"split {part.base!r}, {len(pieces)} pieces: " + ", ".join(summary))
    return notes
