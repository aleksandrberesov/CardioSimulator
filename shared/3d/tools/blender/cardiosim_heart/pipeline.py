"""The build: base + guides + source/heart.build.json -> the export collection (plan §3.2).

Stages run in a fixed order and each needs the ones before it. Plan stages 1-6 add their generators
to STAGES (names -> coronaries -> conduction -> leads), always with `beat` last, because the
contraction gives shape keys to every exported mesh.
"""

from dataclasses import dataclass, field

import bpy

from . import conduction, config, coronaries, layout, leads, naming, probe
from .config import BuildError

STAGES = ("layout", "parts", "coronaries", "conduction", "leads")
GENERATORS = {"parts": naming.build_parts, "coronaries": coronaries.build,
              "conduction": conduction.build, "leads": leads.build}  # stage -> fn(cfg, cols) -> notes; "layout" is ensure_layout()


@dataclass
class Build:
    cfg: dict
    cols: layout.Collections
    notes: list = field(default_factory=list)


def run(scene=None, stop_after: str | None = None, with_probe: bool = False) -> Build:
    """Rebuilds the export collection through `stop_after` (default: every stage). with_probe adds the
    platform probe layers (probe.py) on top of a full build."""
    scene = scene or bpy.context.scene
    if stop_after is not None and stop_after not in STAGES:
        raise BuildError(f"unknown stage {stop_after!r}; stages: {', '.join(STAGES)}")
    if with_probe and stop_after not in (None, STAGES[-1]):
        raise BuildError("the probe needs a full build")
    cfg = config.load()
    notes = []
    if (note := config.blender_version_note(cfg)):
        notes.append(f"warning: {note}")
    cols, layout_notes = layout.ensure_layout(scene)
    notes += layout_notes
    layout.clear_export(cols)
    build = Build(cfg, cols, notes)

    for stage in STAGES:
        if stage in GENERATORS:
            build.notes += GENERATORS[stage](cfg, cols) or []
        if stage == stop_after:
            break
    if with_probe:
        probe.add(cfg, cols, scene)
    layout.show(scene, cols, built=len(cols.export.all_objects) > 0)
    return build


def save(cols: layout.Collections, scene=None) -> None:
    """Saves heart.blend with the export collection empty: it is a build product, and leaving it out
    keeps the file small and unchanged until base or guides change."""
    scene = scene or bpy.context.scene
    layout.clear_export(cols)
    layout.show(scene, cols, built=False)
    result = bpy.ops.wm.save_mainfile(filepath=bpy.data.filepath, compress=True)
    if "FINISHED" not in result:
        raise BuildError(f"saving {bpy.data.filepath} did not finish: {result}")
