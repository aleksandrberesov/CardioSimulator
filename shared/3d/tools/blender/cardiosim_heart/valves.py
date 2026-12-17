"""How the heart valves open and close in the `beat` clip (step D4 of the final-answers plan, asset-spec §4.3).
Plain numpy, no Blender.

The artist modelled all four valves inside the cutaway skin, as part of its one surface, and left them half
open: the mitral valve is a slit, the tricuspid and the aortic one a triangle between three leaflets. The
front of the pulmonary valve went with the wall that was cut away; one commissure and the parts of the two
cusps beside it are left.

Where the leaflets go is worked out from their shape. Seen along the flow of blood, a valve is a hole in the
surface. Closed, every point of its free edge lies on the middle line of that hole (the medial axis: a line
for a slit, a Y for a triangle), so the edges meet there along their whole length; open, it stands back from
where the artist left it by "open" times the same distance. An edge that goes outwards also goes along the
flow ("dip"), as a leaflet that turns about its hinge does. The rest of the leaflet follows its edge, less and
less towards the hinge, "leaflet_mm" away along the surface, and so do the tendons fixed to it.

Two shapes come out of it, one per pair of valves, each 0 at rest:

  av_valves         the mitral and tricuspid valves closed; at rest they are open
  semilunar_valves  the aortic and pulmonary valves open; at rest they are closed

because at rest, as at the first and the last moment of the clip, the heart is at the end of diastole.

"valves" in the "beat" of source/heart.build.json, points in glTF metres:

    "skin"      export name of the mesh with the valves
    "entries"   [{"what", "key": one of the two shapes, "at": a point in the opening, "flow": the direction
                 the blood goes through it, "depth_mm": [before, behind] the point along the flow: the part of
                 the surface that is the valve, "leaflet_mm", "open", "dip",
                 "cut": [[x, y, z], ...] (optional) a line that closes the outline where the valve is cut away}]
"""

from dataclasses import dataclass

import numpy as np

from . import purkinje
from .contraction import ContractionError, smoothstep

AV, SEMILUNAR = "av_valves", "semilunar_valves"
KEYS = (AV, SEMILUNAR)
PIXEL_M = 0.0002       # of the picture of a valve seen along the flow
HALF_M = 0.016         # half the side of that picture
EDGE_M = 0.0005        # a vertex this close to the opening belongs to the free edge
LIP_M = 0.001          # the free edge moves as a whole over this much of the leaflet
ALONG_M = 0.0008       # how far along the edge neighbouring points smooth each other
SHUT_M2 = 1e-6         # an opening smaller than this is shut
PASSES = 4             # what the first closing leaves open, where three edges meet, the next ones close


def _fail(text: str):
    raise ContractionError(f"heart.build.json \"beat\" \"valves\": {text}")


@dataclass
class Valve:
    what: str
    key: str
    at: np.ndarray
    flow: np.ndarray
    depth: tuple[float, float]
    leaflet: float
    open: float
    dip: float
    cut: np.ndarray | None


def _point(value, where: str) -> np.ndarray:
    if not (isinstance(value, list) and len(value) == 3 and all(isinstance(v, (int, float)) for v in value)):
        _fail(f"{where} needs [x, y, z] in glTF metres, got {value!r}")
    return np.array(value, dtype=np.float64)


def _number(value, where: str) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or value < 0:
        _fail(f"{where} must be a number from 0, got {value!r}")
    return float(value)


def settings(cfg: dict) -> tuple[str, list[Valve]] | None:
    """(mesh name, valves) of heart.build.json, checked; None when there is no "valves"."""
    v = (cfg.get("beat") or {}).get("valves")
    if v is None:
        return None
    if not (isinstance(v, dict) and isinstance(v.get("skin"), str) and isinstance(v.get("entries"), list) and v["entries"]):
        _fail("needs \"skin\" and \"entries\"")
    out = []
    for i, e in enumerate(v["entries"]):
        where = e.get("what") if isinstance(e, dict) else None
        if not isinstance(where, str):
            _fail(f"entries[{i}] needs \"what\": which valve it is")
        if e.get("key") not in KEYS:
            _fail(f"{where}: \"key\" must be {' or '.join(KEYS)}")
        depth = e.get("depth_mm")
        if not (isinstance(depth, list) and len(depth) == 2 and all(isinstance(d, (int, float)) for d in depth) and depth[0] < 0 < depth[1]):
            _fail(f"{where}: \"depth_mm\" needs [before, behind] the opening, as -8 and 3")
        flow = _point(e.get("flow"), f"{where}: \"flow\"")
        if not np.linalg.norm(flow) > 0:
            _fail(f"{where}: \"flow\" must have a direction")
        cut = e.get("cut")
        out.append(Valve(where, e["key"], _point(e.get("at"), f"{where}: \"at\""), flow / np.linalg.norm(flow),
                         (depth[0] / 1000, depth[1] / 1000), _number(e.get("leaflet_mm"), f"{where}: \"leaflet_mm\"") / 1000,
                         _number(e.get("open"), f"{where}: \"open\""), _number(e.get("dip"), f"{where}: \"dip\""),
                         None if cut is None else np.array([_point(p, f"{where}: \"cut\"") for p in cut])))
    if {v.key for v in out} != set(KEYS):
        _fail(f"needs valves of both kinds, {' and '.join(KEYS)}")
    return v["skin"], out


# ----------------------------------------------------------------------------- a valve seen along the flow


class View:
    """The picture plane of a valve: pixels of PIXEL_M, the valve's "at" in the middle."""

    def __init__(self, valve: Valve):
        hint = np.eye(3)[int(np.abs(valve.flow).argmin())]
        self.e1 = np.cross(hint, valve.flow)
        self.e1 /= np.linalg.norm(self.e1)
        self.e2 = np.cross(valve.flow, self.e1)
        self.valve = valve
        self.size = int(round(2 * HALF_M / PIXEL_M))

    def plane(self, P: np.ndarray) -> np.ndarray:
        """(n, 2) metres across the flow."""
        rel = P - self.valve.at
        return np.stack([rel @ self.e1, rel @ self.e2], axis=1)

    def depth(self, P: np.ndarray) -> np.ndarray:
        return (P - self.valve.at) @ self.valve.flow

    def solid(self, P: np.ndarray, tris: np.ndarray) -> np.ndarray:
        """Which pixels the part of the surface within the valve's depth covers."""
        low, high = self.valve.depth
        z = self.depth(P)[tris].mean(axis=1)
        flat = (self.plane(P) + HALF_M) / PIXEL_M - 0.5
        out = np.zeros((self.size, self.size), dtype=bool)
        corners = flat[tris[(z > low) & (z < high)]]
        seen = ((corners.max(axis=1) >= 0) & (corners.min(axis=1) <= self.size - 1)).all(axis=1)
        for a, b, c in corners[seen]:
            x0, y0 = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)), 0).astype(int)
            x1, y1 = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)), self.size - 1).astype(int)
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(area) < 1e-12:
                continue
            u = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / area
            v = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / area
            out[y0:y1 + 1, x0:x1 + 1] |= (u >= 0) & (v >= 0) & (u + v <= 1)
        return out

    def barrier(self) -> np.ndarray:
        """The pixels of the valve's "cut" line."""
        out = np.zeros((self.size, self.size), dtype=bool)
        if self.valve.cut is None:
            return out
        line = (self.plane(self.valve.cut) + HALF_M) / PIXEL_M - 0.5
        for a, b in zip(line, line[1:]):
            n = int(np.abs(b - a).max() * 3) + 2
            at = np.round(a + np.linspace(0, 1, n)[:, None] * (b - a)).astype(int)
            at = at[((at >= 0) & (at < self.size - 1)).all(axis=1)]
            out[at[:, 1], at[:, 0]] = out[at[:, 1], at[:, 0] + 1] = True
        return out


def opening(view: View, solid: np.ndarray, barrier: np.ndarray) -> np.ndarray:
    """The pixels of the hole around the middle of the picture; none when the valve is shut."""
    free = ~(solid | barrier)
    n = view.size
    ys, xs = np.nonzero(free)
    hole = np.zeros_like(free)
    if not len(ys):
        return hole
    near = (ys - n / 2) ** 2 + (xs - n / 2) ** 2
    if near.min() > (0.002 / PIXEL_M) ** 2:
        return hole
    k = int(near.argmin())
    hole[ys[k], xs[k]] = True
    while True:  # grows into its free neighbours until nothing changes
        grown = hole.copy()
        grown[1:] |= hole[:-1]
        grown[:-1] |= hole[1:]
        grown[:, 1:] |= hole[:, :-1]
        grown[:, :-1] |= hole[:, 1:]
        grown &= free
        if (grown == hole).all():
            return hole
        hole = grown


def _blur(image: np.ndarray, sigma: float) -> np.ndarray:
    reach = int(3 * sigma) + 1
    kernel = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    for axis in (0, 1):
        image = np.apply_along_axis(lambda line: np.convolve(line, kernel, mode="same"), axis, image)
    return image


@dataclass
class Edge:
    at: np.ndarray       # (m, 2) points of the outline of the opening, metres across the flow
    move: np.ndarray     # (m, 2) from there to the middle line
    rise: np.ndarray     # (m,) along the flow, to the depth at which the edges meet


def _edge(view: View, P: np.ndarray, hole: np.ndarray, barrier: np.ndarray) -> tuple[Edge, np.ndarray]:
    """(the outline of the opening and where each point of it goes to close it, vertices of the free edge)."""
    valve = view.valve
    inner = hole.copy()
    inner[1:-1, 1:-1] &= hole[:-2, 1:-1] & hole[2:, 1:-1] & hole[1:-1, :-2] & hole[1:-1, 2:]
    ys, xs = np.nonzero(hole & ~inner)
    outline = np.stack([xs, ys], axis=1).astype(np.float64)
    gy, gx = np.gradient(_blur(hole.astype(np.float64), 3.0))
    inward = np.stack([gx[ys, xs], gy[ys, xs]], axis=1)
    inward /= np.linalg.norm(inward, axis=1)[:, None] + 1e-12

    # The middle line: as far inwards as a circle that touches the outline there still fits into the opening.
    steps = np.arange(0.5, view.size / 2, 0.5)
    reach = np.zeros(len(outline))
    going = np.ones(len(outline), dtype=bool)
    for s in steps:
        centre = outline + s * inward
        gap = np.sqrt(((centre[:, None] - outline[None]) ** 2).sum(axis=2)).min(axis=1)
        going &= gap >= 0.93 * s - 0.5
        reach[going] = s
        if not going.any():
            break
    move = reach[:, None] * inward

    def even(values, at=outline, sigma=ALONG_M / PIXEL_M, facing=True):
        d2 = ((at[:, None] - at[None]) ** 2).sum(axis=2)
        w = np.exp(-0.5 * d2 / sigma ** 2)
        if facing:  # the other leaflet, across a narrow opening, has its own way to go
            w = w * np.clip(inward @ inward.T, 0, None)
        return (w @ values.reshape(len(at), -1)) / w.sum(axis=1)[:, None]

    move = even(move)
    flat, z = view.plane(P), view.depth(P)
    picture = (flat + HALF_M) / PIXEL_M - 0.5
    own = np.flatnonzero((z > valve.depth[0]) & (z < valve.depth[1]) & (np.abs(flat) < HALF_M).all(axis=1))
    real = ~(_grown(barrier, 2)[ys, xs])          # outline made of tissue, not of the "cut" line
    d = np.sqrt(((picture[own][:, None] - outline[real][None]) ** 2).sum(axis=2)).min(axis=1) * PIXEL_M
    edge = own[d < EDGE_M]
    if len(edge) < 2:
        _fail(f"{valve.what}: no vertices on the free edge")
    d2 = ((outline[:, None] - picture[edge][None]) ** 2).sum(axis=2) * PIXEL_M ** 2
    w = np.exp(-0.5 * (d2 - d2.min(axis=1)[:, None]) / ALONG_M ** 2)
    depth = (w @ z[edge]) / w.sum(axis=1)
    meet = even(depth[real], at=(outline + move)[real], sigma=2 * ALONG_M / PIXEL_M, facing=False)[:, 0]
    keep = np.flatnonzero(real)
    return Edge((outline[keep] + 0.5) * PIXEL_M - HALF_M, move[keep] * PIXEL_M, meet - depth[keep]), edge


def _grown(mask: np.ndarray, steps: int) -> np.ndarray:
    for _ in range(steps):
        wide = mask.copy()
        wide[1:] |= mask[:-1]
        wide[:-1] |= mask[1:]
        wide[:, 1:] |= mask[:, :-1]
        wide[:, :-1] |= mask[:, 1:]
        mask = wide
    return mask


# ----------------------------------------------------------------------------- the leaflets


@dataclass
class Poses:
    """Where the vertices of the skin are with the valves open and shut, as moves from where the artist left
    them, in glTF metres; 0 for all but the leaflets and their tendons."""
    rest: np.ndarray                 # the inlet valves open, the outlet valves shut
    shapes: dict                     # {key: how far from `rest` it moves them}
    notes: list


def poses(valves: list[Valve], points: np.ndarray, tris: np.ndarray) -> Poses:
    """`points` (n, 3) and `tris` of the skin, welded: vertices at one place are one."""
    rest = np.zeros_like(points)
    shapes = {key: np.zeros_like(points) for key in KEYS}
    neighbours = None
    notes = []
    for valve in valves:
        view = View(valve)
        barrier = view.barrier()
        hole = opening(view, view.solid(points, tris), barrier)
        if not hole.any():
            _fail(f"{valve.what}: no opening within 2 mm of \"at\", seen along \"flow\"")
        if hole[0].any() or hole[-1].any() or hole[:, 0].any() or hole[:, -1].any():
            _fail(f"{valve.what}: the opening runs out of the picture: \"depth_mm\" misses part of the valve, or it needs a \"cut\" line")
        edge, vertices = _edge(view, points, hole, barrier)
        if neighbours is None:
            neighbours = purkinje.surface(points, tris).neighbours
        near = np.linalg.norm(points - valve.at, axis=1) < HALF_M + 0.01
        run = purkinje.distances(neighbours, {int(v): 0.0 for v in vertices}, near)
        own = np.flatnonzero(run < valve.leaflet)
        follows = (1 - smoothstep(min(LIP_M, valve.leaflet / 3), valve.leaflet, run[own]))[:, None]

        def towards(edge: Edge, P: np.ndarray) -> tuple:
            """(across, along the flow): the move of the place on the edge nearest to each vertex."""
            d2 = ((view.plane(P)[:, None] - edge.at[None]) ** 2).sum(axis=2)
            w = np.exp(-0.5 * (d2 - d2.min(axis=1)[:, None]) / ALONG_M ** 2)
            w /= w.sum(axis=1)[:, None]
            return (w @ edge.move) @ np.stack([view.e1, view.e2]), (w @ edge.rise)[:, None] * valve.flow

        across, rise = towards(edge, points[own])
        way = np.linalg.norm(across, axis=1)[:, None]
        wide = valve.open * (valve.dip * way * valve.flow - across) * follows
        shut = (across + rise) * follows
        for _ in range(PASSES - 1 if valve.cut is None else 0):  # (the cusp that was cut away leaves a gap)
            moved = points.copy()
            moved[own] += shut
            left = hole & ~(view.solid(moved, tris) | barrier)
            if left.sum() * PIXEL_M ** 2 < SHUT_M2:
                break
            across, rise = towards(_edge(view, moved, left, barrier)[0], moved[own])
            shut += (across + rise) * follows
        first, then = (wide, shut) if valve.key == AV else (shut, wide)
        if np.abs(rest[own]).max(initial=0.0) > 0 or any(np.abs(s[own]).max(initial=0.0) > 0 for s in shapes.values()):
            both = (np.abs(rest[own]) + sum(np.abs(s[own]) for s in shapes.values())).max(axis=1) > 0
            if np.linalg.norm(shut[both], axis=1).max(initial=0.0) > 1e-4:
                _fail(f"{valve.what}: its leaflets reach into another valve; lower \"leaflet_mm\"")
        rest[own] += first
        shapes[valve.key][own] += then - first
        notes.append(f"{valve.what}: {len(own)} vertices, the free edge moves up to "
                     f"{np.linalg.norm(then - first, axis=1).max() * 1000:.1f} mm")
    return Poses(rest, shapes, notes)


def open_area(valve: Valve, points: np.ndarray, tris: np.ndarray) -> float:
    """Square metres of the opening, seen along the flow."""
    view = View(valve)
    return float(opening(view, view.solid(points, tris), view.barrier()).sum()) * PIXEL_M ** 2
