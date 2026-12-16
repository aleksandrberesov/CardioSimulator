"""A trial model for the platform importers (plan stage 0, risk 3).

Before the contraction clip (plan stage 6) is built for real, the Windows and Android apps need to show
that they read what it will put in heart.glb: a morph-target clip named `beat` that animates several
meshes at once (asset-spec §4.3). `build_heart.py --probe` writes the normal model plus such a clip to
build/probe/. The shape keys are deliberately crude: they squeeze the atria and the ventricles towards
their centres. Only the structure of the file is under test, not the contraction.

(Until stage 4 the probe also carried trial versions of the cond_node_* locators and of a cond_* mesh;
the normal model has the real ones now.)
"""

import numpy as np

from . import beat, conduction
from .config import BuildError
from .layout import Collections
from .naming import HEART_ROLES, classify

BLEND_ZONE = 0.010             # the squeeze fades in over 10 mm either side of the AV plane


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
    """Adds the trial clip to an already built export collection."""
    meshes = sorted((ob for ob in cols.export.all_objects
                     if ob.type == 'MESH' and classify(ob.data.name) in HEART_ROLES), key=lambda o: o.name)
    if not any(classify(ob.data.name) == "outer" for ob in meshes):
        raise BuildError("the probe needs an outer heart skin in the export collection")
    _add_contraction_keys(cfg, meshes, av_height=dict(conduction.locators())["av"][2])
    fps, last, weights = beat.weights_per_frame(cfg)
    beat.animate(scene, meshes, weights, fps, last)
