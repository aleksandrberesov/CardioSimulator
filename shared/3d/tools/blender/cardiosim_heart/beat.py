"""The contraction clip `beat` (asset-spec §4.3): one glTF animation that drives the shape keys of every
mesh in the export collection.

glTF animates morph weights per node, while Blender keeps each mesh's shape-key animation on that
mesh's own Key data block. A slotted action (Blender 4.4+) can animate several data blocks, one slot
each, and the glTF exporter (ACTIONS mode, merged by action name) writes it as ONE animation with a
`weights` channel per mesh and no node transform channels, i.e. no root motion. Checked on Blender
5.3 in plan stage 0 (see probe.py); plan stage 6 builds the real contraction on top of this.

Timing comes from "beat" in heart.build.json: frames per second, cycle length, and per shape key an
(onset, peak, end) in milliseconds after the SA node fires. Weights are 0 at the first and the last
frame, so the clip loops without a seam.
"""

import math

import bpy

from .config import BuildError
from .layout import tag

ACTION_NAME = "beat"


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
