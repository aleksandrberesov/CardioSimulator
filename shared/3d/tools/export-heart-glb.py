"""
Exports the Blender master shared/3d/source/heart.blend to shared/3d/heart.glb. Kept so the commands
already in use keep working: it runs the build pipeline in shared/3d/tools/blender/ (rebuild the
export collection from base and source/heart.build.json, check it, export it), the same as
blender/build_heart.py without options. build_heart.py has the other options (review renders, the
platform probe, partial builds, saving the .blend).

    macOS:   /Applications/Blender.app/Contents/MacOS/Blender -b shared/3d/source/heart.blend -P shared/3d/tools/export-heart-glb.py
    Windows: "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" -b shared\\3d\\source\\heart.blend -P shared\\3d\\tools\\export-heart-glb.py

or open heart.blend in Blender and run this file from the Scripting workspace (Text > Open, then
Run Script). Options after `--`:

    --check       run the checks only, write nothing
    --out PATH    write the .glb somewhere else instead of shared/3d/heart.glb

If a check fails, nothing is written (and a command-line run exits with status 1).
"""

import runpy
import sys
from pathlib import Path

import bpy


def _build_script() -> Path:
    candidates = []
    if "__file__" in globals():
        candidates.append(Path(__file__).resolve().parent)
    if bpy.data.filepath:
        candidates.append(Path(bpy.data.filepath).resolve().parent.parent / "tools")
    for folder in candidates:
        if (folder / "blender" / "build_heart.py").is_file():
            return folder / "blender" / "build_heart.py"
    sys.exit("cannot find shared/3d/tools/blender/build_heart.py: open shared/3d/source/heart.blend first")


launcher = runpy.run_path(str(_build_script()), run_name="cardiosim_launcher")
launcher["load_package"]()
from cardiosim_heart import cli  # noqa: E402  (importable once load_package has put it on sys.path)

cli.main(prog="export-heart-glb.py", full=False)
