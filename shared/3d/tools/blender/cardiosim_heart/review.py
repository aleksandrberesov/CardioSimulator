"""Review renders (plan §3.2): standard views of the export collection for the customer to check
anatomy without opening Blender, written to build/review/<view>.png.

front, back and left show the whole heart; cutaway shows the cutaway skin from the direction the
viewers use to look into its opening (frame.cutaway_view_direction). Rendering happens in a temporary
scene with its own camera, lights and world, so the file's own scene is left as it was.
"""

import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Vector

from .frame import cutaway_view_direction, gltf_to_blender, world_triangles
from .layout import Collections, purge_generated, tag
from .naming import classify

SCENE_NAME = "cardiosim_review"
WHOLE = ("outer", "coronary", "conduction")
# (file name, glTF direction from the heart towards the camera or None for the cutaway opening, roles shown)
VIEWS = (
    ("front", (0.0, 0.0, 1.0), WHOLE),
    ("back", (0.0, 0.0, -1.0), WHOLE),
    ("left", (1.0, 0.0, 0.0), WHOLE),
    ("cutaway", None, ("cutaway", "conduction")),
)
# Suns fixed to the camera, so every view is lit the same way: (rotation from the view axis, strength)
LIGHTS = (
    ((-40.0, -35.0, 0.0), 3.2),   # key, from the upper left
    ((15.0, 40.0, 0.0), 1.1),     # fill, from the right
    ((-30.0, 165.0, 0.0), 1.6),   # rim, from behind
)


def _setup_scene(scene, resolution: int):
    r = scene.render
    r.engine = 'BLENDER_EEVEE'
    r.resolution_x = r.resolution_y = resolution
    r.resolution_percentage = 100
    r.film_transparent = False
    r.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    if hasattr(scene, "eevee"):
        scene.eevee.taa_render_samples = 32

    world = tag(bpy.data.worlds.new(SCENE_NAME))
    if world.node_tree is None:
        world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs["Color"].default_value = (0.78, 0.80, 0.82, 1.0)
    bg.inputs["Strength"].default_value = 0.55
    scene.world = world

    cam = tag(bpy.data.objects.new(SCENE_NAME, tag(bpy.data.cameras.new(SCENE_NAME))))
    cam.data.type = 'ORTHO'
    scene.collection.objects.link(cam)
    scene.camera = cam
    for i, (rot, strength) in enumerate(LIGHTS):
        light = tag(bpy.data.lights.new(f"{SCENE_NAME}_{i}", 'SUN'))
        light.energy = strength
        ob = tag(bpy.data.objects.new(light.name, light))
        ob.parent = cam
        ob.rotation_euler = Euler([math.radians(a) for a in rot], 'XYZ')
        scene.collection.objects.link(ob)
    return cam


def _frame(cam, tris: np.ndarray, toward: np.ndarray) -> None:
    """Points the orthographic camera along -toward at the triangles and fits them with a margin."""
    rot = Vector(-toward).to_track_quat('-Z', 'Y')
    basis = np.array(rot.to_matrix(), dtype=np.float64)  # columns: camera right, up, back
    right, up, back = basis[:, 0], basis[:, 1], basis[:, 2]
    pts = tris.reshape(-1, 3)
    r, u, d = pts @ right, pts @ up, pts @ back
    cam.rotation_euler = rot.to_euler()
    cam.location = Vector(right * (r.min() + r.max()) / 2 + up * (u.min() + u.max()) / 2 + back * (d.max() + 0.5))
    cam.data.ortho_scale = 1.08 * max(np.ptp(r), np.ptp(u))
    cam.data.clip_start = 0.01
    cam.data.clip_end = np.ptp(d) + 1.0


def render_views(cols: Collections, out_dir: Path, resolution: int = 1024) -> list[Path]:
    meshes = sorted((ob for ob in cols.export.all_objects if ob.type == 'MESH'), key=lambda o: o.name)
    role = {ob.name: classify(ob.data.name) for ob in meshes}
    depsgraph = bpy.context.evaluated_depsgraph_get()
    hidden = {ob.name: ob.hide_render for ob in meshes}
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []

    scene = bpy.data.scenes.new(SCENE_NAME)
    try:
        scene.collection.children.link(cols.export)
        cam = _setup_scene(scene, resolution)
        whole = world_triangles([ob for ob in meshes if role[ob.name] == "outer"], depsgraph)
        for name, direction, shown in VIEWS:
            visible = [ob for ob in meshes if role[ob.name] in shown]
            if not visible:
                print(f"review: no {'/'.join(shown)} meshes, skipping the {name} view")
                continue
            tris = world_triangles(visible, depsgraph)
            if direction is None:
                extent = float(np.ptp(tris.reshape(-1, 3), axis=0).max())
                toward = cutaway_view_direction(whole, tris, 0.01 * extent)
                if toward is None:
                    print(f"review: the cutaway skin has no opening to look into, skipping the {name} view")
                    continue
            else:
                toward = np.array(gltf_to_blender(direction), dtype=np.float64)
            for ob in meshes:
                ob.hide_render = ob not in visible
            _frame(cam, tris, toward)
            path = out_dir / f"{name}.png"
            scene.render.filepath = str(path)
            bpy.ops.render.render(write_still=True, scene=scene.name)
            written.append(path)
    finally:
        for ob in meshes:
            ob.hide_render = hidden[ob.name]
        bpy.data.scenes.remove(scene)
        purge_generated()
    return written
