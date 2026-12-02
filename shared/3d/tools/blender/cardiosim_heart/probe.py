"""A trial model for the platform importers (plan stage 0, risk 3).

Before the conduction system (plan stage 4) and the contraction clip (stage 6) are built for real, the
Windows and Android apps need to show that they read what those stages will put in heart.glb:

  - a morph-target clip named `beat` that animates several meshes at once (asset-spec §4.3),
  - empties named cond_node_* (the conduction locators of asset-spec §4.2),
  - a cond_* mesh with an emissive material (asset-spec §8).

`build_heart.py --probe` writes the normal model plus these to build/probe/heart.probe.glb. The shapes
are deliberately crude: the locators come from heart.conduction.json, the path is a tube through them,
and the shape keys squeeze the atria and the ventricles towards their centres. Only the structure of
the file is under test, not the anatomy.
"""

import json

import bpy
import numpy as np

from . import beat
from .config import BuildError, asset_dir
from .frame import gltf_to_blender
from .layout import Collections, free_name, tag
from .naming import HEART_ROLES, classify

NODE_KEYS = ("sa", "atria", "av", "his", "bundles", "purkinje", "apex")
PATH_NAME = "cond_probe_path"
GLOW_NAME = "cond_probe_glow"
GLOW = (1.0, 0.82, 0.10, 1.0)  # bright yellow: the Windows importer reads base colour only, so it must glow without emission
TUBE_RADIUS = 0.0008           # 1.6 mm across
BLEND_ZONE = 0.010             # the squeeze fades in over 10 mm either side of the AV plane


def conduction_nodes() -> list[tuple[str, tuple]]:
    """(key, Blender position) of the seven conduction nodes in heart.conduction.json."""
    path = asset_dir() / "heart.conduction.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise BuildError(f"the probe needs {path}: {e}") from None
    anchors = {}
    for n in data if isinstance(data, list) else []:
        key, anchor = n.get("key", n.get("Key")), n.get("anchor", n.get("Anchor"))
        if isinstance(key, str) and isinstance(anchor, list) and len(anchor) == 3:
            anchors[key] = anchor
    missing = [k for k in NODE_KEYS if k not in anchors]
    if missing:
        raise BuildError(f"{path} has no anchor for {', '.join(missing)}")
    return [(k, gltf_to_blender(anchors[k])) for k in NODE_KEYS]


def _add_locators(nodes, cols: Collections) -> None:
    for key, co in nodes:
        name = f"cond_node_{key}"
        free_name(bpy.data.objects, name, "object")
        ob = tag(bpy.data.objects.new(name, None))
        ob.empty_display_type = 'SPHERE'
        ob.empty_display_size = 0.002
        ob.location = co
        cols.export.objects.link(ob)


def _glow_material() -> bpy.types.Material:
    free_name(bpy.data.materials, GLOW_NAME, "material")
    mat = tag(bpy.data.materials.new(GLOW_NAME))
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs["Base Color"].default_value = GLOW
    bsdf.inputs["Emission Color"].default_value = GLOW
    bsdf.inputs["Emission Strength"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.4
    return mat


def _add_path(nodes, cols: Collections) -> None:
    """A tube through the nodes: a bevelled curve, converted to a mesh."""
    curve = tag(bpy.data.curves.new(PATH_NAME + "_curve", 'CURVE'))
    curve.dimensions = '3D'
    curve.resolution_u = 8
    curve.bevel_depth = TUBE_RADIUS
    curve.bevel_resolution = 2
    curve.use_fill_caps = True
    spline = curve.splines.new('BEZIER')
    spline.bezier_points.add(len(nodes) - 1)
    for bp, (_, co) in zip(spline.bezier_points, nodes):
        bp.co = co
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
    tmp = tag(bpy.data.objects.new(PATH_NAME + "_curve", curve))
    cols.export.objects.link(tmp)
    try:
        mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    finally:
        bpy.data.objects.remove(tmp, do_unlink=True)
        bpy.data.curves.remove(curve)
    free_name(bpy.data.objects, PATH_NAME, "object")
    free_name(bpy.data.meshes, PATH_NAME, "mesh")
    tag(mesh).name = PATH_NAME
    mesh.materials.append(_glow_material())
    ob = tag(bpy.data.objects.new(PATH_NAME, mesh))
    cols.export.objects.link(ob)


def _world_coords(ob) -> np.ndarray:
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    m = np.array(ob.matrix_world, dtype=np.float64)
    return co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def _smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _add_contraction_keys(cfg: dict, meshes, av_height: float) -> None:
    """Shape keys atrial_systole / ventricular_systole: points above the AV plane move towards the
    atria's centre, points below it towards the ventricles'. One field in world space for every mesh,
    so the layers move together."""
    amp = cfg.get("probe") or {}
    a_atr = float(amp.get("atrial_contraction", 0.04))
    a_ven = float(amp.get("ventricular_contraction", 0.07))
    skin = np.concatenate([_world_coords(ob) for ob in meshes if classify(ob.data.name) == "outer"])
    c_atr = skin[skin[:, 2] > av_height].mean(axis=0)
    c_ven = skin[skin[:, 2] <= av_height].mean(axis=0)
    for ob in meshes:
        p = _world_coords(ob)
        h = p[:, 2] - av_height  # Blender +Z is the heart's base
        keys = {
            "atrial_systole": p + (c_atr - p) * (a_atr * _smoothstep(-BLEND_ZONE, BLEND_ZONE, h))[:, None],
            "ventricular_systole": p + (c_ven - p) * (a_ven * _smoothstep(BLEND_ZONE, -BLEND_ZONE, h))[:, None],
        }
        m = np.array(ob.matrix_world, dtype=np.float64)
        inv = np.linalg.inv(m[:3, :3])
        ob.shape_key_add(name="Basis", from_mix=False)
        for name, world in keys.items():
            kb = ob.shape_key_add(name=name, from_mix=False)
            kb.data.foreach_set("co", ((world - m[:3, 3]) @ inv.T).astype(np.float32).ravel())


def add(cfg: dict, cols: Collections, scene) -> None:
    """Adds the probe layers to an already built export collection."""
    nodes = conduction_nodes()
    _add_locators(nodes, cols)
    _add_path(nodes, cols)
    meshes = sorted((ob for ob in cols.export.all_objects
                     if ob.type == 'MESH' and classify(ob.data.name) in HEART_ROLES), key=lambda o: o.name)
    if not any(classify(ob.data.name) == "outer" for ob in meshes):
        raise BuildError("the probe needs an outer heart skin in the export collection")
    _add_contraction_keys(cfg, meshes, av_height=dict(nodes)["av"][2])
    fps, last, weights = beat.weights_per_frame(cfg)
    beat.animate(scene, meshes, weights, fps, last)
