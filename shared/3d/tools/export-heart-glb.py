"""
Exports the Blender master shared/3d/source/heart.blend to shared/3d/heart.glb with the settings the
viewers expect, after checking the scene against Docs/asset-spec-3d-heart.md. Run it with Blender:

    macOS:   /Applications/Blender.app/Contents/MacOS/Blender -b shared/3d/source/heart.blend -P shared/3d/tools/export-heart-glb.py
    Windows: "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" -b shared\\3d\\source\\heart.blend -P shared\\3d\\tools\\export-heart-glb.py

or open heart.blend in Blender and run this file from the Scripting workspace (Text > Open, then Run Script).
Command-line options go after `--`, e.g. `... -P shared/3d/tools/export-heart-glb.py -- --check`:

    --check       run the checks only, write nothing
    --out PATH    write the .glb somewhere else instead of shared/3d/heart.glb

If a check fails, nothing is written (and a command-line run exits with status 1).
Afterwards run the runtime tests, and rebuild the infarct maps if the `hear` UV layout changed:

    node --test shared/3d/runtime/cardiosim3d.test.mjs
    python3 shared/3d/tools/make-heart-infarct-maps.py
"""

import argparse
import sys
from pathlib import Path

import bpy

MAX_TRIS = 500_000           # asset-spec §4: whole scene, Android budget
INFARCT_MESH = "hear"        # make-heart-infarct-maps.py reads this mesh's UVs and base colour
COND_NODES = [f"cond_node_{k}" for k in ("sa", "atria", "av", "his", "bundles", "purkinje", "apex")]
HEART_SIZE_M = (0.05, 0.30)  # a real heart is ~0.12 m; outside this the units or scale are wrong

# Same rules as classifyMesh() in runtime/cardiosim3d.js: the viewers pick each part's role by its
# glTF mesh name, which Blender takes from the mesh data name (the node name is the object name).
NON_HEART_TOKENS = ("silhouette", "human", "ecg", "lead", "axes", "text")
SILHOUETTE_TOKENS = ("silhouette", "human", "body", "torso", "mannequin")
CUTAWAY_SKIN_TOKENS = ("_half", "half_", "cutaway", "cross_section", "crosssection", "heart_edu", "_edu")


def classify(name):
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


class CheckFailed(Exception):
    pass


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="export-heart-glb.py")
    p.add_argument("--check", action="store_true", help="run the checks only, write nothing")
    p.add_argument("--out", type=Path, help="output .glb (default: shared/3d/heart.glb)")
    return p.parse_args(argv)


def default_out():
    blend = Path(bpy.data.filepath)
    if not bpy.data.filepath:
        raise CheckFailed("no .blend is open: open shared/3d/source/heart.blend first")
    if blend.parent.name != "source":
        raise CheckFailed(f"{blend} is not in shared/3d/source/, so pass --out explicitly")
    return blend.parent.parent / "heart.glb"


def mesh_stats(ob, depsgraph):
    """Triangle count and world-space bounding-box size, after modifiers (export applies them)."""
    ev = ob.evaluated_get(depsgraph)
    me = ev.to_mesh()
    try:
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        pts = [ev.matrix_world @ v.co for v in me.vertices]
        size = max((max(p[i] for p in pts) - min(p[i] for p in pts)) for i in range(3)) if pts else 0.0
    finally:
        ev.to_mesh_clear()
    return tris, size


def material_images(ob):
    for slot in ob.material_slots:
        if slot.material and slot.material.node_tree:
            for node in slot.material.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    yield node.image


def check_scene():
    """Returns (summary rows, warnings); raises CheckFailed listing every error found."""
    errors, warnings, rows = [], [], []
    depsgraph = bpy.context.evaluated_depsgraph_get()
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    total = 0
    for ob in sorted(meshes, key=lambda o: o.name):
        role = classify(ob.data.name)
        tris, size = mesh_stats(ob, depsgraph)
        total += tris
        rows.append((ob.name, role, tris))
        if ob.data.name != ob.name:
            errors.append(f"object {ob.name!r} uses mesh data {ob.data.name!r}: rename one so they match "
                          "(the viewers read the mesh name, other apps read the object name)")
        if role in ("outer", "cutaway"):
            if not ob.data.uv_layers:
                errors.append(f"heart skin {ob.name!r} has no UV map (asset-spec §13)")
            if role == "outer" and not HEART_SIZE_M[0] <= size <= HEART_SIZE_M[1]:
                errors.append(f"heart skin {ob.name!r} is {size:.3f} m across, expected about 0.12 m: "
                              "check the object scale and that the scene unit scale is 1.0")
            for img in material_images(ob):
                if not img.packed_file and img.source == "FILE" and not Path(bpy.path.abspath(img.filepath)).is_file():
                    errors.append(f"texture {img.name!r} on {ob.name!r} is missing: {bpy.path.abspath(img.filepath)}")
    roles = [r for _, r, _ in rows]
    if "outer" not in roles:
        errors.append("no outer heart skin: name it `hear` or `heart_real_*` (asset-spec §4.1)")
    if "cutaway" not in roles:
        warnings.append("no cutaway skin (`heart_half` / `heart_edu_*`): the Cut view will be unavailable")
    if total > MAX_TRIS:
        errors.append(f"{total:,} triangles in the scene, the limit is {MAX_TRIS:,} (asset-spec §4)")

    infarct = bpy.context.scene.objects.get(INFARCT_MESH)
    if infarct is None or infarct.type != "MESH":
        warnings.append(f"no mesh named {INFARCT_MESH!r}: make-heart-infarct-maps.py and the runtime tests expect it")
    elif len([s for s in infarct.material_slots if s.material]) > 1:
        errors.append(f"{INFARCT_MESH!r} has more than one material, so it would export as several primitives; "
                      "make-heart-infarct-maps.py needs exactly one")

    present = [n for n in COND_NODES if n in bpy.context.scene.objects]
    if present and len(present) < len(COND_NODES):
        warnings.append(f"conduction locators missing: {', '.join(n for n in COND_NODES if n not in present)} (asset-spec §4.2)")
    if bpy.data.actions and "beat" not in bpy.data.actions:
        warnings.append("there are animations but none is named `beat` (asset-spec §4.3)")

    if errors:
        raise CheckFailed("\n".join(f"  - {e}" for e in errors))
    return rows, total, warnings


def export(out):
    # Shape keys only survive the export when modifiers are not applied (glTF exporter limitation).
    has_shape_keys = any(o.type == "MESH" and o.data.shape_keys for o in bpy.context.scene.objects)
    settings = dict(
        filepath=str(out), export_format="GLB",
        use_selection=False, use_visible=False, use_renderable=False, use_active_collection=False,
        export_yup=True,                          # glTF +Y up; the model's front faces +Z (asset-spec §4)
        export_apply=not has_shape_keys,
        export_texcoords=True, export_normals=True, export_tangents=False,
        export_materials="EXPORT", export_image_format="AUTO",
        export_cameras=False, export_lights=False, export_extras=False,
        export_animations=True, export_morph=True, export_skins=True,
        export_draco_mesh_compression_enable=False,  # the viewers have no Draco decoder
    )
    known = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    for key in [k for k in settings if k not in known]:
        print(f"note: this Blender's glTF exporter has no `{key}` option; skipping it")
        del settings[key]
    out.parent.mkdir(parents=True, exist_ok=True)
    result = bpy.ops.export_scene.gltf(**settings)
    if "FINISHED" not in result:
        raise CheckFailed(f"glTF export did not finish: {result}")


def main():
    args = parse_args()
    out = (args.out.resolve() if args.out else default_out())
    rows, total, warnings = check_scene()
    print("\nheart.blend parts:")
    for name, role, tris in rows:
        print(f"  {name:28s} {role:11s} {tris:>8,} tris")
    print(f"  {'total':40s} {total:>8,} tris (limit {MAX_TRIS:,})")
    for w in warnings:
        print(f"warning: {w}")
    if args.check:
        print("\nchecks passed (--check: nothing written)")
        return
    export(out)
    print(f"\nwrote {out} ({out.stat().st_size / 1e6:.1f} MB)")
    print("next: node --test shared/3d/runtime/cardiosim3d.test.mjs")
    print("      and, if the `hear` UV layout changed: python3 shared/3d/tools/make-heart-infarct-maps.py")


try:
    main()
except CheckFailed as e:
    print(f"\nexport-heart-glb: nothing written.\n{e}", file=sys.stderr)
    if bpy.app.background:
        sys.exit(1)
    raise
