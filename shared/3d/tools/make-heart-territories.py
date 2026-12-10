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
  * the free wall, from the anterior groove: anterior (LAD), lateral (LCX), inferior (RCA), in the
    proportions of the AHA segments; the septum is inside the heart, so on the surface it shows as a
    band along the anterior groove (anteroseptal, LAD) and one behind the posterior groove
    (inferior, RCA);
  * the apex is the LAD's;
  * what is not ventricle but hangs over one (the left atrial appendage, the root of the pulmonary
    trunk) is listed under `exclude` and stays black.

As a cross-check it also gives every point of the ventricles to the nearest artery along the surface and
reports how far the two agree (`--nearest PATH` writes that second map, to look at where they differ).

Needs Python 3 with numpy + Pillow. Run it after heart.glb, heart.territories.json or the parameters
change:

    py -m pip install numpy pillow
    py shared/3d/tools/make-heart-territories.py

It writes heart.territories.png beside heart.glb and brings heart.manifest.json up to date.
"""

import argparse
import heapq
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from heartmaps import HEART_MESHES, coronary_meshes, mesh_world, read_glb, skin_world, triangle_pixels

MODELS = Path(__file__).resolve().parent.parent
GLB = MODELS / "heart.glb"
SIZE = 2048                  # must match the model's base-colour atlas

# The zones the rules place; index 0 is outside every zone
ZONES = (None, "ANTEROSEPTAL", "ANTERIOR", "LATERAL", "INFERIOR", "RIGHT_VENTRICLE")
ANTEROSEPTAL, ANTERIOR, LATERAL, INFERIOR, RIGHT_VENTRICLE = range(1, 6)
# The cross-check: the trunk behind each branch (the left main feeds no muscle of its own) and its colour
TRUNK_OF = {"LAD": "LAD", "D1": "LAD", "D2": "LAD", "S1": "LAD", "LCX": "LCX", "OM1": "LCX", "OM2": "LCX",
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

        band = cfg["septal_band_mm"] / 1000
        behind = wrap(posterior - angle) * radius      # > 0 on the right ventricle's side of the groove
        zone[~free_wall] = RIGHT_VENTRICLE
        zone[~free_wall & (behind >= 0) & (behind <= band)] = INFERIOR
        zone[np.abs(wrap(anterior - angle)) * radius <= band] = ANTEROSEPTAL
        zone[h >= cfg["apex_from"]] = ANTERIOR
        for part in cfg.get("exclude", ()):            # parts above the ventricles that hang over them
            ventricle &= distance_to_segment(P, part["from"], part["to"]) > part["radius_mm"] / 1000
        return np.where(ventricle, zone, 0).astype(np.uint8)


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


def nearest_trunk(gltf, blob):
    """For the cross-check: (V, T, trunk index per vertex) of the myocardium, each vertex given to the
    artery nearest to it along the surface."""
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
        if code not in TRUNK_OF:
            continue
        points = mesh_world(gltf, blob, name)[0][::3]
        for k in range(0, len(points), 256):
            d = np.linalg.norm(P[None, :, :] - points[k:k + 256, None, :], axis=2)
            at = d.argmin(axis=1)
            for v, gap in zip(at, d[np.arange(len(at)), at]):
                if gap < distance[v]:
                    distance[v], trunk[v] = gap, TRUNKS.index(TRUNK_OF[code])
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


def cross_check(territories, trunk_of_zone, gltf, blob):
    """Share of the ventricles' surface, per zone, where the nearest artery is the zone's own."""
    V, T, trunk = nearest_trunk(gltf, blob)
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
    return V, T, trunk, zone


def write_nearest(path, gltf, blob, V, T, trunk, zone):
    """The cross-check as an atlas of its own: the ventricles coloured by their nearest artery."""
    uv = mesh_world(gltf, blob, HEART_MESHES[0])[2] * SIZE - 0.5
    out = np.zeros((SIZE, SIZE, 3), np.uint8)
    for tri, z in zip(T, zone):
        hit = triangle_pixels(uv[tri], SIZE, SIZE, eps=-0.05)
        if z == 0 or hit is None:
            continue
        x0, y0, l0, l1, l2, inside = hit
        ys, xs = np.nonzero(inside)
        corner = np.stack([l0[inside], l1[inside], l2[inside]]).argmax(axis=0)
        colours = np.array([rgb(c) for c in TRUNK_COLOURS], np.uint8)
        out[ys + y0, xs + x0] = colours[trunk[tri][corner]]
    Image.fromarray(out).save(path)


def rgb(hex_colour):
    h = hex_colour.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def load_zones(models):
    """heart.territories.json, checked against the zones the rules place and the model's arteries."""
    meta = json.loads((models / "heart.territories.json").read_text(encoding="utf-8"))
    vessels = {v["code"] for v in json.loads((models / "heart.coronaries.json").read_text(encoding="utf-8"))["vessels"]}
    zones = {t["code"]: t for t in meta["territories"]}
    if sorted(zones) != sorted(ZONES[1:]):
        sys.exit(f"heart.territories.json names {sorted(zones)}, the rules place {sorted(ZONES[1:])}")
    colours = [rgb(t["keyColor"]) for t in zones.values()]
    if len(set(colours)) != len(colours) or (0, 0, 0) in colours:
        sys.exit("heart.territories.json: every zone needs a keyColor of its own, and not black")
    for t in zones.values():
        if t["vessel"] not in vessels:
            sys.exit(f"zone {t['code']}: vessel {t['vessel']} is not in heart.coronaries.json")
    return meta, zones


def main():
    parser = argparse.ArgumentParser(description="Builds heart.territories.png")
    parser.add_argument("--nearest", type=Path, help="also write the nearest-artery cross-check map there")
    args = parser.parse_args()

    cfg = json.loads((MODELS / "source" / "heart.build.json").read_text(encoding="utf-8"))
    meta, zones = load_zones(MODELS)
    gltf, blob = read_glb(GLB)
    territories = Territories(cfg["territories"], gltf, blob)

    V, T, uv = skin_world(gltf, blob, HEART_MESHES + coronary_meshes(gltf))
    positions, covered = atlas_positions(V, T, uv)
    labels = np.zeros((SIZE, SIZE), np.uint8)
    labels[covered] = territories.classify(positions[covered])
    labels = bleed(labels, covered, cfg["territories"]["bleed_px"])

    palette = np.array([(0, 0, 0)] + [rgb(zones[code]["keyColor"]) for code in ZONES[1:]], np.uint8)
    atlas = MODELS / meta.get("atlas", "heart.territories.png")
    Image.fromarray(palette[labels]).save(atlas, optimize=True)
    for z, code in enumerate(ZONES[1:], 1):
        print(f"  {code:16s} {100 * (labels == z).mean():5.2f}% of the atlas")
        if not (labels == z).any():
            sys.exit(f"zone {code} came out empty: check heart.build.json \"territories\"")

    trunk_of_zone = {z: TRUNKS.index(TRUNK_OF[zones[code]["vessel"]]) for z, code in enumerate(ZONES[1:], 1)}
    checked = cross_check(territories, trunk_of_zone, gltf, blob)
    if args.nearest:
        write_nearest(args.nearest, gltf, blob, *checked)

    sys.path.append(str(Path(__file__).resolve().parent / "blender"))
    from cardiosim_heart import manifest  # no Blender needed for this module
    manifest.write(cfg, MODELS)
    print(f"wrote {atlas.name} and heart.manifest.json to {MODELS}")


if __name__ == "__main__":
    main()
