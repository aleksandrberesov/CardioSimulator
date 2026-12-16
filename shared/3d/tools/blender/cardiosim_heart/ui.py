"""The CardioSim panel in the 3D view's sidebar (press N, tab CardioSim), plan §3.3.

Buttons: rebuild the export collection, check it, export heart.glb, render the review views, colour
the coronary branches by code in the viewport, clear it. Every button that builds something rebuilds
first, so it always works on what base, guides and heart.build.json say now.

While the add-on is on, saving heart.blend empties the export collection first (pipeline.save does
the same on the command line): the build makes it again, and the file stays small and unchanged until
base or guides change. Rebuild after saving to see it again.
"""

import bpy
from bpy.app.handlers import persistent
from bpy.props import EnumProperty

from . import config, export, layout, pipeline, review, validate
from .cli import write_manifest
from .config import BuildError


def _report_lines(op, text: str) -> None:
    """Reports each line, as an error or a warning when it starts with `error:` / `warning:`."""
    for line in text.splitlines():
        head, _, rest = line.partition(": ")
        kind = {'error': 'ERROR', 'warning': 'WARNING'}.get(head)
        op.report({kind or 'INFO'}, rest if kind else line)


class _Step(bpy.types.Operator):
    bl_options = {'REGISTER', 'UNDO'}

    def run(self, context, build):
        raise NotImplementedError

    def execute(self, context):
        try:
            stage = context.window_manager.cardiosim_stage if self.uses_stage else None
            build = pipeline.run(context.scene, stop_after=stage)
            for note in build.notes:
                print(note)
            self.run(context, build)
        except BuildError as e:
            print(f"CardioSim: {e}")
            _report_lines(self, f"error: {e}")
            return {'CANCELLED'}
        return {'FINISHED'}

    uses_stage = False


class CARDIOSIM_OT_rebuild(_Step):
    bl_idname = "cardiosim.rebuild"
    bl_label = "Rebuild"
    bl_description = "Delete the export collection and build it again from base, guides and heart.build.json"
    uses_stage = True

    def run(self, context, build):
        n = len(build.cols.export.all_objects)
        self.report({'INFO'}, f"export collection rebuilt: {n} objects")


class CARDIOSIM_OT_check(_Step):
    bl_idname = "cardiosim.check"
    bl_label = "Check"
    bl_description = "Rebuild, then check the export collection against the asset spec (nothing is written)"

    def run(self, context, build):
        report = validate.check(build.cfg, build.cols, context.scene, whole_set=True)
        print(report.summary())
        _report_lines(self, report.summary())
        if report.errors:
            raise BuildError(f"{len(report.errors)} check(s) failed")


class CARDIOSIM_OT_export(_Step):
    bl_idname = "cardiosim.export"
    bl_label = "Export heart.glb"
    bl_description = "Rebuild, check, and write shared/3d/heart.glb if the checks pass"

    def run(self, context, build):
        report = validate.check(build.cfg, build.cols, context.scene)
        print(report.summary())
        if report.errors:
            _report_lines(self, report.summary())
            raise BuildError(f"{len(report.errors)} check(s) failed, nothing written")
        out = config.default_glb()
        export.export_glb(build.cols, out, build.cfg)
        write_manifest(build.cfg, out)
        self.report({'INFO'}, f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB) and its manifest; "
                              "now run the tests in shared/3d/runtime/")


class CARDIOSIM_OT_review(_Step):
    bl_idname = "cardiosim.review"
    bl_label = "Review renders"
    bl_description = "Rebuild, then render the standard views to shared/3d/build/review/"

    def run(self, context, build):
        out_dir = config.build_dir() / "review"
        paths = review.render_views(build.cols, out_dir)
        self.report({'INFO'}, f"rendered {len(paths)} views to {out_dir}")


class CARDIOSIM_OT_colours(bpy.types.Operator):
    bl_idname = "cardiosim.colours"
    bl_label = "Colour branches"
    bl_description = "Solid view in object colours: each coronary code its own colour, the rest grey (after Rebuild)"

    def execute(self, context):
        for window in context.window_manager.windows:
            for area in window.screen.areas:
                if area.type == 'VIEW_3D':
                    shading = area.spaces.active.shading
                    shading.type = 'SOLID'
                    shading.color_type = 'OBJECT'
        return {'FINISHED'}


class CARDIOSIM_OT_clear(bpy.types.Operator):
    bl_idname = "cardiosim.clear"
    bl_label = "Clear"
    bl_description = "Empty the export collection and show base again"
    bl_options = {'REGISTER', 'UNDO'}

    def execute(self, context):
        try:
            cols, _ = layout.ensure_layout(context.scene)
            layout.clear_export(cols)
            layout.show(context.scene, cols, built=False)
        except BuildError as e:
            self.report({'ERROR'}, str(e))
            return {'CANCELLED'}
        return {'FINISHED'}


class CARDIOSIM_PT_panel(bpy.types.Panel):
    bl_label = "CardioSim heart"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "CardioSim"

    def draw(self, context):
        col = self.layout.column(align=True)
        row = col.row(align=True)
        row.operator(CARDIOSIM_OT_rebuild.bl_idname, icon='FILE_REFRESH')
        row.prop(context.window_manager, "cardiosim_stage", text="")
        col.operator(CARDIOSIM_OT_check.bl_idname, icon='CHECKMARK')
        col.operator(CARDIOSIM_OT_export.bl_idname, icon='EXPORT')
        col.operator(CARDIOSIM_OT_review.bl_idname, icon='RENDER_STILL')
        col.operator(CARDIOSIM_OT_colours.bl_idname, icon='COLOR')
        col.operator(CARDIOSIM_OT_clear.bl_idname, icon='TRASH')
        export = bpy.data.collections.get(layout.EXPORT)
        n = len(export.all_objects) if export else 0
        box = self.layout.box()
        box.label(text=f"export: {n} objects" if n else "export: empty (press Rebuild)")
        box.label(text="Move objects in guides, then Rebuild.")
        box.label(text="Saving empties export; Rebuild after.")


@persistent
def _empty_export_before_save(_):
    export = bpy.data.collections.get(layout.EXPORT)
    if not export or not len(export.all_objects):
        return
    try:
        cols, _ = layout.ensure_layout(bpy.context.scene)
        layout.clear_export(cols)
        layout.show(bpy.context.scene, cols, built=False)
        print("CardioSim: emptied the export collection before saving (Rebuild to see it again)")
    except BuildError as e:
        print(f"CardioSim: could not empty the export collection before saving: {e}")


CLASSES = (CARDIOSIM_OT_rebuild, CARDIOSIM_OT_check, CARDIOSIM_OT_export, CARDIOSIM_OT_review,
           CARDIOSIM_OT_colours, CARDIOSIM_OT_clear, CARDIOSIM_PT_panel)


def register():
    bpy.types.WindowManager.cardiosim_stage = EnumProperty(
        name="Up to stage", description="Rebuild only up to this stage",
        items=[(s, s, f"Build through the {s} stage") for s in pipeline.STAGES],
        default=pipeline.STAGES[-1])
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    if _empty_export_before_save not in bpy.app.handlers.save_pre:
        bpy.app.handlers.save_pre.append(_empty_export_before_save)


def unregister():
    if _empty_export_before_save in bpy.app.handlers.save_pre:
        bpy.app.handlers.save_pre.remove(_empty_export_before_save)
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    del bpy.types.WindowManager.cardiosim_stage
