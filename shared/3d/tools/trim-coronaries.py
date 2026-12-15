"""
Applies the "trims" of source/heart.build.json (coronary branches that are too long for the teaching
model) to an already built shared/3d/heart.glb, without Blender.

    py shared/3d/tools/trim-coronaries.py [--glb PATH]

The Blender build (build_heart.py) does the same right after it exports the model, so the two give the
same file; this entry point is for a machine that has no Blender. Running it again changes nothing.
Needs Python 3 with numpy. Afterwards rebuild what is painted on the model's UV atlas: the supply-zone
atlas (make-heart-territories.py) and the infarct maps (make-heart-infarct-maps.py).
"""

import argparse
import json
import sys
from pathlib import Path

MODELS = Path(__file__).resolve().parent.parent
sys.path.append(str(Path(__file__).resolve().parent / "blender"))

from cardiosim_heart import trim  # no Blender needed for this module


def main():
    parser = argparse.ArgumentParser(description="Trims the coronary branches of heart.glb")
    parser.add_argument("--glb", type=Path, default=MODELS / "heart.glb", help="the model to edit in place")
    args = parser.parse_args()
    cfg = json.loads((MODELS / "source" / "heart.build.json").read_text(encoding="utf-8"))
    try:
        notes = trim.apply(cfg, args.glb)
    except trim.TrimError as e:
        sys.exit(f"trim-coronaries.py: {e}")
    print("\n".join(notes) or "heart.build.json has no \"trims\": nothing to do")


if __name__ == "__main__":
    main()
