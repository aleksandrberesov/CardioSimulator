"""The conduction system (plan stage 4, asset-spec §4.2 and §8): meshes cond_* and locators cond_node_*.

The artist modelled the system as one network of tubes inside the muscle of the cutaway skin: the SA
node, two internodal tracts, the AV node, the bundle of His, both bundle branches and one strand up the
wall of each ventricle. This stage takes it out of that skin, as coronaries.py does with the arteries,
splits it into cond_* meshes and gives it a bright material of its own. No vertex moves, except that a part may be
carried as a whole (the SA node, raised to the mouth of the superior vena cava) and strands may be added to its neighbours. What the
artist's network lacks comes from here: single strands as tubes through given points ("paths": the anterior
internodal tract, Bachmann's bundle, the posterior fascicle of the left bundle), and the fine Purkinje
network, grown over the inner walls (purkinje.py) from given points of the network into meshes named *_net.

Arrival times: every cond_* vertex says when the impulse reaches it, in the U of its UV map (the meshes
have no texture), so any importer keeps it. U x 6 is the place between the seven nodes of
heart.conduction.json, 0 at `sa` to 6 at `apex`: 3.5 is half way between the arrivals of `his` (3) and
`bundles` (4). The times themselves stay in heart.conduction.json.

"conduction" in source/heart.build.json, points in glTF metres:

    "skin"      export name of the mesh the network is in
    "network"   a point on the network: the piece of the mesh nearest to it is the network
    "cuts"      [{"at", "toward", "radius_mm"}]: planes that cut the tubes where they pass within
                radius_mm of "at"
    "parts"     [{"mesh", "at": [[x, y, z], ...], "nodes": [from, to]}]: the piece each point lies on
                becomes part of that mesh; the impulse runs through it from the arrival at one node to
                the arrival at the other. "share": [0, 0.4] (optional) narrows that to a part of
                the way between the two nodes. "move": {"to": [x, y, z]} (optional) carries the piece, as it
                is, to where its middle is that point (the SA node, raised to the mouth of the superior vena cava)
    "paths"     [{"mesh", "nodes", "share", "points": [[x, y, z], ...], "radius_mm", "press_mm"}]: a
                strand the artist did not model, a smooth tube through "points"; what lies within
                "press_mm" of the wall of a chamber is laid onto it (0: none). It starts inside the
                strand it comes from. With "into" (the name of a part) instead of "mesh" the tube joins
                the mesh of that part: the stretch that links a strand of the artist's to the SA node
                where it now is
    "walls"     the cut faces and which part of the chambers a network may cover (class Walls)
    "nets"      [{"mesh", "on", "starts": [[x, y, z], ...]}]: a network on the wall nearest to the
                point "on", growing from the points of the cond_* meshes nearest to "starts"
    "net"       how the networks grow (class Net)

The locators come from heart.conduction.json, the one place that says where the nodes are.
"""

import json
from dataclasses import dataclass

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from . import naming, purkinje
from .config import BuildError, asset_dir
from .coronaries import linear_rgb
from .frame import blender_to_gltf, gltf_to_blender
from .layout import Collections, free_name, tag

NODES = ("sa", "atria", "av", "his", "bundles", "purkinje", "apex")  # in the order the impulse reaches them
SIDECAR = "heart.conduction.json"
LOCATOR = "cond_node_"
MATERIAL = "cond_glow"
GLOW = "#FFE24A"        # bright without emission: the Windows importer reads the base colour only (asset-spec §4)
MATCH_TOLERANCE_M = 0.0025  # a point of "parts" must lie this close to the network (it may be inside a tube)


@dataclass
class Walls:
    """Where a network may grow. The cut faces of the cutaway skin are its planes ("cuts", each [point,
    normal]) and the strip between them; the rest of the inside is chamber wall."""
    cuts: list
    base: np.ndarray             # the long axis of the left ventricle, as in "territories"
    apex: np.ndarray
    from_height: float           # 0 at the base, 1 at the apex: no network nearer the base than this
    min_thickness: float         # leaflets, tendons and thin trabeculae are not covered


@dataclass
class Net:
    spacing: float               # metres between the ends of the fibres
    balance: float               # 0 shortest tree .. 1 a fan (purkinje.py)
    step: float
    tip_radius: float
    max_radius: float


@dataclass
class Part:
    mesh: str
    points: list
    start: float                 # stage, an index into NODES, or a place between two of them
    end: float
    move_to: np.ndarray | None = None  # where the middle of the piece goes, in Blender space


@dataclass
class Path:
    mesh: str
    points: np.ndarray
    start: float
    end: float
    radius: float
    press: float
    into: str | None = None      # the part whose mesh this strand joins instead of making a mesh of its own


@dataclass
class NetSpec:
    mesh: str
    on: np.ndarray
    starts: list


@dataclass
class Spec:
    skin: str
    network: np.ndarray
    cuts: list                   # (at, normal, radius)
    parts: list
    paths: list
    walls: Walls
    nets: list
    net: Net


# ----------------------------------------------------------------------------- heart.build.json


def _fail(text: str):
    raise BuildError(f"heart.build.json \"conduction\": {text}")


def _point(value, where: str) -> np.ndarray:
    if not (isinstance(value, list) and len(value) == 3 and all(isinstance(v, (int, float)) for v in value)):
        _fail(f"{where} needs [x, y, z] in glTF metres, got {value!r}")
    return np.array(gltf_to_blender(value), dtype=np.float64)


def _number(value, where: str) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not value > 0:
        _fail(f"{where} must be a positive number, got {value!r}")
    return float(value)


def _mesh_name(value, where: str) -> str:
    if not isinstance(value, str) or not value.startswith("cond_") or value.startswith(LOCATOR):
        _fail(f"{where} must name a mesh cond_*, got {value!r}")
    return value


def _stages_of(e: dict, where: str) -> tuple[float, float]:
    """(start, end) of a part or path, from its "nodes" and "share"."""
    nodes = e.get("nodes")
    if not (isinstance(nodes, list) and len(nodes) == 2 and all(n in NODES for n in nodes)
            and NODES.index(nodes[0]) <= NODES.index(nodes[1])):
        _fail(f"{where}.nodes must be two of {', '.join(NODES)}, in this order")
    share = e.get("share", [0, 1])
    if not (isinstance(share, list) and len(share) == 2 and all(isinstance(v, (int, float)) for v in share) and 0 <= share[0] < share[1] <= 1):
        _fail(f"{where}.share must be two numbers from 0 to 1, in this order")
    first, last = NODES.index(nodes[0]), NODES.index(nodes[1])
    return first + share[0] * (last - first), first + share[1] * (last - first)


def settings(cfg: dict) -> Spec | None:
    """The "conduction" of heart.build.json, checked; None when there is none."""
    c = cfg.get("conduction")
    if c is None:
        return None
    if not (isinstance(c, dict) and isinstance(c.get("skin"), str)):
        _fail("needs \"skin\", \"network\", \"cuts\", \"parts\", \"walls\", \"nets\" and \"net\"")
    cuts = []
    for i, e in enumerate(c.get("cuts") or []):
        at, toward = _point(e.get("at"), f"cuts[{i}].at"), _point(e.get("toward"), f"cuts[{i}].toward")
        if not np.linalg.norm(toward - at) > 0:
            _fail(f"cuts[{i}]: \"toward\" must lie apart from \"at\"")
        cuts.append((at, (toward - at) / np.linalg.norm(toward - at), _number(e.get("radius_mm"), f"cuts[{i}].radius_mm") / 1000))
    parts = []
    for i, e in enumerate(c.get("parts") or []):
        if not (isinstance(e.get("at"), list) and e["at"]):
            _fail(f"parts[{i}] needs a list of points \"at\"")
        move = e.get("move")
        if move is not None and not (isinstance(move, dict) and set(move) == {"to"}):
            _fail(f"parts[{i}].move must be {{\"to\": [x, y, z]}}")
        parts.append(Part(_mesh_name(e.get("mesh"), f"parts[{i}].mesh"), [_point(p, f"parts[{i}].at") for p in e["at"]],
                          *_stages_of(e, f"parts[{i}]"), _point(move["to"], f"parts[{i}].move.to") if move else None))
    if not parts:
        _fail("\"parts\" is empty")
    paths = []
    for i, e in enumerate(c.get("paths") or []):
        points = [_point(p, f"paths[{i}].points") for p in e.get("points") or []]
        if len(points) < 2:
            _fail(f"paths[{i}] needs at least two \"points\"")
        press = e.get("press_mm", 0)
        if not isinstance(press, (int, float)) or press < 0:
            _fail(f"paths[{i}].press_mm must be a number from 0")
        into = e.get("into")
        if into is not None and (e.get("mesh") is not None or into not in [p.mesh for p in parts]):
            _fail(f"paths[{i}].into must name a part, and the path then has no \"mesh\" of its own")
        paths.append(Path(into if into is not None else _mesh_name(e.get("mesh"), f"paths[{i}].mesh"), np.array(points),
                          *_stages_of(e, f"paths[{i}]"), _number(e.get("radius_mm"), f"paths[{i}].radius_mm") / 1000,
                          press / 1000, into))
    w = c.get("walls") or {}
    planes = []
    for i, e in enumerate(w.get("cuts") or []):
        normal = _point(e.get("normal"), f"walls.cuts[{i}].normal")
        planes.append((_point(e.get("at"), f"walls.cuts[{i}].at"), normal / np.linalg.norm(normal)))
    axis = (cfg.get("territories") or {}).get("axis") or {}
    walls = Walls(planes, _point(axis.get("base"), "territories.axis.base"), _point(axis.get("apex"), "territories.axis.apex"),
                  float(w.get("from_height", 0)), _number(w.get("min_thickness_mm"), "walls.min_thickness_mm") / 1000)
    nets = [NetSpec(_mesh_name(e.get("mesh"), f"nets[{i}].mesh"), _point(e.get("on"), f"nets[{i}].on"),
                    [_point(p, f"nets[{i}].starts") for p in e.get("starts") or []]) for i, e in enumerate(c.get("nets") or [])]
    g = c.get("net") or {}
    net = Net(_number(g.get("spacing_mm"), "net.spacing_mm") / 1000, float(g.get("balance", 0.5)), _number(g.get("step_mm"), "net.step_mm") / 1000,
              _number(g.get("tip_radius_mm"), "net.tip_radius_mm") / 1000, _number(g.get("max_radius_mm"), "net.max_radius_mm") / 1000)
    names = [p.mesh for p in parts] + [p.mesh for p in paths if p.into is None] + [n.mesh for n in nets]
    if len(set(names)) != len(names):
        _fail("two parts, paths or nets share a mesh name")
    return Spec(c["skin"], _point(c.get("network"), "network"), cuts, parts, paths, walls, nets, net)


def locators() -> list:
    """(node, Blender position) of the seven nodes in heart.conduction.json."""
    path = asset_dir() / SIDECAR
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise BuildError(f"the conduction locators need {path}: {e}") from None
    anchors = {}
    for n in data if isinstance(data, list) else []:
        key, anchor = n.get("key", n.get("Key")), n.get("anchor", n.get("Anchor"))
        if isinstance(key, str) and isinstance(anchor, list) and len(anchor) == 3:
            anchors[key] = anchor
    missing = [k for k in NODES if k not in anchors]
    if missing:
        raise BuildError(f"{path} has no anchor for {', '.join(missing)}")
    return [(k, gltf_to_blender(anchors[k])) for k in NODES]


# ----------------------------------------------------------------------------- the artist's network


class Skin:
    """The cutaway skin, with its faces that touch counted as connected even where the vertices are not shared."""

    def __init__(self, ob):
        me = ob.data
        co = np.empty(len(me.vertices) * 3, dtype=np.float64)
        me.vertices.foreach_get("co", co)
        m = np.array(ob.matrix_world, dtype=np.float64)
        points = co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
        corners = np.empty(len(me.loops), dtype=np.int64)
        me.loops.foreach_get("vertex_index", corners)
        if any(len(p.vertices) != 3 for p in me.polygons):
            raise BuildError(f"{ob.name!r} must be triangles")
        self.faces = corners.reshape(-1, 3)
        keys = np.round(points / purkinje.WELD_M).astype(np.int64)
        _, first, weld = np.unique(keys, axis=0, return_index=True, return_inverse=True)
        self.weld = weld.reshape(-1)          # mesh vertex -> welded point
        self.points = points[first]
        self.tris = self.weld[self.faces]


def _pieces(tris: np.ndarray, n: int, barred=None) -> np.ndarray:
    """A number per triangle: those joined by an edge, except across `barred` (pairs of triangles), agree."""
    edges = np.sort(np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1)
    face = np.tile(np.arange(len(tris)), 3)
    key = edges[:, 0] * n + edges[:, 1]
    order = np.argsort(key, kind="stable")
    same = key[order][1:] == key[order][:-1]
    a, b = face[order][:-1][same], face[order][1:][same]
    if barred is not None:
        mids = np.stack([edges[order][:-1][same][:, 0], edges[order][:-1][same][:, 1]], axis=1)
        keep = ~barred(a, b, mids)
        a, b = a[keep], b[keep]
    root = np.arange(len(tris))
    while True:  # each triangle takes the smallest number among its neighbours', until nothing changes
        low = np.minimum(root[a], root[b])
        new = root.copy()
        np.minimum.at(new, a, low)
        np.minimum.at(new, b, low)
        new = new[new]
        if (new == root).all():
            return root
        root = new


def _split(spec: Spec, skin: Skin) -> tuple:
    """(face mask of the network, {part index: face mask}) of the skin."""
    n = len(skin.points)
    piece = _pieces(skin.tris, n)
    centre = skin.points[skin.tris].mean(axis=1)
    sizes = {p: int((piece == p).sum()) for p in np.unique(piece)}
    at = int(np.linalg.norm(centre - spec.network, axis=1).argmin())
    network = piece == piece[at]
    if sizes[piece[at]] == max(sizes.values()):
        _fail("\"network\" points at the muscle, not at the conduction network")

    def barred(a, b, mids):
        out = np.zeros(len(a), dtype=bool)
        mid = skin.points[mids].mean(axis=1)
        for where, normal, radius in spec.cuts:
            across = ((centre[a] - where) @ normal > 0) != ((centre[b] - where) @ normal > 0)
            out |= across & (np.linalg.norm(mid - where, axis=1) < radius)
        return out

    region = np.where(network, _pieces(skin.tris, n, barred), -1)
    owner = {}
    for i, part in enumerate(spec.parts):
        for p in part.points:
            d = np.where(network, np.linalg.norm(centre - p, axis=1), np.inf)
            k = int(d.argmin())
            if d[k] > MATCH_TOLERANCE_M:
                _fail(f"{part.mesh}: the network is {d[k] * 1000:.1f} mm from {_text(p)}")
            if owner.setdefault(int(region[k]), i) != i:
                _fail(f"{part.mesh} and {spec.parts[owner[int(region[k])]].mesh} claim the same piece at {_text(p)}: "
                      "a cut between them is missing or too narrow")
    # A cut can leave a few loose triangles along its edge; they go with the piece they touch most.
    for r in [r for r in np.unique(region[network]) if r not in owner]:
        faces = region == r
        touching = np.isin(skin.tris, np.unique(skin.tris[faces])).any(axis=1) & network & ~faces & np.isin(region, list(owner))
        if faces.sum() > 60 or not touching.any():
            _fail(f"{int(faces.sum())} triangles of the network near {_text(centre[faces].mean(axis=0))} belong to no part")
        ids, counts = np.unique(region[touching], return_counts=True)
        region[faces] = ids[counts.argmax()]
    return network, {i: np.isin(region, [r for r, o in owner.items() if o == i]) for i in range(len(spec.parts))}


def _text(p) -> str:
    return "[" + ", ".join(f"{v:.4f}" for v in blender_to_gltf(p)) + "]"


def _edge_lists(points: np.ndarray, tris: np.ndarray) -> list:
    return purkinje.surface(points, tris).neighbours


def _stages(spec: Spec, skin: Skin, masks: dict) -> tuple:
    """({part index: stage of each welded point, NaN elsewhere}, {part index: metres run from its start})"""
    used = {i: np.unique(skin.tris[m]) for i, m in masks.items()}
    stages, runs = {}, {}
    for i, part in enumerate(spec.parts):
        inlet, outlet = set(), set()
        for j, other in enumerate(spec.parts):
            if i == j:
                continue
            shared = np.intersect1d(used[i], used[j]).tolist()
            if other.end <= part.start:
                inlet.update(shared)
            elif other.start >= part.end:
                outlet.update(shared)
        stage, run = np.full(len(skin.points), np.nan), np.full(len(skin.points), np.nan)
        near = _edge_lists(skin.points, skin.tris[masks[i]])
        if part.start == part.end:
            stage[used[i]], run[used[i]] = part.start, 0.0
        else:
            if not inlet:
                _fail(f"{part.mesh} joins no part the impulse comes from")
            d = purkinje.distances(near, {v: 0.0 for v in inlet})[used[i]]
            if outlet:
                left = purkinje.distances(near, {v: 0.0 for v in outlet})[used[i]]
                stage[used[i]] = part.start + (part.end - part.start) * d / np.maximum(d + left, 1e-9)
            run[used[i]] = d
        stages[i], runs[i] = stage, run
    return stages, runs


# ----------------------------------------------------------------------------- strands through given points

PATH_STEP_M = 0.0006


def _path_line(path: Path, skin: Skin, muscle: np.ndarray) -> np.ndarray:
    """Points every PATH_STEP_M along the strand: a smooth curve through its points, laid onto the wall where
    that is within reach. Its ends stay where they are given, inside the strands they join."""
    p = np.vstack([2 * path.points[0] - path.points[1], path.points, 2 * path.points[-1] - path.points[-2]])
    line = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):  # Catmull-Rom
        t = np.linspace(0, 1, max(int(np.linalg.norm(c - b) / PATH_STEP_M), 2), endpoint=False)[:, None]
        line.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
    line = np.vstack(line + [path.points[-1:]])
    if path.press > 0:
        tris = skin.points[skin.tris[muscle]]
        box = (tris.max(axis=1) > line.min(axis=0) - 0.01).all(axis=1) & (tris.min(axis=1) < line.max(axis=0) + 0.01).all(axis=1)
        tris = tris[box]
        normals = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
        normals /= np.linalg.norm(normals, axis=1)[:, None] + 1e-30
        for _ in range(3):
            on, which = purkinje.closest_points(line[1:-1], tris)
            gap = np.linalg.norm(on - line[1:-1], axis=1)
            close = gap < path.press
            # half sunk into the wall, like the fibres of the networks
            line[1:-1][close] = (on + 0.3 * path.radius * normals[which])[close]
            for _ in range(8):
                line[1:-1] += 0.5 * ((line[:-2] + line[2:]) / 2 - line[1:-1])
    along = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
    at = np.linspace(0, along[-1], max(int(along[-1] / PATH_STEP_M), 4) + 1)
    return np.stack([np.interp(at, along, line[:, k]) for k in range(3)], axis=1)


def _path_tube(path: Path, line: np.ndarray) -> tuple:
    """(vertices, triangles, stage per vertex) of the tube round `line`, closed at both ends."""
    sides = 8
    along = np.gradient(line, axis=0)
    along /= np.linalg.norm(along, axis=1)[:, None]
    up = np.cross(along[0], np.eye(3)[int(np.abs(along[0]).argmin())])
    verts = []
    for k, (p, d) in enumerate(zip(line, along)):
        up = up - (up @ d) * d  # carried along the line, so the tube does not twist
        up /= np.linalg.norm(up)
        side = np.cross(d, up)
        a = 2 * np.pi * np.arange(sides) / sides
        verts.append(p + path.radius * (np.cos(a)[:, None] * up + np.sin(a)[:, None] * side))
    n = len(line)
    faces = []
    for k in range(n - 1):
        for j in range(sides):
            p, q = k * sides + j, k * sides + (j + 1) % sides
            faces += [(p, q, p + sides), (q, q + sides, p + sides)]
    verts = np.vstack(verts + [(line[0] - along[0] * path.radius)[None], (line[-1] + along[-1] * path.radius)[None]])
    first, last = n * sides, n * sides + 1
    for j in range(sides):
        nxt = (j + 1) % sides
        faces += [(nxt, j, first), ((n - 1) * sides + j, (n - 1) * sides + nxt, last)]
    stage = _path_stages(path, line)
    return verts, np.array(faces), np.concatenate([np.repeat(stage, sides), [path.start, path.end]])


def _path_stages(path: Path, line: np.ndarray) -> np.ndarray:
    run = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
    return path.start + (path.end - path.start) * run / run[-1]


# ----------------------------------------------------------------------------- the Purkinje networks


def _wall_faces(w: Walls, skin: Skin, muscle: np.ndarray, outer: list) -> tuple:
    """(cut faces, chamber walls a network may cover): masks over the triangles of the skin."""
    p = skin.points[skin.tris]
    normal = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    normal /= np.linalg.norm(normal, axis=1)[:, None] + 1e-30
    centre = p.mean(axis=1)
    off = np.stack([(centre - at) @ n for at, n in w.cuts], axis=1)
    facing = np.stack([normal @ n for _, n in w.cuts], axis=1)
    cut = ((facing > 0.95) & (abs(off) < 0.0012)).any(axis=1)
    between = sum(n for _, n in w.cuts)
    cut |= (normal @ (between / np.linalg.norm(between)) > 0.93) & (abs(off).min(axis=1) < 0.003)
    cut &= muscle
    piece = np.where(cut, _pieces(np.where(cut[:, None], skin.tris, -1 - np.arange(3 * len(cut)).reshape(-1, 3)) + 3 * len(cut) + 1,
                                  len(skin.points) + 3 * len(cut) + 2), -1)
    ids, counts = np.unique(piece[cut], return_counts=True)
    cut = piece == ids[counts.argmax()]

    axis = w.apex - w.base
    height = (centre - w.base) @ axis / (axis @ axis)
    wall = muscle & ~cut & (height > w.from_height)
    # Thickness is measured to the other walls, not to the cut: the rim beside it is not thin muscle.
    muscle_tree = BVHTree.FromPolygons(skin.points.tolist(), skin.tris[muscle & ~cut].tolist())
    for k in np.flatnonzero(wall).tolist():
        c, n = Vector(centre[k]), Vector(normal[k])
        if any(tree.find_nearest(c, 0.0012)[0] is not None for tree in outer):
            wall[k] = False  # the outside of the heart
        elif muscle_tree.ray_cast(c - n * 1e-5, -n, w.min_thickness)[0] is not None:
            wall[k] = False  # a leaflet, a tendon
    return cut, wall


def _grow(spec: Spec, skin: Skin, muscle: np.ndarray, outer: list, sources: list) -> dict:
    """{net index: branches}. `sources`: (points, stages) of the artist's meshes a net can start from."""
    cut, wall = _wall_faces(spec.walls, skin, muscle, outer)
    centre = skin.points[skin.tris].mean(axis=1)
    piece = _pieces(np.where(wall[:, None], skin.tris, len(skin.points) + np.arange(3 * len(wall)).reshape(-1, 3)),
                    len(skin.points) + 3 * len(wall))
    strand = np.vstack([p for p, _ in sources])
    strand_stage = np.concatenate([s for _, s in sources])
    out = {}
    for i, net in enumerate(spec.nets):
        d = np.where(wall, np.linalg.norm(centre - net.on, axis=1), np.inf)
        own = piece == piece[int(d.argmin())]
        ground = (own & wall) | cut
        points, tris = purkinje.weld(skin.points, skin.tris[ground])
        own_points = np.unique(skin.tris[own & wall])
        keys = {tuple(k) for k in np.round(skin.points[own_points] / purkinje.WELD_M).astype(np.int64).tolist()}
        points, tris = purkinje.subdivide(points, tris)
        points, tris = purkinje.weld(points, tris)
        s = purkinje.surface(points, tris)
        mine = np.array([tuple(k) in keys for k in np.round(points / purkinje.WELD_M).astype(np.int64).tolist()])
        starts, root = {}, {}
        for p in net.starts:
            k = int(np.linalg.norm(strand - p, axis=1).argmin())
            v = int(np.linalg.norm(points - strand[k], axis=1).argmin())
            starts[v], root[v] = 0.0, (p, float(strand_stage[k]))
        if not starts:
            _fail(f"{net.mesh} has no \"starts\"")
        targets = purkinje.spread(points, np.flatnonzero(mine), spec.net.spacing, next(iter(starts)))
        branches = purkinje.grow(s, starts, targets, np.ones(len(points), dtype=bool), spec.net.balance, spec.net.step)
        if not branches:
            _fail(f"{net.mesh}: nothing grew, the starts do not reach the wall at {_text(net.on)}")
        for b in branches:  # a tree is rooted in the middle of its strand, which may lie under the surface
            at, _ = root[b.start]
            if b.run[0] == 0.0:
                gap = float(np.linalg.norm(b.points[0] - at))
                b.points, b.normals = np.vstack([at, b.points]), np.vstack([b.normals[:1], b.normals])
                b.run = np.concatenate([[-gap], b.run])
        out[i] = (branches, {v: stage for v, (_, stage) in root.items()}, len(targets))
    return out


def _tubes(net: Net, branches: list, stage_at: dict, reach: float) -> tuple:
    """(vertices, triangles, stage per vertex) of the branches as tapering tubes half sunk in the wall."""
    verts, faces, stages = [], [], []
    sides = 6
    for b in branches:
        r = min(net.tip_radius * b.tips ** 0.4, net.max_radius)
        radius = np.full(len(b.points), r)
        if b.terminal:
            radius = np.linspace(r, net.tip_radius * 0.6, len(b.points))
        along = np.gradient(b.points, axis=0)
        along /= np.linalg.norm(along, axis=1)[:, None] + 1e-30
        up = b.normals - (b.normals * along).sum(axis=1)[:, None] * along
        up /= np.linalg.norm(up, axis=1)[:, None] + 1e-30
        side = np.cross(along, up)
        stage = np.minimum(stage_at[b.start] + np.maximum(b.run, 0) / reach, len(NODES) - 1)
        first = len(verts)
        for k in range(len(b.points)):
            for a in 2 * np.pi * np.arange(sides) / sides:
                verts.append(b.points[k] + up[k] * 0.3 * radius[k] + radius[k] * (np.cos(a) * up[k] + np.sin(a) * side[k]))
                stages.append(stage[k])
        for k in range(len(b.points) - 1):
            for j in range(sides):
                p, q = first + k * sides + j, first + k * sides + (j + 1) % sides
                faces += [(p, p + sides, q), (q, p + sides, q + sides)]
        if b.terminal:
            verts.append(b.points[-1] + up[-1] * 0.3 * radius[-1] + along[-1] * radius[-1])
            stages.append(stage[-1])
            last = first + (len(b.points) - 1) * sides
            faces += [(last + j, len(verts) - 1, last + (j + 1) % sides) for j in range(sides)]
    return np.array(verts), np.array(faces), np.array(stages)


def _vertex_normals(points: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Smooth normals: the face normals around each vertex, weighted by area."""
    face = np.cross(points[faces[:, 1]] - points[faces[:, 0]], points[faces[:, 2]] - points[faces[:, 0]])
    out = np.zeros_like(points)
    for k in range(3):
        np.add.at(out, faces[:, k], face)
    return out / (np.linalg.norm(out, axis=1)[:, None] + 1e-30)


def _joined(ob, mesh, stage: np.ndarray, tubes: list):
    """(mesh, stage per vertex) of `mesh` with strands added: `tubes` are (vertices in world space, triangles, stage
    per vertex). The artist's triangles keep their vertices and their normals."""
    to_local = np.linalg.inv(np.array(ob.matrix_world, dtype=np.float64))
    co = np.empty(len(mesh.vertices) * 3, dtype=np.float64)
    mesh.vertices.foreach_get("co", co)
    corners = np.empty(len(mesh.loops), dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", corners)
    normals = np.empty(len(mesh.loops) * 3, dtype=np.float32)
    mesh.corner_normals.foreach_get("vector", normals)
    points, faces, corner_normals, stages = [co.reshape(-1, 3)], [corners.reshape(-1, 3)], [normals.reshape(-1, 3)], [stage]
    base = len(points[0])
    for verts, tris, tube_stage in tubes:
        local = verts @ to_local[:3, :3].T + to_local[:3, 3]
        points.append(local)
        faces.append(tris + base)
        corner_normals.append(_vertex_normals(local, tris)[tris].reshape(-1, 3))
        stages.append(tube_stage)
        base += len(local)
    name = mesh.name
    joined = tag(bpy.data.meshes.new(name + ".joined"))
    joined.from_pydata(np.vstack(points).tolist(), [], np.vstack(faces).tolist())
    joined.polygons.foreach_set("use_smooth", np.ones(len(joined.polygons), dtype=bool))
    joined.update()
    joined.normals_split_custom_set(np.vstack(corner_normals).tolist())
    bpy.data.meshes.remove(mesh)
    joined.name = name
    return joined, np.concatenate(stages).astype(np.float32)


def _middle(ob, mesh) -> np.ndarray:
    """The middle of the bounding box of a mesh, in world space."""
    co = np.empty(len(mesh.vertices) * 3, dtype=np.float64)
    mesh.vertices.foreach_get("co", co)
    m = np.array(ob.matrix_world, dtype=np.float64)
    world = co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
    return (world.min(axis=0) + world.max(axis=0)) / 2


def _carried(ob, mesh, by: np.ndarray) -> None:
    """Moves every vertex of a mesh by `by`, a vector in world space; normals stay as they are."""
    co = np.empty(len(mesh.vertices) * 3, dtype=np.float64)
    mesh.vertices.foreach_get("co", co)
    local = np.linalg.inv(np.array(ob.matrix_world, dtype=np.float64)[:3, :3]) @ by
    mesh.vertices.foreach_set("co", (co.reshape(-1, 3) + local).astype(np.float32).ravel())
    mesh.update()


# ----------------------------------------------------------------------------- build


def _glow_material():
    free_name(bpy.data.materials, MATERIAL, "material")
    mat = tag(bpy.data.materials.new(MATERIAL))
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    colour = (*linear_rgb(GLOW), 1.0)
    bsdf.inputs["Base Color"].default_value = colour
    bsdf.inputs["Emission Color"].default_value = colour
    bsdf.inputs["Emission Strength"].default_value = 0.6
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.45
    return mat


def _write_stages(me, stage_of_vertex: np.ndarray) -> None:
    """The stage of each vertex as U = stage / 6 in the mesh's only UV map."""
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    corners = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", corners)
    uv = np.stack([stage_of_vertex[corners] / (len(NODES) - 1), np.full(len(corners), 0.5)], axis=1)
    me.uv_layers.new(name="arrival").uv.foreach_set("vector", uv.astype(np.float32).ravel())


def build(cfg: dict, cols: Collections) -> list[str]:
    """Makes the cond_* meshes and the cond_node_* locators, and takes the artist's network out of the
    cutaway skin. Returns notes."""
    spec = settings(cfg)
    if spec is None:
        return ["no \"conduction\" in heart.build.json: the conduction network stays in the cutaway skin"]
    ob = cols.export.all_objects.get(spec.skin)
    if ob is None or ob.type != 'MESH':
        _fail(f"the export collection has no mesh {spec.skin!r}")
    notes, skin, material = [], Skin(ob), _glow_material()
    network, masks = _split(spec, skin)
    stages, runs = _stages(spec, skin, masks)

    last = [i for i, p in enumerate(spec.parts) if np.isnan(stages[i][np.unique(skin.tris[masks[i]])]).any()]
    outer = [BVHTree.FromPolygons(s.points.tolist(), s.tris.tolist()) for s in
             (Skin(o) for o in cols.export.all_objects if o.type == 'MESH' and naming.classify(o.data.name) == "outer")]
    # How far the impulse runs in the last part, strands and networks together, sets its pace there.
    reach = max(np.nanmax(runs[i]) for i in last) if last else 0.03
    for i in last:
        stages[i] = spec.parts[i].start + (spec.parts[i].end - spec.parts[i].start) * runs[i] / reach
    feeding = [i for i, p in enumerate(spec.parts) if p.end >= NODES.index("purkinje")]
    lines = [_path_line(p, skin, ~network) for p in spec.paths]
    strands = [(skin.points[~np.isnan(stages[i])], stages[i][~np.isnan(stages[i])]) for i in feeding]
    strands += [(line, _path_stages(p, line)) for p, line in zip(spec.paths, lines) if p.end >= NODES.index("purkinje")]
    nets = _grow(spec, skin, ~network, outer, strands)

    colour = (*linear_rgb(GLOW), 1.0)
    tubes = [(path, _path_tube(path, line), line) for path, line in zip(spec.paths, lines)]
    joining = {}  # part mesh -> strands that join it
    for path, tube, _ in tubes:
        if path.into:
            joining.setdefault(path.into, []).append(tube)
    for i, part in enumerate(spec.parts):
        me = ob.data.copy()
        try:  # stage per vertex of the skin, carried through the cut as an attribute
            me.attributes.new("cardiosim_stage", 'FLOAT', 'POINT').data.foreach_set(
                "value", np.nan_to_num(stages[i][skin.weld]).astype(np.float32))
            mesh = tag(naming.mesh_with_faces(me, masks[i], hold_normals=True))
        finally:
            bpy.data.meshes.remove(me)
        stage = np.empty(len(mesh.vertices), dtype=np.float32)
        mesh.attributes["cardiosim_stage"].data.foreach_get("value", stage)
        mesh.attributes.remove(mesh.attributes["cardiosim_stage"])
        if part.move_to is not None:
            by = part.move_to - _middle(ob, mesh)
            _carried(ob, mesh, by)
            notes.append(f"{part.mesh}: carried {np.linalg.norm(by) * 1000:.1f} mm to {_text(part.move_to)}")
        if part.mesh in joining:
            mesh, stage = _joined(ob, mesh, stage, joining[part.mesh])
        _write_stages(mesh, stage)
        mesh.materials.clear()
        mesh.materials.append(material)
        naming.export_copy(ob, mesh, part.mesh, cols).color = colour

    def add(name, verts, faces, stage):
        free_name(bpy.data.objects, name, "object")
        free_name(bpy.data.meshes, name, "mesh")
        mesh = tag(bpy.data.meshes.new(name))
        mesh.from_pydata(verts.tolist(), [], faces.tolist())
        mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), dtype=bool))
        mesh.update()
        _write_stages(mesh, stage)
        mesh.materials.append(material)
        new = tag(bpy.data.objects.new(name, mesh))
        new.color = colour
        cols.export.objects.link(new)

    for path, (verts, faces, stage), line in tubes:
        length = np.linalg.norm(np.diff(line, axis=0), axis=1).sum() * 1000
        if path.into:
            notes.append(f"{path.into}: a strand of {length:.0f} mm joins it, {len(faces):,} triangles")
        else:
            add(path.mesh, verts, faces, stage)
            notes.append(f"{path.mesh}: {length:.0f} mm, {len(faces):,} triangles")

    for i, net in enumerate(spec.nets):
        branches, stage_at, ends = nets[i]
        verts, faces, stage = _tubes(spec.net, branches, stage_at, reach)
        add(net.mesh, verts, faces, stage)
        length = sum(b.run[-1] - b.run[0] for b in branches)
        notes.append(f"{net.mesh}: {len(branches)} branches over {ends} points, "
                     f"{length * 1000:.0f} mm, {len(faces):,} triangles")

    muscle = tag(naming.mesh_with_faces(ob.data, ~network))
    old, name = ob.data, ob.name
    ob.data = muscle
    bpy.data.meshes.remove(old)
    muscle.name = name
    notes.insert(0, f"conduction: took {int(network.sum()):,} faces out of {name} -> " +
                 ", ".join(f"{p.mesh} {int(masks[i].sum()):,}" for i, p in enumerate(spec.parts)))

    for key, at in locators():
        free_name(bpy.data.objects, LOCATOR + key, "object")
        empty = tag(bpy.data.objects.new(LOCATOR + key, None))
        empty.empty_display_type = 'SPHERE'
        empty.empty_display_size = 0.002
        empty.location = at
        cols.export.objects.link(empty)
    return notes
