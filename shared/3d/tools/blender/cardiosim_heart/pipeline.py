"""The build: base + guides + source/heart.build.json -> the export collection (plan §3.2).

Stages run in a fixed order and each needs the ones before it (names -> coronaries -> conduction -> leads
-> beat). `beat` is always last, because the contraction gives shape keys to every mesh of the heart.
"""

from dataclasses import dataclass, field

import bpy

from . import beat, conduction, config, coronaries, layout, leads, naming
from .config import BuildError

STAGES = ("layout", "parts", "coronaries", "conduction", "leads", "beat")
GENERATORS = {"parts": naming.build_parts, "coronaries": coronaries.build,
              "conduction": conduction.build, "leads": leads.build}  # stage -> fn(cfg, cols) -> notes; "layout" is ensure_layout()


@dataclass
class Build:
    cfg: dict
    cols: layout.Collections
    notes: list = field(default_factory=list)


def run(scene=None, stop_after: str | None = None) -> Build:
    """Rebuilds the export collection through `stop_after` (default: every stage)."""
    scene = scene or bpy.context.scene
    if stop_after is not None and stop_after not in STAGES:
        raise BuildError(f"unknown stage {stop_after!r}; stages: {', '.join(STAGES)}")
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
        elif stage == "beat":
            build.notes += beat.build(cfg, cols, scene)
        if stage == stop_after:
            break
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
