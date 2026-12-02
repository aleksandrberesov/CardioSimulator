"""
Builds shared/3d/heart.glb from the Blender master shared/3d/source/heart.blend (plan:
Docs/plans/2026-12-3d-heart-asset-spec-conformity.md). Run it with Blender 5.3:

    macOS:   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup shared/3d/source/heart.blend -P shared/3d/tools/blender/build_heart.py
    Windows: "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" -b --factory-startup shared\\3d\\source\\heart.blend -P shared\\3d\\tools\\blender\\build_heart.py

It rebuilds the `export` collection of heart.blend from the artist's meshes (`base`), the helper
objects in `guides` and source/heart.build.json, checks it against Docs/asset-spec-3d-heart.md, and
writes heart.glb. A failed check writes nothing and exits with status 1. Options go after `--`:

    --check       build and check only, write no .glb
    --out PATH    write the .glb here instead of shared/3d/heart.glb
    --stage S     build up to stage S and stop (no checks, no .glb)
    --review      also render front/back/left/cutaway views to shared/3d/build/review/
    --probe       write the platform trial model shared/3d/build/probe/heart.probe.glb instead
    --save        save heart.blend afterwards, with the export collection empty

In Blender, with heart.blend open: Text > Open this file in the Scripting workspace and Run Script.
That adds a CardioSim tab with the same steps as buttons to the 3D view's sidebar (press N).
"""

import sys
from pathlib import Path

import bpy

PACKAGE = "cardiosim_heart"


def package_dir() -> Path:
    """shared/3d/tools/blender: next to this file, or found from heart.blend when this script was
    pasted into a Text block instead of opened from disk."""
    candidates = []
    if "__file__" in globals():
        candidates.append(Path(__file__).resolve().parent)
    if bpy.data.filepath:
        candidates.append(Path(bpy.data.filepath).resolve().parent.parent / "tools" / "blender")
    for folder in candidates:
        if (folder / PACKAGE / "__init__.py").is_file():
            return folder
    sys.exit(f"cannot find shared/3d/tools/blender/{PACKAGE}: open shared/3d/source/heart.blend first")


def load_package():
    """Imports cardiosim_heart afresh: a copy imported earlier in this Blender session is unregistered
    and dropped, so edits to the package apply when the script runs again."""
    old = sys.modules.get(PACKAGE)
    if old is not None:
        try:
            old.unregister()
        except Exception:  # it was imported but never registered
            pass
    for name in [n for n in sys.modules if n == PACKAGE or n.startswith(PACKAGE + ".")]:
        del sys.modules[name]
    folder = str(package_dir())
    if folder not in sys.path:
        sys.path.insert(0, folder)
    import cardiosim_heart
    return cardiosim_heart


def main():
    pkg = load_package()
    if bpy.app.background or "--" in sys.argv:
        from cardiosim_heart import cli
        cli.main(prog="build_heart.py")
    else:
        pkg.register()
        print("CardioSim: the CardioSim tab is now in the 3D view's sidebar (press N)")


if __name__ == "__main__":
    main()
