"""Where the asset set lives, and the build parameters in source/heart.build.json.

Paths come from the open .blend, which must be shared/3d/source/heart.blend: that way an installed
copy of the add-on still reads and writes the checkout the file was opened from.
"""

import json
from pathlib import Path

import bpy

CONFIG_NAME = "heart.build.json"
CONFIG_VERSION = 1


class BuildError(Exception):
    """A build or check step failed; the message says what to fix."""


def asset_dir() -> Path:
    """shared/3d, the folder heart.glb and its sidecars live in."""
    if not bpy.data.filepath:
        raise BuildError("no .blend is open: open shared/3d/source/heart.blend first")
    blend = Path(bpy.data.filepath).resolve()
    if blend.parent.name != "source":
        raise BuildError(f"{blend} is not in shared/3d/source/: open shared/3d/source/heart.blend")
    return blend.parent.parent


def source_dir() -> Path:
    return asset_dir() / "source"


def build_dir() -> Path:
    """Build output that is not committed (review renders, the platform probe): shared/3d/build/."""
    return asset_dir() / "build"


def default_glb() -> Path:
    return asset_dir() / "heart.glb"


def load() -> dict:
    """source/heart.build.json as a dict, after a basic sanity check."""
    path = source_dir() / CONFIG_NAME
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise BuildError(f"{path} is missing: it holds the build parameters (see shared/3d/README.md)") from None
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise BuildError(f"{path} is not valid UTF-8 JSON: {e}") from None
    if not isinstance(data, dict) or data.get("version") != CONFIG_VERSION:
        raise BuildError(f"{path}: expected an object with \"version\": {CONFIG_VERSION}")
    return data


def blender_version_note(cfg: dict) -> str | None:
    """A warning when this Blender is not the version the pipeline is pinned to (plan §7, risk 8)."""
    want = str(cfg.get("blender", ""))
    have = f"{bpy.app.version[0]}.{bpy.app.version[1]}"
    if want and want != have:
        return (f"this is Blender {bpy.app.version_string}, the pipeline is pinned to {want} "
                f"(heart.build.json \"blender\"): exports may differ")
    return None
