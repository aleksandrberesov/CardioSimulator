"""How the heart moves in the `beat` clip (plan stage 6, asset-spec §4.3): where a point of the heart at rest
goes when the atria, or the ventricles, are fully contracted. Plain numpy, no Blender.

The motion is one field over space. Every mesh of the heart (muscle, cutaway, veins, coro_*, cond_*) takes
its shape keys from it, so what lies together at rest stays together: an artery on the wall it runs on, a
Purkinje fibre on the wall of its chamber.

Ventricular systole, in coordinates about the long axis of the left ventricle ("territories" "axis"):

  * the apex stays where it is and the plane of the valves comes down towards it ("descent_mm"), which
    shortens the ventricles and stretches the atria. The motion fades out over the atria ("reach_mm"), so
    the great vessels stay;
  * the walls of each chamber move towards the middle of its cavity. The motion grows from the middle to the
    inner surface and fades beyond it, faster than it would in a wall of constant thickness: the outer
    surface moves less than the inner one, and the wall gets thicker;
  * the base and the apex turn in opposite directions ("twist_deg").

Atrial systole: the walls of both atria move towards the middle of each, and the ventricles fill a little,
which is their systole the other way round ("filling").

"beat" in source/heart.build.json, points in glTF metres (besides "fps", "cycle_ms" and "phases_ms", which
beat.py reads):

    "ventricles"  {"descent_mm", "reach_mm", "twist_deg": [at the valves, at the apex],
                   "chambers": [{"what", "from", "to", "radius_mm": [at from, at to],
                                "inward_mm": [at from, at to], "wall_fade"}]}
                  a chamber is a line through the middle of its cavity, from the plane of the valves to the
                  apex; "radius_mm" is the size of the cavity and "inward_mm" how far its inner surface moves;
                  beyond that surface the motion fades as distance^-wall_fade: 1 would keep the area of the wall
                  across the axis, and more makes the wall thicker, as it must get when the ventricle shortens
    "atria"       {"filling", "chambers": [{"what", "from", "to", "radius_mm", "inward_mm"}]}
    "fixed"       [{"what", "from", "to", "radius_mm", "fade_mm"}]: what does not move, such as the open ends
                  of the great veins; the motion fades in over "fade_mm" around it
"""

from dataclasses import dataclass

import numpy as np

ATRIAL, VENTRICULAR = "atrial_systole", "ventricular_systole"
KEYS = (ATRIAL, VENTRICULAR)
SHARPNESS = 2          # how sharply the motion of a ventricle's wall turns over at its inner surface
VALVE_BLEND_M = 0.012  # the walls' own motion fades out over this much either side of the valves
APEX_FADE = 0.55       # and from here (valves 0, apex 1) to the apex, which stays; a shorter fade dents the tip
DERIVATIVE_STEP_M = 1e-5


class ContractionError(Exception):
    """heart.build.json "beat" is malformed."""


# ----------------------------------------------------------------------------- heart.build.json


def _fail(text: str):
    raise ContractionError(f"heart.build.json \"beat\": {text}")


def _number(value, where: str, positive: bool = True) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or (positive and not value > 0):
        _fail(f"{where} must be a {'positive ' if positive else ''}number, got {value!r}")
    return float(value)


def _pair(value, where: str, positive: bool = True) -> tuple[float, float]:
    if not isinstance(value, list) or len(value) != 2:
        _fail(f"{where} needs two numbers, got {value!r}")
    return tuple(_number(v, where, positive) for v in value)


def _point(value, where: str) -> np.ndarray:
    if not (isinstance(value, list) and len(value) == 3 and all(isinstance(v, (int, float)) for v in value)):
        _fail(f"{where} needs [x, y, z] in glTF metres, got {value!r}")
    return np.array(value, dtype=np.float64)


def _entries(section: dict, key: str, where: str) -> list:
    entries = section.get(key)
    if not isinstance(entries, list) or not entries or not all(isinstance(e, dict) for e in entries):
        _fail(f"{where} needs a list \"{key}\"")
    for i, e in enumerate(entries):
        if not isinstance(e.get("what"), str):
            _fail(f"{where}.{key}[{i}] needs \"what\": which part of the heart it is")
    return entries


# ----------------------------------------------------------------------------- the field


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


@dataclass
class Line:
    """A line from a to b with a size at either end."""
    a: np.ndarray
    b: np.ndarray
    radius: tuple[float, float]
    inward: tuple[float, float] = (0.0, 0.0)
    fade: float = 1.0

    def along(self, P: np.ndarray) -> np.ndarray:
        """0 at a .. 1 at b, the place on the line nearest to each point."""
        ab = self.b - self.a
        return np.clip((P - self.a) @ ab / max(float(ab @ ab), 1e-12), 0.0, 1.0)

    def offset(self, P: np.ndarray) -> np.ndarray:
        """From the nearest place on the line to each point."""
        return P - self.a - self.along(P)[:, None] * (self.b - self.a)


def _ventricle(e: dict, where: str) -> Line:
    r, d = _pair(e.get("radius_mm"), f"{where}.radius_mm"), _pair(e.get("inward_mm"), f"{where}.inward_mm")
    return Line(_point(e.get("from"), f"{where}.from"), _point(e.get("to"), f"{where}.to"),
                (r[0] / 1000, r[1] / 1000), (d[0] / 1000, d[1] / 1000),
                _number(e.get("wall_fade"), f"{where}.wall_fade"))


def _atrium(e: dict, where: str) -> Line:
    r = _number(e.get("radius_mm"), f"{where}.radius_mm") / 1000
    d = _number(e.get("inward_mm"), f"{where}.inward_mm") / 1000
    return Line(_point(e.get("from"), f"{where}.from"), _point(e.get("to"), f"{where}.to"), (r, r), (d, d))


class Contraction:
    """The displacement field, from the "beat" and "territories" of heart.build.json."""

    def __init__(self, cfg: dict):
        beat = cfg.get("beat")
        v, a = (beat or {}).get("ventricles"), (beat or {}).get("atria")
        if not isinstance(v, dict) or not isinstance(a, dict):
            _fail("needs \"ventricles\" and \"atria\"")
        zones = cfg.get("territories") or {}
        axis = zones.get("axis") or {}
        self.base = _point(axis.get("base"), "territories.axis.base")
        along = _point(axis.get("apex"), "territories.axis.apex") - self.base
        self.length = float(np.linalg.norm(along))
        self.u = along / self.length

        # The plane of the valves, through the groove between atria and ventricles: height along the axis
        # as a linear function of the place across it.
        groove = np.array([_point(p, "territories.av_groove") for p in zones.get("av_groove") or []])
        if len(groove) < 4:
            _fail("needs \"av_groove\" in \"territories\"")
        rel = groove - self.base
        height = rel @ self.u
        across = np.c_[rel - height[:, None] * self.u, np.ones(len(rel))]
        self.valves = np.linalg.lstsq(across, height, rcond=None)[0]

        self.descent = _number(v.get("descent_mm"), "ventricles.descent_mm") / 1000
        self.reach = _number(v.get("reach_mm"), "ventricles.reach_mm") / 1000
        self.twist = np.radians(_pair(v.get("twist_deg"), "ventricles.twist_deg", positive=False))
        self.ventricles = [_ventricle(e, f"ventricles.chambers[{i}]")
                           for i, e in enumerate(_entries(v, "chambers", "ventricles"))]
        self.filling = _number(a.get("filling"), "atria.filling", positive=False)
        self.atria = [_atrium(e, f"atria.chambers[{i}]") for i, e in enumerate(_entries(a, "chambers", "atria"))]
        self.fixed = []
        for i, e in enumerate(beat.get("fixed") or []):
            where = f"fixed[{i}]"
            r = _number(e.get("radius_mm"), f"{where}.radius_mm") / 1000
            fade = _number(e.get("fade_mm"), f"{where}.fade_mm") / 1000
            self.fixed.append(Line(_point(e.get("from"), f"{where}.from"), _point(e.get("to"), f"{where}.to"), (r, r + fade)))

    def below_valves(self, P: np.ndarray) -> np.ndarray:
        """Metres from the plane of the valves towards the apex, along the axis; negative in the atria."""
        rel = P - self.base
        height = rel @ self.u
        return height - np.c_[rel - height[:, None] * self.u, np.ones(len(P))] @ self.valves

    def _free(self, P: np.ndarray) -> np.ndarray:
        """1 where the heart may move, 0 at what is fixed."""
        out = np.ones(len(P))
        for line in self.fixed:
            out *= smoothstep(*line.radius, np.linalg.norm(line.offset(P), axis=1))
        return out

    def _ventricular(self, P: np.ndarray) -> np.ndarray:
        rel = P - self.base
        height = rel @ self.u
        below = self.below_valves(P)
        apex = self.length - (height - below)  # how far below the valves the apex is, measured at this place
        # 1 at the valves, level there, and fading early enough for the side walls not to bulge over the apex
        left = np.clip(1 - below / apex, 0.0, 1.0)
        down = np.where(below > 0, left ** 3 * (4 - 3 * left), smoothstep(-self.reach, 0.0, below))
        out = (self.descent * down)[:, None] * self.u

        valves = smoothstep(-VALVE_BLEND_M, VALVE_BLEND_M, below)
        walls = valves * (1 - smoothstep(APEX_FADE, 1.0, below / apex))
        n = SHARPNESS
        for line in self.ventricles:
            # Across the axis only: the place in the middle of the cavity at the height of the point.
            ab = line.b - line.a
            t = np.clip((height - (line.a - self.base) @ self.u) / (ab @ self.u), 0.0, 1.0)
            off = P - line.a - t[:, None] * ab
            off -= (off @ self.u)[:, None] * self.u
            radius = line.radius[0] + (line.radius[1] - line.radius[0]) * t
            inward = line.inward[0] + (line.inward[1] - line.inward[0]) * t
            s = np.linalg.norm(off, axis=1) / radius
            pull = 2 ** (1 / n) / (1 + s ** (n * (1 + line.fade))) ** (1 / n)  # x s: 1 at the inner surface, s = 1
            out -= (inward / radius * pull * walls)[:, None] * off

        turn = self.twist[0] + (self.twist[1] - self.twist[0]) * smoothstep(0.0, 1.0, below / apex)
        out += (turn * valves)[:, None] * np.cross(self.u, rel)
        return out

    def _atrial(self, P: np.ndarray) -> np.ndarray:
        out = -self.filling * self._ventricular(P)
        for line in self.atria:
            off = line.offset(P)
            s2 = (off ** 2).sum(axis=1) / line.radius[0] ** 2
            out -= (line.inward[0] / line.radius[0] * np.exp((1 - s2) / 2))[:, None] * off
        return out

    def displacement(self, key: str, P: np.ndarray) -> np.ndarray:
        """How far each of the points P (n, 3), in glTF metres, has moved when `key` is at its peak."""
        P = np.asarray(P, dtype=np.float64)
        move = {ATRIAL: self._atrial, VENTRICULAR: self._ventricular}[key](P)
        return move * self._free(P)[:, None]

    def gradient(self, key: str, P: np.ndarray) -> np.ndarray:
        """The 3x3 derivative of the moved place by the place at rest, for each point."""
        P = np.asarray(P, dtype=np.float64)
        out = np.empty((len(P), 3, 3))
        for j in range(3):
            step = np.zeros(3)
            step[j] = DERIVATIVE_STEP_M
            out[:, :, j] = (self.displacement(key, P + step) - self.displacement(key, P - step)) / (2 * DERIVATIVE_STEP_M)
            out[:, j, j] += 1.0
        return out
