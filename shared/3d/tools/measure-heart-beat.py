"""Numbers of the `beat` clip of shared/3d/heart.glb, for the README and for the customer: how hard the ventricles
squeeze (ejection fraction), how much the wall thickens, how far a point travels, how much the outside shrinks.

    uv run --no-project --with numpy python shared/3d/tools/measure-heart-beat.py [heart.glb] [heart.build.json]

Needs numpy only. It reads the glb as it is built, so run it after the build. The shapes are those of the file:
the heart at rest, with the atria contracted (`atrial_systole`: the ventricles are at their fullest) and with the
ventricles contracted (`ventricular_systole`).

  * Left ventricle, by the inner wall of the cutaway. Rays from the axis of `chambers[0]` (the "left ventricle" of
    heart.build.json) hit the inner wall of `heart_cutaway_myocardium` at 36 angles, at 12 places between 10 % and
    95 % of the way from the valves to the apex. The cavity is the closed surface of those points, the valve end
    closed flat and the apex with a fan; where a ray finds no wall (the front was cut away) the nearest angles
    stand in. The points are carried along by the shapes of the file, so the descent of the valve plane counts.
    The ejection fraction is 1 - (volume at the end of systole) / (volume at the fullest).
  * Right ventricle, from the idealised cavities of `chambers`: cones of the given radius, moved inwards by the
    given amount, over the length from the valves to the apex, shortened by `descent_mm`.
  * Wall thickening: the free wall of the left ventricle, as in the test "in systole the free wall of the left
    ventricle thickens by 30-45 %": rays from the axis through the outer skin and the nearest wall of the cutaway.
  * The furthest any vertex of the heart moves in either contraction; the shrinking of the volume of the outer skin.
"""

import json
import struct
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent.parent


def load_glb(path):
    raw = Path(path).read_bytes()
    jlen, _ = struct.unpack("<II", raw[12:20])
    doc = json.loads(raw[20:20 + jlen])
    off = 20 + jlen
    blen, _ = struct.unpack("<II", raw[off:off + 8])
    return doc, raw[off + 8:off + 8 + blen]


def accessor(doc, blob, index, dtype=None):
    a = doc["accessors"][index]
    view = doc["bufferViews"][a["bufferView"]]
    comps = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
    kind = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[a["componentType"]]
    data = np.frombuffer(blob, dtype=kind, count=a["count"] * comps, offset=view.get("byteOffset", 0) + a.get("byteOffset", 0))
    return data.reshape(-1, comps) if comps > 1 else data


def mesh_of(doc, blob, name):
    node = next(n for n in doc["nodes"] if n.get("name") == name and "mesh" in n)
    prim = doc["meshes"][node["mesh"]]["primitives"][0]
    rest = accessor(doc, blob, prim["attributes"]["POSITION"]).astype(np.float64)
    tris = accessor(doc, blob, prim["indices"]).reshape(-1, 3).astype(np.int64)
    shapes = [accessor(doc, blob, t["POSITION"]).astype(np.float64) for t in prim.get("targets", [])]
    return rest, tris, shapes  # shapes: how far each vertex moves, in the order of the keys (atrial, ventricular, ...)


def rays_hit(origins, dirs, tris_xyz, chunk=24):
    """For each ray the nearest hit with t > 0: (t, triangle index, u, v); t = inf and index -1 when it hits nothing."""
    v0, e1, e2 = tris_xyz[:, 0], tris_xyz[:, 1] - tris_xyz[:, 0], tris_xyz[:, 2] - tris_xyz[:, 0]
    t_out, k_out, u_out, v_out = (np.full(len(origins), np.inf), np.full(len(origins), -1), np.zeros(len(origins)), np.zeros(len(origins)))
    for s in range(0, len(origins), chunk):
        o, d = origins[s:s + chunk, None, :], dirs[s:s + chunk, None, :]
        h = np.cross(d, e2[None])
        det = (e1[None] * h).sum(-1)
        ok = np.abs(det) > 1e-18
        inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
        sv = o - v0[None]
        u = (sv * h).sum(-1) * inv
        q = np.cross(sv, e1[None])
        v = (d * q).sum(-1) * inv
        t = (e2[None] * q).sum(-1) * inv
        good = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-7)
        t = np.where(good, t, np.inf)
        k = t.argmin(axis=1)
        rows = np.arange(len(k))
        t_out[s:s + chunk], k_out[s:s + chunk] = t[rows, k], np.where(np.isfinite(t[rows, k]), k, -1)
        u_out[s:s + chunk], v_out[s:s + chunk] = u[rows, k], v[rows, k]
    return t_out, k_out, u_out, v_out


def all_hits(o, d, tri_xyz):
    """Every hit of the ray o + t d with t > 0: (t, triangle, u, v), nearest first."""
    v0, e1, e2 = tri_xyz[:, 0], tri_xyz[:, 1] - tri_xyz[:, 0], tri_xyz[:, 2] - tri_xyz[:, 0]
    h = np.cross(d, e2)
    det = (e1 * h).sum(-1)
    ok = np.abs(det) > 1e-18
    inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
    sv = o - v0
    u = (sv * h).sum(-1) * inv
    q = np.cross(sv, e1)
    v = (d * q).sum(-1) * inv
    t = (e2 * q).sum(-1) * inv
    good = np.flatnonzero(ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-7))
    order = good[np.argsort(t[good])]
    return t[order], order, u[order], v[order]


def closed_volume(points, tris):
    a, b, c = points[tris[:, 0]], points[tris[:, 1]], points[tris[:, 2]]
    return abs((a * np.cross(b, c)).sum() / 6)


def frame_of(axis_from, axis_to):
    u = (axis_to - axis_from) / np.linalg.norm(axis_to - axis_from)
    side = np.cross(u, [0.0, 1.0, 0.0])
    side /= np.linalg.norm(side)
    return u, side, np.cross(u, side)


def main():
    glb = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "heart.glb"
    cfg_path = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "source" / "heart.build.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    doc, blob = load_glb(glb)
    beat = cfg["beat"]["ventricles"]
    chambers = beat["chambers"]
    lv = next(c for c in chambers if c["what"] == "left ventricle")
    rvs = [c for c in chambers if c is not lv]

    cut, cut_tris, (cut_atrial, cut_vent, *_) = mesh_of(doc, blob, "heart_cutaway_myocardium")
    tri_xyz = cut[cut_tris]

    # ---- left ventricle by its inner wall
    a, b = np.array(lv["from"], float), np.array(lv["to"], float)
    u, side, up = frame_of(a, b)
    length = np.linalg.norm(b - a)
    n_angle, heights = 36, np.linspace(0.10, 0.95, 12)
    angles = np.arange(n_angle) * 2 * np.pi / n_angle
    origins, dirs = [], []
    for t in heights:
        for ang in angles:
            origins.append(a + (b - a) * t)
            dirs.append(np.cos(ang) * side + np.sin(ang) * up)
    origins, dirs = np.array(origins), np.array(dirs)
    # The inner wall is the last hit of the cutaway in the first stretch of the ray: what lies nearer the axis is
    # a leaflet, a papillary muscle or a trabecula, and what lies further the outside of the heart.
    nominal = (lv["radius_mm"][0] + (lv["radius_mm"][1] - lv["radius_mm"][0]) * np.repeat(heights, n_angle)) / 1000
    t = np.full(len(origins), np.nan)
    k, hu, hv = np.full(len(origins), -1), np.zeros(len(origins)), np.zeros(len(origins))
    for i in range(len(origins)):
        ts, ks, us, vs = all_hits(origins[i], dirs[i], tri_xyz)
        inside = np.flatnonzero((ts > 0.45 * nominal[i]) & (ts < 1.25 * nominal[i]))
        if len(inside):
            last = inside[-1]
            t[i], k[i], hu[i], hv[i] = ts[last], ks[last], us[last], vs[last]
    valid = np.isfinite(t).reshape(len(heights), n_angle)
    t, k, hu, hv = (x.reshape(len(heights), n_angle) for x in (t, k, hu, hv))
    if not valid.any(axis=1).all():
        raise SystemExit("no wall found for a whole ring of the left ventricle")

    # The cavity as a stack of rings, one per height: the radius of each is the median distance of the wall from the
    # axis (the middle value is not thrown by a leaflet or a papillary muscle in the way), and it moves by the median
    # of the way its points move, across the axis and along it.
    radius = np.array([np.median(t[i][valid[i]]) for i in range(len(heights))])

    def motion(shape):
        across, along = [], []
        for i in range(len(heights)):
            moves = []
            for j in np.flatnonzero(valid[i]):
                w = np.array([1 - hu[i, j] - hv[i, j], hu[i, j], hv[i, j]])
                moves.append((w @ shape[cut_tris[k[i, j]]], dirs[i * n_angle + j]))
            across.append(np.median([m @ d for m, d in moves]))
            along.append(np.median([m @ u for m, _ in moves]))
        return np.array(across), np.array(along)

    def volume(shape):
        dr, dz = motion(shape) if shape is not None else (np.zeros(len(heights)), np.zeros(len(heights)))
        r = radius + dr
        s = heights * length + dz                      # where each ring is, along the axis from the valve end
        total = np.pi * r[0] ** 2 * max(s[0] - dz[0], 0.0)  # the cylinder from the valve plane to the first ring
        for i in range(len(heights) - 1):
            total += np.pi / 3 * (s[i + 1] - s[i]) * (r[i] ** 2 + r[i] * r[i + 1] + r[i + 1] ** 2)
        return total + np.pi / 3 * (length - s[-1]) * r[-1] ** 2  # the cone to the apex, which stays

    v_rest, v_fill, v_sys = volume(None), volume(cut_atrial), volume(cut_vent)
    print(f"left ventricle, by the inner wall of the cutaway ({int(valid.sum())} of {valid.size} rays found the wall; "
          f"radius {radius[0] * 1000:.1f} mm below the valves to {radius[-1] * 1000:.1f} mm near the apex)")
    print(f"  volume at rest {v_rest * 1e6:.1f} ml, fullest {v_fill * 1e6:.1f} ml, end of systole {v_sys * 1e6:.1f} ml")
    print(f"  ejection fraction {100 * (1 - v_sys / v_fill):.1f} %")

    # ---- right ventricle from the idealised cavities
    descent = beat["descent_mm"]
    fill = cfg["beat"]["atria"]["filling"]

    def cavity(c, shape):
        n = 400
        tt = (np.arange(n) + 0.5) / n
        r = c["radius_mm"][0] + (c["radius_mm"][1] - c["radius_mm"][0]) * tt
        inward = c["inward_mm"][0] + (c["inward_mm"][1] - c["inward_mm"][0]) * tt
        length_mm = np.linalg.norm(np.array(c["to"]) - np.array(c["from"])) * 1000
        radius, span = (r + fill * inward, length_mm + fill * descent) if shape == "fill" else (r - inward, length_mm - descent)
        return float((np.pi * radius ** 2).sum() * span / n)

    for label, group in (("right ventricle", rvs), ("left ventricle, as a cone", [lv])):
        vf, vs = sum(cavity(c, "fill") for c in group), sum(cavity(c, "sys") for c in group)
        print(f"{label}, from the idealised cavities: ejection fraction {100 * (1 - vs / vf):.1f} %")

    # ---- wall thickening
    outer, outer_tris, (outer_atrial, outer_vent, *_) = mesh_of(doc, blob, "heart_real_myocardium")
    outer_xyz = outer[outer_tris]
    axis_pts, axis_dirs = [], []
    for tt in (0.2, 0.35, 0.5):
        for deg in range(0, 360, 20):
            ang = np.radians(deg)
            axis_pts.append(a + (b - a) * tt)
            axis_dirs.append(np.cos(ang) * side + np.sin(ang) * up)
    axis_pts, axis_dirs = np.array(axis_pts), np.array(axis_dirs)
    to, ko, uo, vo = rays_hit(axis_pts, axis_dirs, outer_xyz)
    # every hit of the cutaway along the ray, to pick the inner face of the wall: the last one 6-18 mm inside the outer skin
    thick = []
    for i in range(len(axis_pts)):
        if not np.isfinite(to[i]):
            continue
        hit = axis_pts[i] + axis_dirs[i] * to[i]
        def to_line(p, c):
            ab = np.array(c["to"]) - np.array(c["from"])
            tt = min(1.0, max(0.0, (p - np.array(c["from"])) @ ab / (ab @ ab)))
            return np.linalg.norm(p - np.array(c["from"]) - ab * tt)
        right = [to_line(hit, c) for c in rvs]
        if min(right) < 0.022:
            continue
        # all hits of the cutaway along this ray
        o, d = axis_pts[i], axis_dirs[i]
        ts = []
        e1, e2 = tri_xyz[:, 1] - tri_xyz[:, 0], tri_xyz[:, 2] - tri_xyz[:, 0]
        h = np.cross(d, e2)
        det = (e1 * h).sum(-1)
        ok = np.abs(det) > 1e-18
        inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
        s = o - tri_xyz[:, 0]
        uu = (s * h).sum(-1) * inv
        q = np.cross(s, e1)
        vv = (d * q).sum(-1) * inv
        tt_ = (e2 * q).sum(-1) * inv
        good = ok & (uu >= 0) & (vv >= 0) & (uu + vv <= 1) & (tt_ > 0)
        for kk in np.flatnonzero(good):
            ts.append((tt_[kk], kk, uu[kk], vv[kk]))
        ts = [x for x in sorted(ts) if to[i] - 0.018 < x[0] < to[i] - 0.006 and x[0] < 0.022]
        if not ts:
            continue
        tw, kw, uw, vw = ts[-1]
        wv = np.array([1 - uw - vw, uw, vw])
        wall_move = wv @ cut_vent[cut_tris[kw]]
        out_move = np.array([1 - uo[i] - vo[i], uo[i], vo[i]]) @ outer_vent[outer_tris[ko[i]]]
        wall_at, out_at = o + d * tw + wall_move, hit + out_move
        thick.append(np.linalg.norm(out_at - wall_at) / (to[i] - tw) - 1)
    print(f"free wall of the left ventricle thickens by {100 * np.mean(thick):.1f} % on average ({len(thick)} places, "
          f"{100 * min(thick):.0f} to {100 * max(thick):.0f} %); the test keeps the mean between 30 and 45 %")

    # ---- twist: how far the outer skin turns about the axis of the left ventricle, in bands from the valves to the apex
    along_axis = (outer - a) @ u
    across = (outer - a) - along_axis[:, None] * u
    rho = np.linalg.norm(across, axis=1)
    tangent = np.cross(u, across) / np.maximum(rho, 1e-9)[:, None]
    turned = np.degrees((outer_vent * tangent).sum(axis=1) / np.maximum(rho, 1e-9))
    bands = []
    for lo, hi in ((0.0, 0.2), (0.4, 0.6), (0.7, 0.9)):
        pick = (along_axis / length >= lo) & (along_axis / length < hi) & (rho > 0.015)
        bands.append(float(np.median(turned[pick])))
    print(f"the outer skin turns about the axis by {bands[0]:+.1f} deg near the valves, {bands[1]:+.1f} deg half way, "
          f"{bands[2]:+.1f} deg near the apex (seen from the apex, plus is anticlockwise): {bands[2] - bands[0]:.1f} deg between base and apex")

    # ---- the furthest point, the outer volume
    furthest = 0.0
    for node in doc["nodes"]:
        if "mesh" not in node:
            continue
        prim = doc["meshes"][node["mesh"]]["primitives"][0]
        for target in prim.get("targets", [])[:2]:
            move = accessor(doc, blob, target["POSITION"]).astype(np.float64)
            furthest = max(furthest, float(np.linalg.norm(move, axis=1).max()))
    print(f"the furthest any point of the heart moves: {furthest * 1000:.1f} mm")
    shrink = 1 - closed_volume(outer + outer_vent, outer_tris) / closed_volume(outer, outer_tris)
    print(f"the outer volume of the heart shrinks by {100 * shrink:.1f} %")


if __name__ == "__main__":
    main()
