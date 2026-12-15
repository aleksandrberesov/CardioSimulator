"""Command line of build_heart.py and of the older export-heart-glb.py, run inside Blender:

    Blender -b shared/3d/source/heart.blend -P shared/3d/tools/blender/build_heart.py -- [options]

Without options: rebuild the export collection, check it, write shared/3d/heart.glb. A failed check
writes nothing, and a background run exits with status 1.
"""

import argparse
import shutil
import sys
from pathlib import Path

import bpy

from . import config, export, manifest, pipeline, review, validate
from .config import BuildError

PROBE_DIR = "probe"  # build/probe/: heart.glb + copies of the sidecars, a drop-in set for the apps


def _parse(argv, prog: str, full: bool):
    p = argparse.ArgumentParser(prog=prog, description="Build, check and export shared/3d/heart.glb from heart.blend.")
    p.add_argument("--check", action="store_true", help="build and check only, write no .glb")
    p.add_argument("--out", type=Path, help="write the .glb here instead of shared/3d/heart.glb")
    if full:
        p.add_argument("--stage", choices=pipeline.STAGES,
                       help="build up to this stage and stop: no checks, no .glb")
        p.add_argument("--review", action="store_true", help="also render the review views to shared/3d/build/review/")
        p.add_argument("--probe", action="store_true",
                       help=f"add the platform probe layers and write them, with copies of the sidecars, "
                            f"to shared/3d/build/{PROBE_DIR}/ instead of heart.glb")
        p.add_argument("--save", action="store_true",
                       help="save heart.blend afterwards (layout and guides; the export collection is saved empty)")
    return p.parse_args(argv)


def write_manifest(cfg: dict, model: Path) -> Path:
    """heart.manifest.json beside the exported model (manifest.py)."""
    try:
        return manifest.write(cfg, model.parent, model.name)
    except manifest.ManifestError as e:
        raise BuildError(str(e)) from None


def _copy_sidecars(folder: Path) -> None:
    """Copies heart.* sidecars next to a probe model, so viewers that look for them beside the model
    (the preview, the apps) load the probe like the real set."""
    src = config.asset_dir()
    if folder.resolve() == src.resolve():
        return
    for f in sorted(src.glob("heart.*")):
        if f.is_file() and f.name not in ("heart.glb", manifest.NAME):
            shutil.copy2(f, folder / f.name)
            print(f"copied {f.name} to {folder}")


def _run(args) -> None:
    scene = bpy.context.scene
    stage, probe = getattr(args, "stage", None), getattr(args, "probe", False)
    build = pipeline.run(scene, stop_after=stage, with_probe=probe)
    for note in build.notes:
        print(note)

    if stage is None:
        report = validate.check(build.cfg, build.cols, scene)
        print(report.summary())
        if report.errors:
            raise BuildError(f"{len(report.errors)} check(s) failed (listed above), nothing written")
        if args.check:
            print("checks passed (--check: nothing written)")
        else:
            out = args.out.resolve() if args.out else (
                config.build_dir() / PROBE_DIR / "heart.glb" if probe else config.default_glb())
            export.export_glb(build.cols, out, build.cfg)
            print(f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB)")
            if probe:
                _copy_sidecars(out.parent)
            if probe or not args.out:  # a whole set: the model with its sidecars beside it
                print(f"wrote {write_manifest(build.cfg, out)}")
            if not probe and not args.out:
                print("next: node --test \"shared/3d/runtime/*.test.mjs\"\n"
                      "      and, if the realistic skin's UV layout or base colour changed: "
                      "python3 shared/3d/tools/make-heart-infarct-maps.py")
    else:
        print(f"built through stage {stage!r} (no checks, nothing exported)")

    if getattr(args, "review", False):
        for path in review.render_views(build.cols, config.build_dir() / "review"):
            print(f"rendered {path}")
    if getattr(args, "save", False):
        pipeline.save(build.cols, scene)
        print(f"saved {bpy.data.filepath} (export collection left empty)")


def main(prog: str = "build_heart.py", full: bool = True) -> None:
    """full=False offers only --check and --out (the options export-heart-glb.py always had)."""
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = _parse(argv, prog, full)
    try:
        _run(args)
    except BuildError as e:
        print(f"\n{prog}: stopped: {e}", file=sys.stderr)
        if bpy.app.background:
            sys.exit(1)
        raise
