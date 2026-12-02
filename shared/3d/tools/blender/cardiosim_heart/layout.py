"""heart.blend's three collections (plan §3.1).

    base    the artist's meshes; nothing edits them. Their objects and mesh data are named
            base_<original name>, which leaves the original names free for the export.
    guides  helper objects (points, planes) a developer moves by hand to steer the generators.
            Never exported.
    export  everything heart.glb contains. Only the build writes it: each build deletes it and
            makes it again from base + guides + source/heart.build.json, and heart.blend is saved
            with it empty, so the file only changes when base or guides do.

Everything the build creates is tagged GENERATED, so clearing the export collection also removes the
meshes, materials, actions and helper scenes it made, and never anything else.
"""

from dataclasses import dataclass

import bpy

from .config import BuildError

BASE, GUIDES, EXPORT = "base", "guides", "export"
BASE_PREFIX = "base_"
GENERATED = "cardiosim_generated"


@dataclass
class Collections:
    base: bpy.types.Collection
    guides: bpy.types.Collection
    export: bpy.types.Collection


def tag(id_block):
    """Marks a data block as made by the build (see purge_generated)."""
    id_block[GENERATED] = True
    return id_block


def is_generated(id_block) -> bool:
    return bool(id_block.get(GENERATED))


def ensure_layout(scene) -> tuple[Collections, list[str]]:
    """The three collections, created when missing. In a file that has none yet (the artist's flat
    layout), the meshes at the top level of the scene move into `base` and get the base_ prefix."""
    notes = []
    first_time = bpy.data.collections.get(BASE) is None
    cols = []
    for name in (BASE, GUIDES, EXPORT):
        col = bpy.data.collections.get(name)
        if col is None:
            col = bpy.data.collections.new(name)
            notes.append(f"created collection {name!r}")
        if scene.collection.children.get(name) is None:
            scene.collection.children.link(col)
        cols.append(col)
    c = Collections(*cols)
    c.guides.hide_render = True

    if first_time:
        for ob in sorted(scene.collection.objects, key=lambda o: o.name):
            if ob.type != 'MESH':
                continue
            old, new = ob.name, BASE_PREFIX + ob.name
            if bpy.data.objects.get(new) is not None or bpy.data.meshes.get(new) is not None:
                raise BuildError(f"cannot move {old!r} into base: the name {new!r} is already taken")
            scene.collection.objects.unlink(ob)
            c.base.objects.link(ob)
            if ob.data.name == old:
                ob.data.name = new
            ob.name = new
            notes.append(f"moved {old!r} into base as {new!r}")
    return c, notes


def show(scene, cols: Collections, built: bool) -> None:
    """In the viewport, shows the export collection instead of base once it is built (they overlap)."""
    for layer in scene.view_layers:
        children = layer.layer_collection.children
        if BASE in children:
            children[BASE].hide_viewport = built
        if EXPORT in children:
            children[EXPORT].hide_viewport = not built


def clear_export(cols: Collections) -> None:
    """Deletes the export collection's contents and the generated data they leave unused."""
    strays = sorted(ob.name for ob in cols.export.all_objects if not is_generated(ob))
    if strays:
        raise BuildError(f"the build did not make {', '.join(strays)} in the export collection, and it "
                         "deletes everything there: move them to base or guides first")
    for ob in list(cols.export.all_objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for child in list(cols.export.children_recursive):
        bpy.data.collections.remove(child)
    purge_generated()


def purge_generated() -> None:
    """Removes generated data blocks that nothing uses any more."""
    stores = (bpy.data.objects, bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.actions,
              bpy.data.cameras, bpy.data.lights, bpy.data.worlds)
    removed = True
    while removed:  # freeing a mesh can leave its generated material unused, and so on
        removed = False
        for store in stores:
            for block in list(store):
                if is_generated(block) and block.users == 0:
                    store.remove(block)
                    removed = True


def free_name(store, name: str, what: str) -> None:
    """Makes `name` available in a bpy.data store: drops an unused leftover, refuses a used one."""
    block = store.get(name)
    if block is None:
        return
    if block.users == 0:
        store.remove(block)
        return
    raise BuildError(f"the {what} name {name!r} is taken by a {what} outside the export collection: "
                     "rename that one (base objects are named base_*)")
