"""Checks of the export collection against Docs/asset-spec-3d-heart.md §4 and §13, run before every
export. Errors stop the export; warnings point at features the viewers will hide.

The checks see the meshes the way the exporter and the viewers do: after modifiers, with the role
classify() gives each mesh name.
"""

from dataclasses import dataclass, field
from pathlib import Path

import bpy

from . import contraction, coronaries, manifest, trim
from .config import asset_dir
from .layout import BASE, EXPORT, GUIDES, Collections
from .naming import HEART_ROLES, classify, parts

MAX_TRIS = 500_000           # asset-spec §4: whole model, Android budget
HEART_SIZE_M = (0.05, 0.30)  # a real heart is ~0.12 m; outside this the units or scale are wrong
# tools/make-heart-infarct-maps.py reads these meshes' UVs and base colour: the realistic skin, split
# from the artist's `hear`, all on one texture atlas (keep in step with HEART_MESHES there)
INFARCT_MESHES = ("heart_real_myocardium", "heart_real_veins")
COND_NODES = [f"cond_node_{k}" for k in ("sa", "atria", "av", "his", "bundles", "purkinje", "apex")]


@dataclass
class Report:
    rows: list = field(default_factory=list)       # (object, role, triangles)
    total: int = 0
    warnings: list = field(default_factory=list)
    errors: list = field(default_factory=list)

    def summary(self) -> str:
        lines = ["export collection:"]
        lines += [f"  {name:28s} {role:11s} {tris:>8,} tris" for name, role, tris in self.rows]
        lines.append(f"  {'total':40s} {self.total:>8,} tris (limit {MAX_TRIS:,})")
        lines += [f"warning: {w}" for w in self.warnings]
        lines += [f"error: {e}" for e in self.errors]
        return "\n".join(lines)


def _mesh_stats(ob, depsgraph):
    """Triangles and world-space bounding-box size after modifiers (the export applies them)."""
    ev = ob.evaluated_get(depsgraph)
    me = ev.to_mesh()
    try:
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        pts = [ev.matrix_world @ v.co for v in me.vertices]
        size = max((max(p[i] for p in pts) - min(p[i] for p in pts)) for i in range(3)) if pts else 0.0
    finally:
        ev.to_mesh_clear()
    return tris, size


def _material_images(ob):
    for slot in ob.material_slots:
        if slot.material and slot.material.node_tree:
            for node in slot.material.node_tree.nodes:
                if node.type == 'TEX_IMAGE' and node.image:
                    yield node.image


def _actions(objects):
    """Actions that animate the objects or their shape keys (what the exporter will write)."""
    found = set()
    for ob in objects:
        for owner in (ob, getattr(ob.data, "shape_keys", None)):
            anim = getattr(owner, "animation_data", None) if owner is not None else None
            if anim and anim.action:
                found.add(anim.action.name)
    return found


def check(cfg: dict, cols: Collections, scene) -> Report:
    r = Report()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    objects = sorted(cols.export.all_objects, key=lambda o: o.name)
    if not objects:
        r.errors.append("the export collection is empty: run the build first")

    for ob in objects:
        if ob.type == 'EMPTY':
            continue  # locators such as cond_node_* export as plain named nodes
        if ob.type != 'MESH':
            r.errors.append(f"{ob.name!r} is a {ob.type}; the export collection holds only meshes and empties")
            continue
        role = classify(ob.data.name)
        tris, size = _mesh_stats(ob, depsgraph)
        r.total += tris
        r.rows.append((ob.name, role, tris))
        if ob.data.name != ob.name:
            r.errors.append(f"object {ob.name!r} uses mesh data {ob.data.name!r}: they must match "
                            "(the viewers read the mesh name, other apps the object name)")
        if role == "coronary" and coronaries.code_of(ob.name) is None:
            r.errors.append(f"{ob.name!r} is not named coro_<CODE>_<n> with a code of asset-spec §5")
        if role in ("outer", "cutaway", "coronary"):
            if not ob.data.uv_layers:
                r.errors.append(f"heart skin {ob.name!r} has no UV map (asset-spec §13)")
            if role == "outer" and not HEART_SIZE_M[0] <= size <= HEART_SIZE_M[1]:
                r.errors.append(f"heart skin {ob.name!r} is {size:.3f} m across, expected about 0.12 m: "
                                "check the object scale and that the scene unit scale is 1.0")
            for img in _material_images(ob):
                if not img.packed_file and img.source == 'FILE' and not Path(bpy.path.abspath(img.filepath)).is_file():
                    r.errors.append(f"texture {img.name!r} on {ob.name!r} is missing: {bpy.path.abspath(img.filepath)}")

    roles = {role for _, role, _ in r.rows}
    if objects and "outer" not in roles:
        r.errors.append("no outer heart skin: name it `heart_real_*` (asset-spec §4.1)")
    if objects and "cutaway" not in roles:
        r.warnings.append("no cutaway skin (`heart_cutaway_*`): the Cut view will be unavailable")
    if r.total > MAX_TRIS:
        r.errors.append(f"{r.total:,} triangles, the limit is {MAX_TRIS:,} (asset-spec §4)")

    names = {ob.name for ob in objects}
    skin_materials = set()
    for name in INFARCT_MESHES:
        ob = cols.export.all_objects.get(name)
        if ob is None or ob.type != 'MESH':
            r.warnings.append(f"no mesh named {name!r}: make-heart-infarct-maps.py and the tests expect it")
            continue
        mats = [s.material for s in ob.material_slots if s.material]
        if len(mats) > 1:
            r.errors.append(f"{name!r} has more than one material, so it would export as several "
                            "primitives; make-heart-infarct-maps.py needs exactly one")
        skin_materials.update(m.name for m in mats)
    if len(skin_materials) > 1:
        r.errors.append(f"{', '.join(INFARCT_MESHES)} use different materials ({', '.join(sorted(skin_materials))}): "
                        "the infarct maps need them on one texture atlas")

    # Coronary branches (§5): they are part of the realistic skin's surface, on its texture atlas.
    branches = [ob for ob in objects if ob.type == 'MESH' and classify(ob.data.name) == "coronary"]
    codes = {code for ob in branches if (code := coronaries.code_of(ob.name))}
    for ob in branches:
        mats = {s.material.name for s in ob.material_slots if s.material}
        if skin_materials and mats != skin_materials:
            r.errors.append(f"{ob.name!r} must use the realistic skin's material, as the infarct maps cover it")
    if branches or cfg.get("coronaries"):
        for code in coronaries.REQUIRED:
            if code not in codes:
                r.errors.append(f"no coro_{code}_* mesh: {', '.join(coronaries.REQUIRED)} are required (asset-spec §5)")
    try:
        for t in trim.settings(cfg):                   # coronaries.trims: shortened after the export
            if t["code"] not in codes:
                r.errors.append(f"coronaries.trims names {t['code']}, but the model has no coro_{t['code']}_* mesh")
    except trim.TrimError as e:
        r.errors.append(str(e))
    errors, warnings = coronaries.check_sidecar(asset_dir() / coronaries.SIDECAR, codes)
    r.errors += errors
    r.warnings += warnings

    present = [n for n in COND_NODES if n in names]
    if present and len(present) < len(COND_NODES):
        r.warnings.append("conduction locators missing: "
                          f"{', '.join(n for n in COND_NODES if n not in present)} (asset-spec §4.2)")
    still = [ob.name for ob in objects if ob.type == 'MESH' and classify(ob.data.name) in HEART_ROLES
             and [k.name for k in getattr(ob.data.shape_keys, "key_blocks", [])][1:] != list(contraction.KEYS)]
    if still:
        r.errors.append(f"no shape keys {' and '.join(contraction.KEYS)} on {', '.join(still)}: the layers of "
                        "the heart would come apart when it beats")
    actions = _actions(objects)
    if actions != {"beat"}:
        r.errors.append(f"animations {sorted(actions)}: the viewers expect one clip named `beat` (asset-spec §4.3)")

    try:
        manifest.settings(cfg)
    except manifest.ManifestError as e:
        r.errors.append(str(e))

    # Things the build would silently leave out.
    listed = {p.base for p in parts(cfg)}
    for ob in sorted(cols.base.all_objects, key=lambda o: o.name):
        if ob.type == 'MESH' and ob.name not in listed:
            r.warnings.append(f"base object {ob.name!r} is not in heart.build.json \"parts\", so it is not exported")
    homed = {ob.name for c in (cols.base, cols.guides, cols.export) for ob in c.all_objects}
    for ob in sorted(scene.objects, key=lambda o: o.name):
        if ob.name not in homed and ob.type in ('MESH', 'EMPTY', 'CURVE'):
            r.warnings.append(f"{ob.name!r} is outside the {BASE}/{GUIDES}/{EXPORT} collections, so the build ignores it")
    return r
