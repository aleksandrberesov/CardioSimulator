"""Review renders (plan §3.2): standard views of the export collection for the customer to check
anatomy without opening Blender, written to build/review/<view>.png.

front, back and left show the whole heart; cutaway shows the cutaway skin from the direction the
viewers use to look into its opening (frame.cutaway_view_direction). When the model has coro_* meshes,
coronaries_<view>.png colour the branches by code and label them, on the opaque heart and (tree_*) with
the heart almost transparent. Rendering happens in a temporary scene with its own camera, lights and
world, so the file's own scene is left as it was.
"""

import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from mathutils.bvhtree import BVHTree

from .coronaries import CODES, COLOURS, SKIN_COLOUR, code_of, linear_rgb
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


# (file name, glTF direction towards the camera, glTF up, heart transparent)
BRANCH_VIEWS = (
    ("coronaries_front", (0, 0, 1), (0, 1, 0), False),
    ("coronaries_left", (1, 0.15, 0.1), (0, 1, 0), False),
    ("coronaries_back", (0, 0, -1), (0, 1, 0), False),
    ("coronaries_right", (-1, 0, 0.1), (0, 1, 0), False),
    ("coronaries_below", (0, -1, 0), (0, 0, 1), False),
    ("coronaries_tree_front", (0, 0, 1), (0, 1, 0), True),
    ("coronaries_tree_above", (0, 1, 0), (0, 0, -1), True),
)


def _flat_material(name: str, rgb: tuple, alpha: float = 1.0, shade: float = 0.30):
    """An unlit colour, darker towards the silhouette so that a tube still reads as a tube."""
    mat = tag(bpy.data.materials.new(f"{SCENE_NAME}_{name}"))
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    if shade < 1:
        facing = nt.nodes.new("ShaderNodeLayerWeight")
        facing.inputs["Blend"].default_value = 0.35
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = (*rgb, 1)
        ramp.color_ramp.elements[1].color = (*(c * shade for c in rgb), 1)
        nt.links.new(facing.outputs["Facing"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], emit.inputs["Color"])
    else:
        emit.inputs["Color"].default_value = (*rgb, 1)
    if alpha >= 1:
        nt.links.new(emit.outputs[0], out.inputs["Surface"])
    else:
        through = nt.nodes.new("ShaderNodeBsdfTransparent")
        mix = nt.nodes.new("ShaderNodeMixShader")
        mix.inputs["Fac"].default_value = alpha
        nt.links.new(through.outputs[0], mix.inputs[1])
        nt.links.new(emit.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs["Surface"])
        mat.surface_render_method = 'BLENDED'
        mat.use_transparency_overlap = False
    return mat


def _flat_copy(scene, ob, material):
    """A render-only copy of a mesh object wearing one material."""
    copy = tag(ob.copy())
    copy.data = tag(ob.data.copy())
    copy.data.materials.clear()
    copy.data.materials.append(material)
    scene.collection.objects.link(copy)
    return copy


def _label_anchors(branches: dict, blockers, right, up, back, through: bool) -> dict:
    """{code: a point of the branch to label}, near the middle of what the camera can see of it.
    Codes that are (almost) hidden in this view get no label."""
    out = {}
    for code, pts in branches.items():
        if through:
            seen = pts
        else:
            seen = pts[[blockers.ray_cast(Vector(p + back * 0.0015), Vector(back))[0] is None for p in pts]]
            if len(seen) < max(12, 0.12 * len(pts)):
                continue
        flat = np.stack([seen @ right, seen @ up], axis=1)
        out[code] = seen[int(np.linalg.norm(flat - np.median(flat, axis=0), axis=1).argmin())]
    return out


def _spread(anchors: np.ndarray, centre: np.ndarray, size: float) -> np.ndarray:
    """2D label positions: pushed outwards from the middle of the heart, then apart from each other."""
    out = anchors - centre
    out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)
    pos = anchors + out * 1.6 * size
    for _ in range(200):
        moved = False
        for i in range(len(pos)):
            for others, gap in ((pos, 2.3 * size), (anchors, 1.4 * size)):
                for j in range(len(others)):
                    d = pos[i] - others[j]
                    dist = float(np.linalg.norm(d / (1.35, 1.0)))
                    if (others is pos and i == j) or dist >= gap:
                        continue
                    pos[i] += (d / max(np.linalg.norm(d), 1e-9) if dist > 1e-9 else out[i]) * (gap - dist) * 0.3
                    moved = True
        if not moved:
            break
    return pos


def _add_label(scene, made: list, code: str, anchor, pos2d, front: float, right, up, back, size: float, materials):
    """A leader line from the branch to a plate with its code, all in a plane in front of the heart."""
    def at(x, y, lift=0.0):
        return right * x + up * y + back * (front + lift)

    def mesh(points, material):
        me = tag(bpy.data.meshes.new(f"{SCENE_NAME}_label"))
        me.from_pydata([tuple(p) for p in points], [], [list(range(len(points)))])
        me.materials.append(material)
        ob = tag(bpy.data.objects.new(me.name, me))
        scene.collection.objects.link(ob)
        made.append(ob)

    a, b = np.array([anchor @ right, anchor @ up]), np.asarray(pos2d)
    line = b - a
    normal = np.array([-line[1], line[0]]) / max(np.linalg.norm(line), 1e-9) * size * 0.06
    mesh([at(*(a + normal)), at(*(a - normal)), at(*(b - normal)), at(*(b + normal))], materials["ink"])
    ring = np.linspace(0, 2 * np.pi, 17)[:-1]
    mesh([at(a[0] + 0.2 * size * np.cos(t), a[1] + 0.2 * size * np.sin(t), 1e-4) for t in ring], materials["ink"])
    half_w, half_h, r = size * (0.36 * len(code) + 0.35), size * 0.78, size * 0.4

    def plate(grow, lift, material):
        corners = []
        for cx, cy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
            for t in np.radians(np.arange(start, start + 91, 18)):
                corners.append(at(b[0] + cx * (half_w - r) + (r + grow) * np.cos(t),
                                  b[1] + cy * (half_h - r) + (r + grow) * np.sin(t), lift))
        mesh(corners, material)

    plate(size * 0.14, 2e-4, materials[code])
    plate(0.0, 3e-4, materials["paper"])
    font = tag(bpy.data.curves.new(f"{SCENE_NAME}_text", 'FONT'))
    font.body, font.size = code, size
    font.align_x, font.align_y = 'CENTER', 'CENTER'
    font.offset = size * 0.015
    font.materials.append(materials["ink"])
    text = tag(bpy.data.objects.new(font.name, font))
    text.location = Vector(at(b[0], b[1], 4e-4))
    text.rotation_euler = Matrix((right, up, back)).transposed().to_euler()
    scene.collection.objects.link(text)
    made.append(text)


def render_coronaries(cols: Collections, out_dir: Path, resolution: int = 1600) -> list[Path]:
    """The branch review renders (nothing when the model has no coro_* meshes)."""
    meshes = sorted((ob for ob in cols.export.all_objects if ob.type == 'MESH'), key=lambda o: o.name)
    branches = [ob for ob in meshes if code_of(ob.name)]
    skin = [ob for ob in meshes if classify(ob.data.name) == "outer"]
    if not branches or not skin:
        return []
    depsgraph = bpy.context.evaluated_depsgraph_get()
    codes = [c for c in CODES if any(code_of(ob.name) == c for ob in branches)]
    points = {c: world_triangles([ob for ob in branches if code_of(ob.name) == c], depsgraph).reshape(-1, 3)
              for c in codes}
    skin_tris = world_triangles(skin, depsgraph)
    blockers = BVHTree.FromPolygons([tuple(p) for p in skin_tris.reshape(-1, 3)],
                                    [(i, i + 1, i + 2) for i in range(0, len(skin_tris) * 3, 3)])
    whole = np.concatenate([skin_tris, world_triangles(branches, depsgraph)])
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []

    scene = bpy.data.scenes.new(SCENE_NAME)
    try:
        cam = _setup_scene(scene, resolution)
        bg = next(n for n in scene.world.node_tree.nodes if n.type == 'BACKGROUND')
        bg.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        bg.inputs["Strength"].default_value = 1.0
        materials = {c: _flat_material(c, linear_rgb(COLOURS[c])) for c in codes}
        materials["ink"] = _flat_material("ink", (0.01, 0.01, 0.012), shade=1)
        materials["paper"] = _flat_material("paper", (1.0, 1.0, 1.0), shade=1)
        solid = _flat_material("skin", linear_rgb(SKIN_COLOUR), shade=0.45)
        ghost = _flat_material("ghost", linear_rgb("#9AA7BC"), alpha=0.16, shade=1)
        for ob in branches:
            _flat_copy(scene, ob, materials[code_of(ob.name)])
        skins = [_flat_copy(scene, ob, solid) for ob in skin]

        for name, direction, up_hint, through in BRANCH_VIEWS:
            back = np.array(gltf_to_blender(direction), dtype=np.float64)
            back /= np.linalg.norm(back)
            right = np.cross(gltf_to_blender(up_hint), back)
            right /= np.linalg.norm(right)
            up = np.cross(back, right)
            pts = whole.reshape(-1, 3)
            r, u, d = pts @ right, pts @ up, pts @ back
            centre = np.array([(r.min() + r.max()) / 2, (u.min() + u.max()) / 2])
            span = 1.20 * max(np.ptp(r), np.ptp(u))
            front = d.max() + 0.01
            cam.rotation_euler = Matrix((right, up, back)).transposed().to_euler()
            cam.location = Vector(right * centre[0] + up * centre[1] + back * (d.max() + 0.5))
            cam.data.ortho_scale = span
            cam.data.clip_start, cam.data.clip_end = 0.01, np.ptp(d) + 1.0
            for ob in skins:
                ob.data.materials[0] = ghost if through else solid

            anchors = _label_anchors(points, blockers, right, up, back, through)
            size = span * 0.022
            made = []
            if anchors:
                flat = np.array([[p @ right, p @ up] for p in anchors.values()])
                for (code, anchor), pos in zip(anchors.items(), _spread(flat, centre, size)):
                    _add_label(scene, made, code, anchor, pos, front, right, up, back, size, materials)
            path = out_dir / f"{name}.png"
            scene.render.filepath = str(path)
            bpy.ops.render.render(write_still=True, scene=scene.name)
            written.append(path)
            for ob in made:
                bpy.data.objects.remove(ob, do_unlink=True)
    finally:
        for ob in list(scene.collection.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(scene)
        purge_generated()
    return written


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
        whole = world_triangles([ob for ob in meshes if role[ob.name] in ("outer", "coronary")], depsgraph)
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
    return written + render_coronaries(cols, out_dir)
