"""Grows a Purkinje network over the inner wall of a ventricle (plan stage 4; used by conduction.py).

The network is a tree on the surface of the cutaway skin. It starts from the conduction strands the
artist modelled and reaches a set of points spread evenly over the wall. The points are joined one by
one, the most remote first, each by the cheapest way over the surface to the tree so far, where

    cost of a way = its length + `balance` x the length of the tree from there back to its start

With balance 1 every point gets its own shortest way (a fan), with 0 the tree is as short as possible
(long detours); in between it branches the way real fibres do. Nothing here is random, so the same model
and parameters give the same network.

Plain numpy, no bpy: points in metres, in any one frame.
"""

import heapq
from dataclasses import dataclass

import numpy as np

WELD_M = 1e-6


@dataclass
class Surface:
    points: np.ndarray     # (n, 3) welded vertices
    tris: np.ndarray       # (m, 3)
    normals: np.ndarray    # (n, 3) area-weighted vertex normals
    neighbours: list       # vertex -> [(vertex, length)]


@dataclass
class Branch:
    points: np.ndarray     # (k, 3) along the branch, lying on the surface
    normals: np.ndarray    # (k, 3) the wall's normal there
    run: np.ndarray        # (k,) metres from the start of the tree, over the tree
    start: int             # index of the source the tree of this branch starts from
    tips: int              # end points of the network beyond this branch
    terminal: bool         # ends at a tip


def weld(points: np.ndarray, tris: np.ndarray) -> tuple:
    """(points, triangles on them) with coinciding points made one. Points no triangle uses and
    triangles that collapse go."""
    used, corner = np.unique(tris, return_inverse=True)
    points = points[used]
    _, first, index = np.unique(np.round(points / WELD_M).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    t = index.reshape(-1)[corner.reshape(-1)].reshape(-1, 3)
    return points[first], t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]


def surface(points: np.ndarray, tris: np.ndarray) -> Surface:
    """The surface of welded `points` and `tris`."""
    p = points[tris]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    normals = np.zeros_like(points)
    for k in range(3):
        np.add.at(normals, tris[:, k], n)
    normals /= np.linalg.norm(normals, axis=1)[:, None] + 1e-30
    edges = np.unique(np.sort(np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1), axis=0)
    length = np.linalg.norm(points[edges[:, 0]] - points[edges[:, 1]], axis=1)
    neighbours = [[] for _ in points]
    for (a, b), d in zip(edges.tolist(), length.tolist()):
        neighbours[a].append((b, d))
        neighbours[b].append((a, d))
    return Surface(points, tris, normals, neighbours)


def subdivide(points: np.ndarray, tris: np.ndarray) -> tuple:
    """Every triangle in four, so that ways over the surface have more directions to choose from."""
    edges = np.sort(np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1)
    unique, index = np.unique(edges, axis=0, return_inverse=True)
    ab, bc, ca = (index.reshape(-1).reshape(3, -1) + len(points))
    a, b, c = tris.T
    points = np.vstack([points, points[unique].mean(axis=1)])
    return points, np.vstack([np.stack(t, axis=1) for t in ((a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca))])


def distances(neighbours: list, start: dict, allowed: np.ndarray | None = None) -> np.ndarray:
    """Shortest way over the edges from the vertices of `start` ({vertex: cost it starts with})."""
    dist = np.full(len(neighbours), np.inf)
    _relax(neighbours, dist, np.full(len(neighbours), -1), start, allowed)
    return dist


def _relax(neighbours, dist, before, start: dict, allowed) -> None:
    heap = []
    for v, d in start.items():
        if d < dist[v]:
            dist[v] = d
            before[v] = -1
            heap.append((d, v))
    heapq.heapify(heap)
    while heap:
        d, v = heapq.heappop(heap)
        if d > dist[v]:
            continue
        for w, length in neighbours[v]:
            if d + length < dist[w] and (allowed is None or allowed[w]):
                dist[w] = d + length
                before[w] = v
                heapq.heappush(heap, (dist[w], w))


def spread(points: np.ndarray, candidates: np.ndarray, spacing: float, first: int) -> list:
    """Candidates (vertex numbers) at least `spacing` apart, covering them all; each next one is the
    farthest from those before it, starting from `first`."""
    chosen = []
    gap = np.linalg.norm(points[candidates] - points[first], axis=1)
    while gap.max() >= spacing:
        k = int(gap.argmax())
        chosen.append(int(candidates[k]))
        gap = np.minimum(gap, np.linalg.norm(points[candidates] - points[candidates[k]], axis=1))
    return chosen


def grow(s: Surface, sources: dict, targets: list, allowed: np.ndarray, balance: float, step: float) -> list[Branch]:
    """The tree from `sources` ({vertex: cost of starting there}) to the `targets` it can reach over
    the `allowed` vertices, as branches with a point about every `step` metres."""
    neighbours = s.neighbours
    dist, before = np.full(len(s.points), np.inf), np.full(len(s.points), -1)
    _relax(neighbours, dist, before, sources, allowed)
    parent, run, root = {}, {}, {}     # the tree: vertex -> vertex before it, metres from the start, source
    for target in targets:
        if target in parent or not np.isfinite(dist[target]):
            continue
        way = [target]
        while way[-1] not in parent and before[way[-1]] >= 0:
            way.append(int(before[way[-1]]))
        way.reverse()
        if way[0] not in parent:
            parent[way[0]], run[way[0]], root[way[0]] = -1, 0.0, way[0]
        fresh = {}
        for a, b in zip(way, way[1:]):
            parent[b], root[b] = a, root[a]
            run[b] = run[a] + float(np.linalg.norm(s.points[b] - s.points[a]))
            fresh[b] = balance * run[b]
        _relax(neighbours, dist, before, fresh, allowed)

    children = {}
    for v, p in parent.items():
        if p >= 0:
            children.setdefault(p, []).append(v)
    tips = {}
    for v in sorted(parent, key=lambda v: -run[v]):
        tips[v] = sum(tips[c] for c in children.get(v, [])) or 1

    out = []
    for v in sorted(parent):
        kids = children.get(v, [])
        if parent[v] >= 0 and len(kids) == 1:
            continue  # inside a branch
        for c in kids:
            chain = [v, c]
            while len(children.get(chain[-1], [])) == 1:
                chain.append(children[chain[-1]][0])
            pts, normals = _smooth(s, s.points[chain], step)
            along = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
            end = chain[-1]
            along = run[v] + along / max(along[-1], 1e-12) * (run[end] - run[v])
            out.append(Branch(pts, normals, along, root[v], tips[c], end not in children))
    return out


def _smooth(s: Surface, way: np.ndarray, step: float) -> tuple:
    """(points, normals): the way evened out and laid back on the surface. Its ends stay."""
    along = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(way, axis=0), axis=1))])
    n = max(int(np.ceil(along[-1] / step)), 2)
    at = np.linspace(0.0, along[-1], n + 1)
    pts = np.stack([np.interp(at, along, way[:, k]) for k in range(3)], axis=1)
    near = _triangles_near(s, pts, 6 * step)
    for _ in range(4):
        for _ in range(6):
            pts[1:-1] += 0.5 * ((pts[:-2] + pts[2:]) / 2 - pts[1:-1])
        pts[1:-1] = closest_points(pts[1:-1], s.points[s.tris[near]])[0]
    tri = closest_points(pts, s.points[s.tris[near]])[1]
    corner = s.tris[near][tri]
    weight = 1.0 / (np.linalg.norm(s.points[corner] - pts[:, None], axis=2) + 1e-5)
    normals = (s.normals[corner] * weight[:, :, None]).sum(axis=1)
    for _ in range(3):
        normals[1:-1] = (normals[:-2] + 2 * normals[1:-1] + normals[2:]) / 4
    return pts, normals / (np.linalg.norm(normals, axis=1)[:, None] + 1e-30)


def _triangles_near(s: Surface, pts: np.ndarray, reach: float) -> np.ndarray:
    centre = s.points[s.tris].mean(axis=1)
    box = (centre > pts.min(axis=0) - reach).all(axis=1) & (centre < pts.max(axis=0) + reach).all(axis=1)
    return np.flatnonzero(box)


def closest_points(pts: np.ndarray, tris: np.ndarray) -> tuple:
    """(closest point on the triangles (m, 3, 3), index of its triangle) for each of `pts`."""
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    ab, ac = b - a, c - a
    n = np.cross(ab, ac)
    nn = (n * n).sum(axis=1) + 1e-30
    best, which = np.empty_like(pts), np.empty(len(pts), dtype=np.int64)
    for i, p in enumerate(pts):
        ap = p - a
        v = (np.cross(ap, ac) * n).sum(axis=1) / nn
        w = (np.cross(ab, ap) * n).sum(axis=1) / nn
        inside = (v >= 0) & (w >= 0) & (v + w <= 1)
        q = a + v[:, None] * ab + w[:, None] * ac
        d = np.where(inside, ((q - p) ** 2).sum(axis=1), np.inf)
        for u, e in ((a, ab), (a, ac), (b, c - b)):  # outside: the nearest edge
            t = np.clip(((p - u) * e).sum(axis=1) / ((e * e).sum(axis=1) + 1e-30), 0.0, 1.0)
            on = u + t[:, None] * e
            de = ((on - p) ** 2).sum(axis=1)
            closer = ~inside & (de < d)
            q[closer], d[closer] = on[closer], de[closer]
        k = int(d.argmin())
        best[i], which[i] = q[k], k
    return best, which
