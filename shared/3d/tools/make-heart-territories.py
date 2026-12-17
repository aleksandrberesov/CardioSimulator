"""
Builds the supply-territory atlas of asset-spec-3d-heart.md §6 on the UV atlas of the heart's outer skin.

    heart.territories.png   a flat key colour per zone, black elsewhere

The zones' codes, key colours, names and arteries are read from heart.territories.json (authored; the
customer signs it). Where each zone lies is worked out from the model by the rules below, with the
parameters in source/heart.build.json "territories".

THE RULES are a schematic of the AHA 17-segment model laid on this model:
  * the left ventricle's long axis runs from the middle of the mitral ring to the apex;
  * the ventricles begin at the atrioventricular groove (the ring of points `av_groove`); beyond it,
    on the atria and great vessels, the atlas is black;
  * the interventricular grooves are where the model's own LAD and PDA run: from the anterior one,
    round the side, to the posterior one is the left ventricle's free wall; the rest is the right ventricle;
  * the free wall, from the anterior groove: anterior (LAD), lateral (LCX) and, beyond the obtuse
    marginals, the diaphragmatic surface, whose basal part is the posterior (posterobasal) wall and the
    rest the inferior wall. Where the borders lie follows the model's arteries: the lateral wall
    reaches as far as the obtuse marginals run, the diaphragmatic surface is where the posterolateral
    branch and the posterior descending artery run. The septum is inside the heart, so on the surface
    it shows as a band along the anterior groove (anteroseptal, LAD) and one behind the posterior
    groove (inferior);
  * the apex is the LAD's;
  * what is not ventricle but hangs over one (the left atrial appendage, the root of the pulmonary
    trunk) is listed under `exclude` and stays black.

  * around each side branch (D1, D2, OM1, OM2, AM, PDA, PLB) a smaller zone of its own: what lies nearer
    to that branch than to any other artery along the surface, inside the zones its trunk feeds
    (customer, stage 3: "make the zone for a branch smaller"). Such a zone's key colour is a shade of the
    colour of the zone it mostly lies in (its `parent` in heart.territories.json), so a viewer that
    paints the atlas as it is shows the zones undivided.

  * the atlas holds the outer surface only. What lies deep inside the heart is in `interior` of
    heart.territories.json, as points: the middle of the septal wall, by the 17 segments the LAD's in front
    and at the apical level (ANTEROSEPTAL) and the posterior descending artery's behind (PDA_AREA), and the
    inner walls of the atria and the great vessels, which belong to no zone (NONE). A viewer takes the zone
    of a place in the heart from the nearest point of the outer surface or of these (an infarct stops the
    motion of its zone: asset-spec §7).

Which artery feeds a zone is `vessel` in heart.territories.json, for the usual (right) supply type; the
left type is in its `dominance`. The rules place the zones and the branch zones only.

As a cross-check it also gives every point of the ventricles to the nearest artery along the surface and
reports how far the two agree (`--nearest PATH` writes that second map, to look at where they differ).

Needs Python 3 with numpy + Pillow. Run it after heart.glb, heart.territories.json or the parameters
change:

    py -m pip install numpy pillow
    py shared/3d/tools/make-heart-territories.py

It writes heart.territories.png beside heart.glb, the `interior` of heart.territories.json, and brings
heart.manifest.json up to date.
"""

import argparse
import heapq
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.append(str(Path(__file__).resolve().parent / "blender"))
from cardiosim_heart import manifest  # no Blender needed for these two modules
from cardiosim_heart.contraction import Contraction
from heartmaps import HEART_MESHES, coronary_meshes, mesh_world, read_glb, skin_world, triangle_pixels

MODELS = Path(__file__).resolve().parent.parent
GLB = MODELS / "heart.glb"
CUTAWAY = "heart_cutaway_myocardium"
SIZE = 2048                  # must match the model's base-colour atlas

# The zones the rules place; index 0 is outside every zone. The branch zones come after them.
ZONES = (None, "ANTEROSEPTAL", "ANTERIOR", "LATERAL", "POSTERIOR", "INFERIOR", "RIGHT_VENTRICLE")
ANTEROSEPTAL, ANTERIOR, LATERAL, POSTERIOR, INFERIOR, RIGHT_VENTRICLE = range(1, 7)
# The arteries the nearest-artery map tells apart (the left main and S1 have no tube that reaches the muscle),
# and the trunk behind each: the cross-check and the branch zones go by it
BRANCHES = ("LAD", "D1", "D2", "LCX", "OM1", "OM2", "RCA", "AM", "PDA", "PLB")
TRUNK_OF = {"LAD": "LAD", "D1": "LAD", "D2": "LAD", "LCX": "LCX", "OM1": "LCX", "OM2": "LCX",
            "RCA": "RCA", "AM": "RCA", "PDA": "RCA", "PLB": "RCA"}
TRUNKS = ("LAD", "LCX", "RCA")
TRUNK_COLOURS = ("#FF9F0A", "#34C759", "#0A84FF")


def wrap(angle):
    """An angle brought into [-pi, pi)."""
    return (angle + np.pi) % (2 * np.pi) - np.pi


def distance_to_segment(P, start, end):
    a, ab = np.asarray(start, float), np.subtract(end, start)
    t = np.clip((P - a) @ ab / (ab @ ab), 0, 1)
    return np.linalg.norm(P - a - t[:, None] * ab, axis=1)


class Axis:
    """Coordinates about the left ventricle's long axis: height (0 at the mitral ring, 1 at the apex),
    angle round it, and distance from it."""

    def __init__(self, base, apex):
        self.base = np.asarray(base, float)
        along = np.asarray(apex, float) - self.base
        self.length = np.linalg.norm(along)
        self.u = along / self.length
        front = np.array((0.0, 0.0, 1.0)) - self.u[2] * self.u
        self.e1 = front / np.linalg.norm(front)
        self.e2 = np.cross(self.u, self.e1)

    def coords(self, P):
        rel = P - self.base
        x, y = rel @ self.e1, rel @ self.e2
        return rel @ self.u / self.length, np.arctan2(y, x), np.hypot(x, y)


def groove(axis, gltf, blob, names):
    """(heights, angles) of the course of a groove artery, from the vertices of its meshes: the median
    angle at each height, so the artery's side twigs do not pull it away."""
    h, angle, _ = axis.coords(np.concatenate([mesh_world(gltf, blob, n)[0] for n in names]))
    heights, angles = [], []
    for low in np.arange(-0.3, 1.3, 0.1):
        part = angle[(h >= low) & (h < low + 0.1)]
        if len(part) < 15:
            continue
        mean = np.angle(np.exp(1j * part).mean())
        heights.append(low + 0.05)
        angles.append(mean + np.median(wrap(part - mean)))
    if len(heights) < 2:
        sys.exit(f"{', '.join(names)}: too short to follow as a groove")
    return np.array(heights), np.unwrap(angles)


class Territories:
    def __init__(self, cfg, gltf, blob):
        self.cfg = cfg
        self.axis = Axis(cfg["axis"]["base"], cfg["axis"]["apex"])
        h, angle, _ = self.axis.coords(np.asarray(cfg["av_groove"], float))
        self.ring = (angle, h)
        self.anterior = groove(self.axis, gltf, blob, cfg["anterior_groove"])
        self.posterior = groove(self.axis, gltf, blob, cfg["posterior_groove"])

    def classify(self, P):
        """The zone (index into ZONES) of each point of the heart's surface."""
        cfg = self.cfg
        h, angle, radius = self.axis.coords(P)
        ventricle = h >= np.interp(angle, *self.ring, period=2 * np.pi)
        anterior = np.interp(h, *self.anterior)
        posterior = np.interp(h, *self.posterior)

        # Left ventricle's free wall: `turn` from the anterior groove, as far as the posterior one
        turn = (anterior - angle) % (2 * np.pi)
        span = (anterior - posterior) % (2 * np.pi)
        free_wall = turn <= span
        fraction = turn / span
        # the proportions change over a short stretch around the apical level, so the borders do not step
        level = (cfg["apical_from"] - 0.12, cfg["apical_from"] + 0.12)
        first, second = (np.interp(h, level, (cfg["free_wall_split"][k], cfg["apical_split"][k])) for k in (0, 1))
        zone = np.where(fraction < first, ANTERIOR, np.where(fraction < second, LATERAL, INFERIOR))
        zone[(zone == INFERIOR) & (h < cfg["posterior_to"])] = POSTERIOR          # the basal part of it

        band = cfg["septal_band_mm"] / 1000
        behind = wrap(posterior - angle) * radius      # > 0 on the right ventricle's side of the groove
        zone[~free_wall] = RIGHT_VENTRICLE
        zone[~free_wall & (behind >= 0) & (behind <= band)] = INFERIOR
        zone[np.abs(wrap(anterior - angle)) * radius <= band] = ANTEROSEPTAL
        zone[h >= cfg["apex_from"]] = ANTERIOR
        for part in cfg.get("exclude", ()):            # parts above the ventricles that hang over them
            ventricle &= distance_to_segment(P, part["from"], part["to"]) > part["radius_mm"] / 1000
        return np.where(ventricle, zone, 0).astype(np.uint8)


OUTFLOW_MM = 22.0            # beyond the wall of the left ventricle, measured from its axis


def ray_hits(V, T, origin, direction):
    """[(distance, goes in)] where a ray crosses the mesh, nearest first; `goes in`: from outside the wall."""
    a, e1, e2 = V[T[:, 0]], V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]
    p = np.cross(direction, e2)
    det = (e1 * p).sum(axis=1)
    det = np.where(np.abs(det) < 1e-16, np.inf, det)
    s = origin - a
    q = np.cross(s, e1)
    u, v, t = (s * p).sum(axis=1) / det, (q @ direction) / det, (e2 * q).sum(axis=1) / det
    hit = np.flatnonzero((u >= 0) & (v >= 0) & (u + v <= 1) & (t > 0))
    return [(t[k], det[k] > 0) for k in hit[np.argsort(t[hit])]]


SEPTUM_MM = (4.0, 14.0)      # a wall this thick, seen from the axis, is the septum and not a papillary muscle
SEPTUM_REACH_MM = (21.0, 10.0)  # and it begins no further from the axis than this, at the mitral ring and at the apex


def septum(territories, valves, gltf, blob):
    """{zone code: points} in the middle of the septal wall, from the anterior groove round the right side to
    the posterior one. The wall is found with rays from the long axis through the cutaway skin; the artist cut
    the front part of the septum away there, so that takes the depth of the part beside it."""
    cfg, axis = territories.cfg, territories.axis
    V, T, _ = mesh_world(gltf, blob, CUTAWAY)
    spacing = cfg["septum"]["spacing_mm"] / 1000
    out = {"ANTEROSEPTAL": [], "PDA_AREA": []}
    above = np.inf           # the left ventricle narrows towards the apex, so the septum comes nearer to the axis
    for h in np.arange(0, cfg["apex_from"], spacing / axis.length):
        anterior = np.interp(h, *territories.anterior)
        sector = 2 * np.pi - (anterior - np.interp(h, *territories.posterior)) % (2 * np.pi)
        origin = axis.base + h * axis.length * axis.u
        fractions = np.linspace(0, 1, 25)
        towards = [np.cos(a) * axis.e1 + np.sin(a) * axis.e2 for a in anterior + fractions * sector]
        depth = np.full(len(fractions), np.nan)
        reach = np.interp(h, (0, 1), SEPTUM_REACH_MM)
        for k, d in enumerate(towards):
            hits = ray_hits(V, T, origin, d)
            for (near, enters), (far, again) in zip(hits, hits[1:]):
                thick = (far - near) * 1000
                if enters and not again and SEPTUM_MM[0] <= thick <= SEPTUM_MM[1] and near * 1000 <= reach:
                    depth[k] = (near + far) / 2
                    break
        known = np.flatnonzero(~np.isnan(depth))
        if not len(known):
            continue
        depth = np.interp(fractions, fractions[known], depth[known])
        depth = np.array([np.median(depth[max(0, k - 3):k + 4]) for k in range(len(depth))])
        depth = above = np.minimum(depth, above)
        count = max(int(round(depth.mean() * sector / spacing)), 2)
        for f in (np.arange(count) + 0.5) / count:
            a = anterior + f * sector
            point = origin + np.interp(f, fractions, depth) * (np.cos(a) * axis.e1 + np.sin(a) * axis.e2)
            if valves.below_valves(point[None])[0] < spacing / 2:
                continue     # the fibrous part at the valves
            front = f < cfg["septum"]["split"] or h >= cfg["apical_from"]
            out["ANTEROSEPTAL" if front else "PDA_AREA"].append([round(float(c), 4) + 0.0 for c in point])
    if not all(out.values()):
        sys.exit("the septum was not found in the cutaway skin: check \"septum\" in heart.build.json \"territories\"")
    return out


def atrial_side(territories, valves, gltf, blob, wall):
    """Points of the cutaway skin above the valves, on the atria and great vessels, as many as it
    takes for none of it to be nearest to a place of the ventricles: those are the outer skin and `wall`."""
    skin, _, _ = mesh_world(gltf, blob, HEART_MESHES[0])
    zone = territories.classify(skin) > 0
    V, _, _ = mesh_world(gltf, blob, CUTAWAY)
    # the outflow tract of the right ventricle rises above the groove in front, where the plane passes below it
    h, angle, radius = territories.axis.coords(V)
    outflow = (h < np.interp(angle, *territories.ring, period=2 * np.pi)) & (radius * 1000 > OUTFLOW_MM)
    V = np.unique(np.round(V[(valves.below_valves(V) < 0) | outflow], 4), axis=0)

    def gap(points):
        return np.concatenate([np.linalg.norm(V[k:k + 256, None] - points[None], axis=2).min(axis=1) for k in range(0, len(V), 256)])

    other = gap(np.vstack([skin[zone], wall]))
    own = gap(skin[~zone])
    chosen = []
    while (wrong := own - other).max() >= 0:   # the one furthest on the wrong side, again and again
        chosen.append(V[int(wrong.argmax())])
        own = np.minimum(own, np.linalg.norm(V - chosen[-1], axis=1))
    return [[float(c) + 0.0 for c in p] for p in chosen]


def write_interior(path, points):
    """Puts `points` into heart.territories.json as its last entry, leaving the rest of the file as it is."""
    text = path.read_text(encoding="utf-8")
    rows = []
    for code, places in points.items():
        lines = [", ".join(json.dumps(p) for p in places[i:i + 4]) for i in range(0, len(places), 4)]
        rows.append(f'    "{code}": [\n      ' + ",\n      ".join(lines) + "\n    ]")
    body = re.sub(r',\s*"interior": \{.*$', "", text, flags=re.S)   # it is the last entry: up to the end of the file
    if body == text:
        body = re.sub(r"\s*\}\s*$", "", text)
    new = body + ',\n  "interior": {\n' + ",\n".join(rows) + "\n  }\n}\n"
    if json.loads(new) != {**json.loads(text), "interior": points}:
        sys.exit(f"{path.name}: \"interior\" must be its last entry")
    if new != text:
        path.write_text(new, encoding="utf-8", newline="\n")


def atlas_positions(V, T, uv):
    """The point of the surface behind every atlas pixel: (positions, covered)."""
    positions = np.zeros((SIZE, SIZE, 3))
    covered = np.zeros((SIZE, SIZE), bool)
    U = uv * SIZE - 0.5          # glTF v = 0 is the top row; a pixel's centre is its sample point
    for tri in T:
        hit = triangle_pixels(U[tri], SIZE, SIZE, eps=-1e-6)
        if hit is None:
            continue
        x0, y0, l0, l1, l2, inside = hit
        ys, xs = np.nonzero(inside)
        positions[ys + y0, xs + x0] = np.stack([l0[inside], l1[inside], l2[inside]], axis=1) @ V[tri]
        covered[ys + y0, xs + x0] = True
    return positions, covered


def bleed(labels, covered, steps):
    """Spreads the zones a few pixels past the UV islands, never over another part of the surface, so
    texture filtering finds no black seam inside a zone."""
    out = labels.copy()
    for _ in range(steps):
        grown = out.copy()
        for axis, shift in ((0, 1), (0, -1), (1, 1), (1, -1)):
            moved = np.roll(out, shift, axis=axis)
            edge = [slice(None), slice(None)]
            edge[axis] = 0 if shift > 0 else -1
            moved[tuple(edge)] = 0               # np.roll wraps round; the atlas does not
            take = ~covered & (grown == 0) & (moved != 0)
            grown[take] = moved[take]
        out = grown
    return out


def nearest_branch(gltf, blob):
    """(V, T, index into BRANCHES per vertex) of the myocardium, each vertex given to the artery whose
    tube is nearest to it along the surface."""
    V, T, _ = mesh_world(gltf, blob, HEART_MESHES[0])
    _, weld = np.unique(np.round(V, 5), axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    P = np.zeros((weld.max() + 1, 3))
    P[weld] = V
    neighbours = [set() for _ in P]
    for a, b, c in weld[T]:
        neighbours[a].update((b, c))
        neighbours[b].update((a, c))
        neighbours[c].update((a, b))

    distance = np.full(len(P), np.inf)
    trunk = np.full(len(P), -1)
    for name in coronary_meshes(gltf):
        code = name.split("_")[1]
        if code not in BRANCHES:
            continue
        points = mesh_world(gltf, blob, name)[0][::3]
        for k in range(0, len(points), 256):
            d = np.linalg.norm(P[None, :, :] - points[k:k + 256, None, :], axis=2)
            at = d.argmin(axis=1)
            for v, gap in zip(at, d[np.arange(len(at)), at]):
                if gap < distance[v]:
                    distance[v], trunk[v] = gap, BRANCHES.index(code)
    queue = [(distance[v], v) for v in range(len(P)) if trunk[v] >= 0]
    heapq.heapify(queue)
    while queue:
        d, v = heapq.heappop(queue)
        if d > distance[v]:
            continue
        for w in neighbours[v]:
            step = d + np.linalg.norm(P[w] - P[v])
            if step < distance[w]:
                distance[w], trunk[w] = step, trunk[v]
                heapq.heappush(queue, (step, w))
    return V, T, trunk[weld]


def trunk_index(branch):
    """The trunk (index into TRUNKS) behind each vertex's nearest artery, -1 where there is none."""
    lookup = np.array([TRUNKS.index(TRUNK_OF[b]) for b in BRANCHES])
    return np.where(branch >= 0, lookup[np.maximum(branch, 0)], -1)


def cross_check(territories, trunk_of_zone, nearest):
    """Share of the ventricles' surface, per zone, where the nearest artery's trunk is the zone's own.
    `nearest` is what nearest_branch() returned."""
    V, T, branch = nearest
    trunk = trunk_index(branch)
    area = np.linalg.norm(np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]), axis=1)
    zone = territories.classify(V[T].mean(axis=1))
    agree = np.zeros(len(T))
    for k in range(3):
        for z, own in trunk_of_zone.items():
            agree += (zone == z) & (trunk[T[:, k]] == own)
    agree /= 3
    for z in trunk_of_zone:
        part = zone == z
        print(f"  {ZONES[z]:16s} nearest artery agrees on {100 * (agree * area)[part].sum() / area[part].sum():3.0f}%")
    inside = zone > 0
    print(f"  all zones        nearest artery agrees on {100 * (agree * area)[inside].sum() / area[inside].sum():3.0f}%")
    return V, T, branch, zone


def write_nearest(path, gltf, blob, V, T, branch, zone):
    """The cross-check as an atlas of its own: the ventricles coloured by the trunk of their nearest artery."""
    uv = mesh_world(gltf, blob, HEART_MESHES[0])[2] * SIZE - 0.5
    out = np.zeros((SIZE, SIZE, 3), np.uint8)
    trunk = trunk_index(branch)
    colours = np.array([rgb(c) for c in TRUNK_COLOURS], np.uint8)
    for tri, z in zip(T, zone):
        hit = triangle_pixels(uv[tri], SIZE, SIZE, eps=-0.05)
        if z == 0 or hit is None:
            continue
        x0, y0, l0, l1, l2, inside = hit
        ys, xs = np.nonzero(inside)
        corner = np.stack([l0[inside], l1[inside], l2[inside]]).argmax(axis=0)
        out[ys + y0, xs + x0] = colours[trunk[tri][corner]]
    Image.fromarray(out).save(path)


def nearest_artery_atlas(gltf, blob, V, T, branch):
    """The atlas as a map of the nearest artery (index into BRANCHES, -1 for none): the myocardium by the
    artery that `nearest_branch` found for the corner of each triangle that the pixel is closest to, and
    every coronary tube by its own code."""
    out = np.full((SIZE, SIZE), -1, np.int8)
    uv = mesh_world(gltf, blob, HEART_MESHES[0])[2] * SIZE - 0.5
    for tri in T:
        hit = triangle_pixels(uv[tri], SIZE, SIZE, eps=-1e-6)
        if hit is None:
            continue
        x0, y0, l0, l1, l2, inside = hit
        ys, xs = np.nonzero(inside)
        weights = np.stack([l0[inside], l1[inside], l2[inside]])
        labels = branch[tri]
        # the artery with the largest total weight among the corners, so a border between two arteries runs
        # straight across the triangle instead of in steps round the corners
        ranked = np.stack([(weights * (labels[:, None] == lab)).sum(axis=0) for lab in np.unique(labels)])
        out[ys + y0, xs + x0] = np.unique(labels)[ranked.argmax(axis=0)]
    for name in coronary_meshes(gltf):
        code = name.split("_")[1]
        if code not in BRANCHES:
            continue
        _, tubes, tube_uv = mesh_world(gltf, blob, name)
        tube_uv = tube_uv * SIZE - 0.5
        for tri in tubes:
            hit = triangle_pixels(tube_uv[tri], SIZE, SIZE, eps=-1e-6)
            if hit is not None:
                x0, y0, _, _, _, inside = hit
                ys, xs = np.nonzero(inside)
                out[ys + y0, xs + x0] = BRANCHES.index(code)
    return out


def rgb(hex_colour):
    h = hex_colour.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def load_zones(models):
    """heart.territories.json, checked against the zones the rules place and the model's arteries.
    Returns (meta, zones, cells): the zones by code, and the branch zones (those with a `parent`) in file order."""
    meta = json.loads((models / "heart.territories.json").read_text(encoding="utf-8"))
    vessels = {v["code"] for v in json.loads((models / "heart.coronaries.json").read_text(encoding="utf-8"))["vessels"]}
    entries = meta["territories"]
    zones = {t["code"]: t for t in entries if "parent" not in t}
    cells = [t for t in entries if "parent" in t]
    if sorted(zones) != sorted(ZONES[1:]):
        sys.exit(f"heart.territories.json names the zones {sorted(zones)}, the rules place {sorted(ZONES[1:])}")
    colours = [rgb(t["keyColor"]) for t in entries]
    if len(set(colours)) != len(colours) or (0, 0, 0) in colours:
        sys.exit("heart.territories.json: every zone needs a keyColor of its own, and not black")
    for t in entries:
        if t["vessel"] not in vessels:
            sys.exit(f"zone {t['code']}: vessel {t['vessel']} is not in heart.coronaries.json")
    for t in cells:
        if t["parent"] not in zones:
            sys.exit(f"zone {t['code']}: its parent {t['parent']} is not one of the zones {sorted(zones)}")
        if t["vessel"] not in BRANCHES or TRUNK_OF[t["vessel"]] == t["vessel"]:
            sys.exit(f"zone {t['code']}: a branch zone belongs to a side branch ({', '.join(b for b in BRANCHES if TRUNK_OF[b] != b)})")
    if len({t["vessel"] for t in cells}) != len(cells):
        sys.exit("heart.territories.json: one zone per side branch")
    return meta, zones, cells


def main():
    parser = argparse.ArgumentParser(description="Builds heart.territories.png")
    parser.add_argument("--nearest", type=Path, help="also write the nearest-artery cross-check map there")
    parser.add_argument("--preview", type=Path, help="also write the atlas with every branch zone in a colour of its own")
    args = parser.parse_args()

    cfg = json.loads((MODELS / "source" / "heart.build.json").read_text(encoding="utf-8"))
    meta, zones, cells = load_zones(MODELS)
    gltf, blob = read_glb(GLB)
    territories = Territories(cfg["territories"], gltf, blob)

    V, T, uv = skin_world(gltf, blob, HEART_MESHES + coronary_meshes(gltf))
    positions, covered = atlas_positions(V, T, uv)
    labels = np.zeros((SIZE, SIZE), np.uint8)
    labels[covered] = territories.classify(positions[covered])

    # A side branch's own zone: the part of the zones its trunk feeds that is nearer to it than to any other artery
    big = labels.copy()
    nearest = nearest_branch(gltf, blob)
    artery_at = nearest_artery_atlas(gltf, blob, *nearest)
    for n, cell in enumerate(cells, len(ZONES)):
        fed = [z for z, code in enumerate(ZONES[1:], 1) if TRUNK_OF[cell["vessel"]] == TRUNK_OF.get(zones[code]["vessel"], zones[code]["vessel"])]
        labels[(artery_at == BRANCHES.index(cell["vessel"])) & np.isin(big, fed)] = n
    labels = bleed(labels, covered, cfg["territories"]["bleed_px"])

    entries = [zones[code] for code in ZONES[1:]] + cells
    palette = np.array([(0, 0, 0)] + [rgb(t["keyColor"]) for t in entries], np.uint8)
    atlas = MODELS / meta.get("atlas", "heart.territories.png")
    Image.fromarray(palette[labels]).save(atlas, optimize=True)
    if args.preview:
        shown = palette.copy()
        for n in range(len(ZONES), len(palette)):
            shown[n] = [(255, 0, 255), (0, 255, 255), (255, 255, 255), (60, 60, 60), (255, 120, 120), (120, 255, 120), (120, 120, 255)][n - len(ZONES)]
        Image.fromarray(shown[labels]).save(args.preview)
    for z, entry in enumerate(entries, 1):
        share = 100 * (labels == z).mean()
        note = ""
        if z >= len(ZONES):
            inside = np.bincount(big[labels == z], minlength=len(ZONES))
            note = "  lies in " + ", ".join(f"{ZONES[k]} {100 * inside[k] / inside.sum():.0f}%" for k in np.argsort(-inside)[:2] if inside[k])
            note += f"  (parent in the file: {entry['parent']})"
        print(f"  {entry['code']:16s} {share:5.2f}% of the atlas{note}")
        if not (labels == z).any():
            sys.exit(f"zone {entry['code']} came out empty: check heart.build.json \"territories\"")

    trunk_of_zone = {z: TRUNKS.index(TRUNK_OF.get(zones[code]["vessel"], zones[code]["vessel"])) for z, code in enumerate(ZONES[1:], 1)}
    checked = cross_check(territories, trunk_of_zone, nearest)
    if args.nearest:
        write_nearest(args.nearest, gltf, blob, *checked)

    valves = Contraction(cfg)
    inside = septum(territories, valves, gltf, blob)
    inside["NONE"] = atrial_side(territories, valves, gltf, blob, np.array(sum(inside.values(), [])))
    write_interior(MODELS / "heart.territories.json", inside)
    print("  interior: " + ", ".join(f"{len(points)} points {code}" for code, points in inside.items()))

    manifest.write(cfg, MODELS)
    print(f"wrote {atlas.name}, the interior of heart.territories.json and heart.manifest.json to {MODELS}")


if __name__ == "__main__":
    main()
