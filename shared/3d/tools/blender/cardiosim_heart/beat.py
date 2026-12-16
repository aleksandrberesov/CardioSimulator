"""The contraction clip `beat` (asset-spec §4.3): one glTF animation that drives the shape keys of every
mesh in the export collection.

glTF animates morph weights per node, while Blender keeps each mesh's shape-key animation on that
mesh's own Key data block. A slotted action (Blender 4.4+) can animate several data blocks, one slot
each, and the glTF exporter (ACTIONS mode, merged by action name) writes it as ONE animation with a
`weights` channel per mesh and no node transform channels, i.e. no root motion.

The shapes, `atrial_systole` and `ventricular_systole`, come from contraction.py: one motion over space, the
same for every mesh, so the layers of the heart move together. The conduction system follows it along the
middle of its tubes: the wall gets thicker around them, they do not.

Timing comes from "beat" in heart.build.json: frames per second, cycle length, and per shape key an
(onset, peak, end) in milliseconds after the SA node fires. Weights are 0 at the first and the last
frame, so the clip loops without a seam. The onsets follow the arrival times of heart.conduction.json: the
atria contract during the P wave, the ventricles once the impulse has reached their muscle, and they are
smallest at the end of the T wave. The viewers stretch the clip to other heart rates by these times
(beatClipTime() in runtime/cardiosim3d.js; BEAT_CLIP there holds the same numbers, and a test compares them).
"""

import math

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from . import contraction
from .config import BuildError
from .frame import gltf_to_blender
from .layout import Collections, tag
from .naming import HEART_ROLES, classify

ACTION_NAME = "beat"
MAX_TUBE_M = 0.004  # the thickest tube of the conduction system, the nodes included, is thinner than this
MIN_VOLUME = 0.15  # what a bit of tissue may shrink to; the middle of a cavity goes down to about 0.25


def timeline(cfg: dict) -> tuple[int, int, dict]:
    """(fps, last frame, {shape key: (onset, peak, end) ms}) from heart.build.json "beat"."""
    beat = cfg.get("beat") or {}
    try:
        fps = int(beat["fps"])
        cycle_ms = float(beat["cycle_ms"])
        phases = {k: tuple(float(x) for x in v) for k, v in beat["phases_ms"].items()}
    except (KeyError, TypeError, ValueError) as e:
        raise BuildError(f"heart.build.json \"beat\" needs fps, cycle_ms and phases_ms: {e}") from None
    for key, (onset, peak, end) in phases.items():
        if not 0 <= onset < peak < end <= cycle_ms:
            raise BuildError(f"heart.build.json \"beat\": phase {key!r} needs 0 <= onset < peak < end <= cycle_ms")
    return fps, round(cycle_ms / 1000 * fps), phases


def phase_weight(t_ms: float, onset: float, peak: float, end: float) -> float:
    """0 before onset and after end, 1 at peak, eased in between."""
    if t_ms <= onset or t_ms >= end:
        return 0.0
    if t_ms <= peak:
        return 0.5 - 0.5 * math.cos(math.pi * (t_ms - onset) / (peak - onset))
    return 0.5 + 0.5 * math.cos(math.pi * (t_ms - peak) / (end - peak))


def weights_per_frame(cfg: dict) -> tuple[int, int, dict]:
    """(fps, last frame, {shape key: [weight at frame 0 .. last frame]})."""
    fps, last, phases = timeline(cfg)
    return fps, last, {
        key: [phase_weight(f * 1000 / fps, *ph) for f in range(last + 1)] for key, ph in phases.items()
    }


def heart_meshes(cols: Collections) -> list:
    """The meshes that beat: every layer of the heart, not the lead scheme nor the body."""
    return sorted((ob for ob in cols.export.all_objects
                   if ob.type == 'MESH' and classify(ob.data.name) in HEART_ROLES), key=lambda o: o.name)


def tube_middles(ob, co: np.ndarray) -> np.ndarray:
    """For each vertex of a mesh of tubes, the point in the middle of its tube: half way to the far side."""
    tubes = BVHTree.FromPolygons([tuple(c) for c in co], [tuple(p.vertices) for p in ob.data.polygons])
    normals = np.empty(len(co) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("normal", normals)
    out = co.copy()
    for i, n in enumerate(normals.reshape(-1, 3)):
        _, _, _, across = tubes.ray_cast(Vector(co[i] - n * 1e-5), Vector(-n), MAX_TUBE_M)
        if across is not None:
            out[i] -= n * across / 2
    return out


def add_shape_keys(ob, field: contraction.Contraction) -> float:
    """Gives a mesh the shape keys of contraction.py. Returns how far its furthest vertex moves, in metres."""
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    to_gltf = np.linalg.inv(np.array([gltf_to_blender(e) for e in np.eye(3)]).T)
    m = np.array(ob.matrix_world, dtype=np.float64)
    local_to_gltf = to_gltf @ m[:3, :3]
    follows = tube_middles(ob, co) if classify(ob.data.name) == "conduction" else co
    points = follows @ local_to_gltf.T + to_gltf @ m[:3, 3]
    ob.shape_key_add(name="Basis", from_mix=False)
    furthest = 0.0
    for key in contraction.KEYS:
        move = field.displacement(key, points)
        squeezed = float(np.linalg.det(field.gradient(key, points)).min(initial=1.0))
        if squeezed < MIN_VOLUME:
            raise BuildError(f"{key} squeezes part of {ob.name!r} to {squeezed:.2f} of its volume (limit {MIN_VOLUME}) and "
                             "may fold it: lower \"inward_mm\" or widen \"radius_mm\" in heart.build.json \"beat\"")
        furthest = max(furthest, float(np.linalg.norm(move, axis=1).max(initial=0.0)))
        block = ob.shape_key_add(name=key, from_mix=False)
        block.data.foreach_set("co", (co + move @ np.linalg.inv(local_to_gltf).T).astype(np.float32).ravel())
    return furthest


def build(cfg: dict, cols: Collections, scene) -> list[str]:
    """The last stage of the build: shape keys on every heart mesh and the clip that drives them."""
    try:
        field = contraction.Contraction(cfg)
    except contraction.ContractionError as e:
        raise BuildError(str(e)) from None
    fps, last, weights = weights_per_frame(cfg)
    if set(weights) != set(contraction.KEYS):
        raise BuildError(f"heart.build.json \"beat\": phases_ms needs {' and '.join(contraction.KEYS)}")
    meshes = heart_meshes(cols)
    if not meshes:
        raise BuildError("the beat needs a heart in the export collection")
    furthest = max(add_shape_keys(ob, field) for ob in meshes)
    animate(scene, meshes, weights, fps, last)
    scene.frame_set(0)
    return [f"beat: {len(meshes)} meshes, {last + 1} frames at {fps} fps, the furthest point moves {furthest * 1000:.1f} mm"]


def animate(scene, meshes, weights: dict, fps: int, last_frame: int) -> bpy.types.Action:
    """Creates the `beat` action: one slot per mesh's shape keys, one linear F-curve per shape key it
    has, keyed on every frame. Sets the scene to fps and 0..last_frame so the exporter samples the
    same frames."""
    if bpy.data.actions.get(ACTION_NAME) is not None:
        raise BuildError(f"an action named {ACTION_NAME!r} already exists outside the build: rename it")
    scene.render.fps, scene.render.fps_base = fps, 1.0
    scene.frame_start, scene.frame_end = 0, last_frame

    action = tag(bpy.data.actions.new(ACTION_NAME))
    strip = action.layers.new("beat").strips.new(type='KEYFRAME')
    for ob in meshes:
        key = ob.data.shape_keys
        if key is None:
            raise BuildError(f"{ob.name!r} has no shape keys to animate")
        key.name = ob.name
        slot = action.slots.new(id_type='KEY', name=ob.name)
        anim = key.animation_data_create()
        anim.action = action
        anim.action_slot = slot
        bag = strip.channelbag(slot, ensure=True)
        for name, values in weights.items():
            if name not in key.key_blocks:
                continue
            fc = bag.fcurves.new(f'key_blocks["{name}"].value')
            fc.keyframe_points.add(len(values))
            fc.keyframe_points.foreach_set("co", [c for f, w in enumerate(values) for c in (f, w)])
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'
            fc.update()
    return action
