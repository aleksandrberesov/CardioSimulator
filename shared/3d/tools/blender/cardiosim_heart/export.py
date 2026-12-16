"""Writes the export collection, and nothing else, to a .glb with the settings the viewers expect.

Every setting that affects the output is spelled out so a newer default cannot change heart.glb
silently. With the same heart.blend, heart.build.json and Blender version the file comes out byte for
byte the same (checked in plan stage 0).
"""

from pathlib import Path

import bpy

from . import trim
from .config import BuildError
from .layout import Collections


def export_glb(cols: Collections, out: Path, cfg: dict | None = None) -> None:
    """Writes `out`; with `cfg` (heart.build.json) the branches listed under coronaries.trims are
    shortened in the file afterwards (trim.py: the customer asked for a shorter first diagonal)."""
    objects = list(cols.export.all_objects)
    # Shape keys only survive the export when modifiers are not applied (glTF exporter limitation).
    has_shape_keys = any(o.type == 'MESH' and o.data.shape_keys for o in objects)
    settings = dict(
        filepath=str(out), export_format='GLB',
        collection=cols.export.name,              # only the export collection
        collection_center_mode='WORLD_ORIGIN',
        export_yup=True,                          # glTF +Y up; the model's front faces +Z (asset-spec §4)
        export_apply=not has_shape_keys,
        export_texcoords=True, export_normals=True, export_tangents=False,
        export_materials='EXPORT', export_image_format='AUTO',
        export_cameras=False, export_lights=False, export_extras=False,
        export_animations=True, export_animation_mode='ACTIONS', export_merge_animation='ACTION',
        export_force_sampling=True, export_frame_range=False, export_anim_slide_to_zero=False,
        export_morph=True, export_morph_normal=True, export_morph_tangent=False, export_skins=True,
        export_try_sparse_sk=False,               # plain morph targets: not every importer reads sparse ones
        export_draco_mesh_compression_enable=False,  # the viewers have no Draco decoder
        export_meshopt_compression_enable=False,
    )
    known = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    for key in [k for k in settings if k not in known]:
        print(f"note: this Blender's glTF exporter has no `{key}` option; skipping it")
        del settings[key]
    out.parent.mkdir(parents=True, exist_ok=True)
    result = bpy.ops.export_scene.gltf(**settings)
    if "FINISHED" not in result:
        raise BuildError(f"glTF export did not finish: {result}")
    if cfg is not None:
        try:
            for note in trim.apply(cfg, out):
                print(note)
        except trim.TrimError as e:
            raise BuildError(f"heart.build.json coronaries.trims: {e}") from e
