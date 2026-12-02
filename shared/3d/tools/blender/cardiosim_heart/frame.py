"""The heart's coordinate frames and the geometry helpers that work in them.

glTF, the viewers and every sidecar (heart.conduction.json, heart.anatomy.json): right-handed, +Y up
(the base of the heart), +Z anterior, +X the subject's left, metres (asset-spec §4).

Blender: right-handed, +Z up. The glTF exporter's +Y-up conversion maps Blender (x, y, z) to glTF
(x, z, -y), so the front of the heart faces Blender's Front view (-Y) and its base points up (+Z).
"""

import numpy as np


def gltf_to_blender(v):
    x, y, z = v
    return (x, -z, y)


def blender_to_gltf(v):
    x, y, z = v
    return (x, z, -y)


def world_triangles(objects, depsgraph) -> np.ndarray:
    """World-space triangles (n, 3, 3) of mesh objects, after modifiers (as the exporter sees them)."""
    out = []
    for ob in objects:
        ev = ob.evaluated_get(depsgraph)
        me = ev.to_mesh()
        try:
            me.calc_loop_triangles()
            co = np.empty(len(me.vertices) * 3, dtype=np.float64)
            me.vertices.foreach_get("co", co)
            tri = np.empty(len(me.loop_triangles) * 3, dtype=np.int64)
            me.loop_triangles.foreach_get("vertices", tri)
        finally:
            ev.to_mesh_clear()
        m = np.array(ob.matrix_world, dtype=np.float64)
        world = co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
        out.append(world[tri.reshape(-1, 3)])
    return np.concatenate(out) if out else np.zeros((0, 3, 3))


def area_weighted_centroid(tris: np.ndarray):
    """(centroid, area) of a triangle soup, or None when it has no area. Same as the runtime's
    areaWeightedCentroid()."""
    area = 0.5 * np.linalg.norm(np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]), axis=1)
    total = area.sum()
    if not total > 0:
        return None
    return (area[:, None] * tris.mean(axis=1)).sum(axis=0) / total, total


def cutaway_view_direction(whole: np.ndarray, cutaway: np.ndarray, min_offset: float = 0.0):
    """Unit direction from the heart towards a camera that looks into the opening of the cutaway skin,
    or None. Port of computeCutawayViewDirection() in runtime/cardiosim3d.js (and of
    Heart3DDialog.ComputeCutawayViewDirection): the cutaway skin is the whole skin with one wall
    removed, so the offset from its area-weighted centroid to the whole skin's points at the opening."""
    a, b = area_weighted_centroid(whole), area_weighted_centroid(cutaway)
    if a is None or b is None:
        return None
    d = a[0] - b[0]
    length = float(np.linalg.norm(d))
    if not length > 0 or length < min_offset:
        return None
    return d / length
