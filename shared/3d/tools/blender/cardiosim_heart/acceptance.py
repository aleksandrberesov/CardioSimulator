"""The acceptance checklist of asset-spec §14, on the built model and on the files beside it.

runtime/package.test.mjs checks the finished set; this says the same before anything is written, so a build
cannot produce a set that will not be accepted. What other modules already refuse is not repeated here: the
codes of the branches (coronaries), the clip (beat, validate), the manifest titles (manifest).

model() looks at the export collection. files() looks at the sidecars; some of them are derived from
heart.glb by scripts that run after the build, so a build only warns about them, and --check refuses.
"""

import json
from pathlib import Path

import bpy
import numpy as np
from mathutils.kdtree import KDTree

from . import manifest
from .conduction import LOCATOR, NODES
from .coronaries import SIDECAR as CORONARIES
from .frame import blender_to_gltf
from .naming import _base_colour_image, classify

ANATOMY, TERRITORIES = "heart.anatomy.json", "heart.territories.json"
SKIN_NAMES = ("heart_real_", "heart_cutaway_", "heart_edu_")  # heart_edu_*: the old name of heart_cutaway_*
PIN_TOLERANCE_M = 0.003       # an anatomy pin lies this close to the skin it is shown on
FRAME_TOLERANCE_M = 0.010     # how far a layer of the heart may reach beyond the outer skin
SCAFFOLD_SIZE_M = (0.05, 2.5)
MIN_LUMINANCE = 0.45          # of the conduction system's base colour: the Windows importer reads nothing else
MAX_CONDUCTION_TRIS = 50_000
ATLAS_SIZES = (2048, 4096)


def _world(ob) -> np.ndarray:
    """World positions of the vertices at rest, in glTF axes."""
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    m = np.array(ob.matrix_world, dtype=np.float64)
    p = co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
    return np.stack(blender_to_gltf(p.T), axis=1)


def _tree(points: np.ndarray) -> KDTree:
    tree = KDTree(len(points))
    for i, p in enumerate(points):
        tree.insert(p, i)
    tree.balance()
    return tree


def _json(path: Path):
    """Strict UTF-8 JSON, or a ValueError."""
    return json.loads(path.read_bytes().decode("utf-8"))


# ----------------------------------------------------------------------------- the model


def _placement(points: dict, roles: dict, anatomy: Path) -> list[str]:
    """§14.2: one frame and scale for every layer, the front to +Z, the base to +Y."""
    errors = []
    skin = np.concatenate([points[n] for n in roles["outer"]])
    low, high = skin.min(axis=0), skin.max(axis=0)
    for name in roles["cutaway"] + roles["coronary"] + roles["conduction"]:
        p = points[name]
        if (p.min(axis=0) < low - FRAME_TOLERANCE_M).any() or (p.max(axis=0) > high + FRAME_TOLERANCE_M).any():
            errors.append(f"{name!r} reaches beyond the outer skin: every layer needs the same scale, centre and orientation")
    for name in roles["leads"] + roles["silhouette"]:
        size = float(np.ptp(points[name], axis=0).max())
        if not SCAFFOLD_SIZE_M[0] <= size <= SCAFFOLD_SIZE_M[1]:
            errors.append(f"{name!r} is {size:.3f} m across: are its units metres?")

    if not anatomy.is_file():
        return errors
    try:
        pins = {a["key"]: (np.array(a["position"], dtype=np.float64), a["skin"]) for a in _json(anatomy)["anchors"]}
    except (ValueError, KeyError, TypeError) as e:
        return errors + [f"{ANATOMY} is not UTF-8 JSON of the form of asset-spec §9.1: {e}"]
    whole = np.concatenate([points[n] for n in roles["outer"] + roles["coronary"]])
    skins = {"whole": [_tree(whole)], "cutaway": []}
    if roles["cutaway"]:
        skins["cutaway"] = [_tree(np.concatenate([points[n] for n in roles["cutaway"]]))]
    skins["both"] = skins["whole"] + skins["cutaway"]
    off = {k: max((t.find(p)[2] for t in skins.get(s, [])), default=0.0) for k, (p, s) in pins.items()}
    far = [f"{k} {d * 1000:.0f} mm" for k, d in off.items() if d > PIN_TOLERANCE_M]
    if far:
        errors.append(f"pins of {ANATOMY} are off the skin they are shown on ({', '.join(far)}): the model is turned, "
                      "moved or reshaped, or the pins belong to another one")
    centre = skin.mean(axis=0)
    apex = pins.get("apex", (None,))[0]
    if apex is not None and not (apex[0] > centre[0] and apex[1] < centre[1] and apex[2] > centre[2]):
        errors.append("the apex must point to the subject's left (+X), down (-Y) and forward (+Z) (asset-spec §4)")
    return errors


def _bright(material) -> str | None:
    """What is wrong with a material of the conduction system (§14.5), or None."""
    tree = material.node_tree if material else None
    bsdf = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if tree else None
    if bsdf is None:
        return "no Principled material"
    r, g, b = bsdf.inputs["Base Color"].default_value[:3]
    if 0.2126 * r + 0.7152 * g + 0.0722 * b <= MIN_LUMINANCE:
        return "its base colour is too dark"
    if not max(bsdf.inputs["Emission Color"].default_value[:3]) * bsdf.inputs["Emission Strength"].default_value > 0:
        return "it has no emission"
    return None


def _uv(ob) -> str | None:
    """What is wrong with the UV map of a skin (§14.7), or None."""
    layers = ob.data.uv_layers
    if len(layers) != 1:
        return f"has {len(layers)} UV maps, every texture needs the same one"
    uv = np.empty(len(ob.data.loops) * 2, dtype=np.float32)
    layers[0].data.foreach_get("uv", uv)
    if uv.min() < -1e-6 or uv.max() > 1 + 1e-6:
        return f"has UVs outside 0..1 ({uv.min():.3f}..{uv.max():.3f})"
    return None


def model(cols, folder: Path) -> list[str]:
    """Errors: where the export collection misses an item of §14."""
    objects = sorted(cols.export.all_objects, key=lambda o: o.name)
    meshes = {ob.name: ob for ob in objects if ob.type == 'MESH'}
    roles = {r: [] for r in ("outer", "cutaway", "coronary", "conduction", "leads", "silhouette")}
    for name, ob in meshes.items():
        roles[classify(ob.data.name)].append(name)
    if not roles["outer"]:
        return []  # nothing to compare with; validate says so
    errors = _placement({n: _world(ob) for n, ob in meshes.items()}, roles, folder / ANATOMY)

    if not roles["cutaway"]:
        errors.append("no cutaway skin: name it `heart_cutaway_*` (asset-spec §4.1)")
    for name in roles["outer"] + roles["cutaway"]:
        if not name.startswith(SKIN_NAMES):
            errors.append(f"skin {name!r} must be named heart_real_* or heart_cutaway_* (asset-spec §4.1)")

    missing = [LOCATOR + k for k in NODES if LOCATOR + k not in {ob.name for ob in objects if ob.type == 'EMPTY'}]
    if missing:
        errors.append(f"conduction locators missing: {', '.join(missing)} (asset-spec §4.2)")
    if not roles["conduction"]:
        errors.append("no conduction system: name its meshes `cond_*` (asset-spec §8)")
    for name in roles["conduction"]:
        if (wrong := _bright(next((s.material for s in meshes[name].material_slots if s.material), None))):
            errors.append(f"{name!r} must be bright: {wrong} (asset-spec §4.1)")
    tris = sum(len(p.vertices) - 2 for n in roles["conduction"] for p in meshes[n].data.polygons)
    if tris > MAX_CONDUCTION_TRIS:
        errors.append(f"the conduction system has {tris:,} triangles, the limit is {MAX_CONDUCTION_TRIS:,}")

    for role, prefix, what in (("leads", "leads_", "lead scheme"), ("silhouette", "scaffold_", "body silhouette")):
        if not roles[role]:
            errors.append(f"no {what}: name its meshes `{prefix}*` (asset-spec §4.1)")
        errors += [f"{n!r} must be named {prefix}* (asset-spec §4.1)" for n in roles[role] if not n.startswith(prefix)]

    for name in roles["outer"] + roles["cutaway"] + roles["coronary"]:
        if (wrong := _uv(meshes[name])):
            errors.append(f"{name!r} {wrong} (asset-spec §13)")
    return errors


# ----------------------------------------------------------------------------- the files beside it


def _image(path: Path, pixels: bool = False):
    """(width, height, RGBA bytes or None) of an image file."""
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        img.colorspace_settings.name = 'Non-Color'  # the stored values, not what they look like
        data = None
        if pixels:
            data = np.empty(img.size[0] * img.size[1] * img.channels, dtype=np.float32)
            img.pixels.foreach_get(data)
            data = np.round(data.reshape(-1, img.channels) * 255).astype(np.int64)
        return img.size[0], img.size[1], data
    finally:
        bpy.data.images.remove(img)


def files(cfg: dict, cols, folder: Path, with_manifest: bool = True) -> list[str]:
    """Where the sidecars in `folder` miss an item of §14. A build leaves the manifest out: it writes that anew."""
    found = []
    known = {manifest.NAME, "heart.glb"} | {n for names in manifest.FILE_KEYS.values() for n in names}
    data = {}
    for path in sorted(folder.glob("heart.*")):
        if not path.is_file():
            continue
        if path.name not in known:
            found.append(f"{path.name} is not a file name of asset-spec §3")
        if path.suffix == ".json":
            try:
                data[path.name] = _json(path)
            except ValueError as e:
                found.append(f"{path.name} is not valid UTF-8 JSON: {e}")
    try:
        if with_manifest and data.get(manifest.NAME) != manifest.build(cfg, folder):
            found.append(f"{manifest.NAME} is missing or does not list this set: build again")
    except manifest.ManifestError:
        pass  # validate reports it

    skin = next((ob for ob in sorted(cols.export.all_objects, key=lambda o: o.name)
                 if ob.type == 'MESH' and classify(ob.data.name) == "outer"), None)
    base = _base_colour_image(skin) if skin else None
    if base is None:
        return found
    size = tuple(base.size)
    if size[0] != size[1] or size[0] not in ATLAS_SIZES:
        found.append(f"the skin's base colour is {size[0]}x{size[1]}, asset-spec §4 asks for 2048² (at most 4096²)")
    for key, script in (("healthy", "make-heart-infarct-maps.py"), ("infarct", "make-heart-infarct-maps.py"),
                        ("mask", "make-heart-infarct-maps.py"), ("territoryAtlas", "make-heart-territories.py")):
        path = next((folder / n for n in manifest.FILE_KEYS[key] if (folder / n).is_file()), None)
        if path is None:
            if key != "mask":  # an optional stand-in (§7)
                found.append(f"no {manifest.FILE_KEYS[key][0]}: run tools/{script}")
            continue
        width, height, pixels = _image(path, pixels=key == "territoryAtlas")
        if (width, height) != size:
            found.append(f"{path.name} is {width}x{height}, the skin's base colour {size[0]}x{size[1]}: run tools/{script}")
        if pixels is not None and isinstance(data.get(TERRITORIES), dict):
            found += _atlas(pixels, data[TERRITORIES], data.get(CORONARIES), path.name)
    return found


def _atlas(pixels: np.ndarray, territories: dict, coronaries, name: str) -> list[str]:
    """§14.8: the atlas holds black and the key colours of heart.territories.json, and nothing else."""
    try:
        zones = {z["code"]: (int(z["keyColor"].lstrip("#"), 16), z["vessel"]) for z in territories["territories"]}
    except (KeyError, TypeError, ValueError, AttributeError):
        return [f"{TERRITORIES} is not of the form of asset-spec §6"]
    found = []
    seen = set(np.unique(pixels[:, 0] << 16 | pixels[:, 1] << 8 | pixels[:, 2]).tolist())
    strange = seen - {0} - {key for key, _ in zones.values()}
    if strange:
        found.append(f"{name} has {len(strange)} colour(s) that no zone has, such as #{min(strange):06X}: blurred borders, "
                     "or another heart.territories.json; run tools/make-heart-territories.py")
    absent = [code for code, (key, _) in zones.items() if key not in seen]
    if absent:
        found.append(f"{name} does not show {', '.join(absent)}: run tools/make-heart-territories.py")
    try:
        codes = {v["code"] for v in coronaries["vessels"]}
    except (KeyError, TypeError):
        return found
    unfed = [f"{code} ({vessel})" for code, (_, vessel) in zones.items() if vessel not in codes]
    if unfed:
        found.append(f"{TERRITORIES}: no such artery in {CORONARIES} for {', '.join(unfed)}")
    return found
