"""Build pipeline for the CardioSim 3D heart (Docs/plans/2026-12-3d-heart-asset-spec-conformity.md).

Rebuilds the export collection of shared/3d/source/heart.blend from the artist's meshes (base), the
helper objects a developer places (guides) and source/heart.build.json, checks it against
Docs/asset-spec-3d-heart.md, and exports shared/3d/heart.glb. Command line:
shared/3d/tools/blender/build_heart.py. In Blender, as an add-on: the CardioSim tab of the 3D view's
sidebar (ui.py).

Modules: config (paths, heart.build.json), frame (coordinate frames), layout (collections),
naming (roles, export names, splitting a part),
coronaries (the coro_<CODE>_<n> branches), conduction (the cond_* meshes and cond_node_* locators; purkinje grows
the fibre network, plain numpy), leads (the axes of the lead scheme), beat (the `beat` clip; contraction is
the motion it plays, plain numpy), validate, acceptance (the checklist of asset-spec §14), export, trim (shortens coronary branches in the exported .glb; plain numpy, also
run by tools/trim-coronaries.py), manifest (heart.manifest.json), review (renders), pipeline (stage
order), cli, ui.
"""

bl_info = {
    "name": "CardioSim heart build",
    "author": "CardioSimulator",
    "version": (0, 1, 0),
    "blender": (5, 3, 0),
    "location": "3D View > Sidebar > CardioSim",
    "description": "Builds, checks and exports shared/3d/heart.glb from heart.blend",
    "category": "Import-Export",
}


def register():
    from . import ui
    ui.register()


def unregister():
    from . import ui
    ui.unregister()
