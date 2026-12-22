"""heart.manifest.json, the entry point of the asset set (asset-spec §10), written by the build next to
the exported model.

Titles and the default view come from "manifest" in source/heart.build.json. `files` names every file
of the set found beside the model, under the keys the viewers know (MANIFEST_FILE_KEYS in
runtime/cardiosim3d.js), so a viewer need not guess extensions and the packer (plan stage 7) knows
what belongs in the package. The output depends only on its inputs, so rebuilding does not change it.

No bpy here: the module also works from plain Python.
"""

import json
from pathlib import Path

NAME = "heart.manifest.json"
# key -> conventional names, in the order tried; keep in step with MANIFEST_FILE_KEYS in the runtime
FILE_KEYS = {
    "anatomy": ("heart.anatomy.json",),
    "conduction": ("heart.conduction.json",),
    "hotspots": ("heart.hotspots.json",),
    "healthy": ("heart.healthy.jpg", "heart.healthy.jpeg", "heart.healthy.png"),
    "infarct": ("heart.infarct.jpg", "heart.infarct.jpeg", "heart.infarct.png"),
    "mask": ("heart.mask.png",),
    "territoryAtlas": ("heart.territories.png",),
    "territories": ("heart.territories.json",),
    "coronaries": ("heart.coronaries.json",),
    "ecg": ("heart.ecg.json",),
    "hypertrophy": ("heart.hypertrophy.json",),
    "layers": ("heart.layers.json",),
    "strings": ("heart.strings.json",),
}
VIEWS = ("anterior", "posterior", "left", "right", "superior", "inferior", "leads")


class ManifestError(ValueError):
    pass


def settings(cfg: dict) -> tuple[str, str, str]:
    """(titleRu, titleEn, defaultView) from heart.build.json "manifest", checked."""
    meta = cfg.get("manifest") or {}
    title_ru, title_en = meta.get("titleRu"), meta.get("titleEn")
    view = meta.get("defaultView", "anterior")
    if not (isinstance(title_ru, str) and title_ru.strip() and isinstance(title_en, str) and title_en.strip()):
        raise ManifestError("heart.build.json \"manifest\" needs titleRu and titleEn")
    if view not in VIEWS:
        raise ManifestError(f"heart.build.json \"manifest\": defaultView must be one of {', '.join(VIEWS)}")
    return title_ru, title_en, view


def build(cfg: dict, folder: Path, model: str = "heart.glb") -> dict:
    """The manifest for the set in `folder` whose model is `model`."""
    title_ru, title_en, view = settings(cfg)
    files = {}
    for key, names in FILE_KEYS.items():
        found = next((n for n in names if (folder / n).is_file()), None)
        if found:
            files[key] = found
    return {"version": 1, "titleRu": title_ru, "titleEn": title_en, "model": model,
            "defaultView": view, "files": files}


def write(cfg: dict, folder: Path, model: str = "heart.glb") -> Path:
    path = folder / NAME
    text = json.dumps(build(cfg, folder, model), ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8")
    return path
