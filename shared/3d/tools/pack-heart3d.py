"""
Packs the 3D heart set (shared/3d/heart.*) into the encrypted heart3d.pak the apps ship
(asset-spec §12, plan stage 7).

    python shared/3d/tools/pack-heart3d.py                    # -> Data/CurrentPackages/heart3d.pak
    python shared/3d/tools/pack-heart3d.py --output D:\\heart3d.pak
    python shared/3d/tools/pack-heart3d.py --check            # only check the set and list it
    python shared/3d/tools/pack-heart3d.py --zip heart3d.zip  # only the plain ZIP, to encrypt elsewhere

heart.manifest.json says what goes in: itself, the model and every file under "files", all at the root
of the pack. A set that is not whole is refused: a file missing, a heart.* file the manifest does not
name, a broken JSON, or a Git LFS pointer in place of the model.

The encryption is Tools/ContentPacker's, as for the pathology and course packs, so the format cannot
drift from what the apps read. It needs either a prebuilt ContentPacker (the repository root, or
Tools/ContentPacker/bin) or the .NET 8 SDK with the Windows repository checked out in Win/, whose
CardioSimulator.Core holds the cipher.

The pack is written under a temporary name, listed (`verify`) and read back file by file (`cat`), and
only then put in place, so a failed run never leaves a bad pack behind or touches the old one. The plain
ZIP it is made from is deleted. Needs Python 3.9 or later and nothing else.
"""

import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

MODELS = Path(__file__).resolve().parent.parent
REPO = MODELS.parent.parent
PACKER_PROJECT = REPO / "Tools" / "ContentPacker"
CIPHER_PROJECT = REPO / "Win" / "src" / "CardioSimulator.Core" / "CardioSimulator.Core.csproj"
DEFAULT_OUTPUT = REPO / "Data" / "CurrentPackages" / "heart3d.pak"  # outside git, like the other packs
sys.path.append(str(Path(__file__).resolve().parent / "blender"))

from cardiosim_heart import manifest  # no Blender needed for this module

ZIP_TIME = (1980, 1, 1, 0, 0, 0)  # a fixed time, so the same set gives the same ZIP
LFS_POINTER = b"version https://git-lfs"


class PackError(Exception):
    pass


# ----------------------------------------------------------------------------- the set


def set_files(folder: Path) -> list:
    """The names of the set in `folder`, manifest first, after checking that it is whole."""
    path = folder / manifest.NAME
    if not path.is_file():
        raise PackError(f"{path} is missing: build the model first (tools/blender/build_heart.py)")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as e:
        raise PackError(f"{path.name} is not valid UTF-8 JSON: {e}") from None
    files = data.get("files") if isinstance(data, dict) else None
    if not isinstance(files, dict) or data.get("version") != 1 or not isinstance(data.get("model"), str):
        raise PackError(f"{path.name} needs \"version\": 1, \"model\" and \"files\" (asset-spec §10)")

    problems = [f"\"files\" has the key {key!r}, which the viewers do not know"
                for key in files if key not in manifest.FILE_KEYS]
    names = [manifest.NAME, data["model"], *files.values()]
    for name in names:
        if not isinstance(name, str) or not name or name != Path(name.replace("\\", "/")).name:
            problems.append(f"{name!r} is not a plain file name")
        elif not (folder / name).is_file():
            problems.append(f"{name} is named by the manifest but missing")
        else:
            problems += _file_problems(folder / name, is_model=name == data["model"])
    if len(set(map(str, names))) != len(names):
        problems.append("a file is named twice")
    extra = sorted(f.name for f in folder.glob("heart.*") if f.is_file() and f.name not in names)
    if extra:
        problems.append(f"{', '.join(extra)}: in the folder but not in the manifest, so the pack would miss "
                        "it; build the model again, which writes the manifest")
    if problems:
        raise PackError(f"the set in {folder} is not ready to pack:\n  - " + "\n  - ".join(problems))
    return names


def _file_problems(path: Path, is_model: bool) -> list:
    with open(path, "rb") as f:
        head = f.read(64)
    if head.startswith(LFS_POINTER):
        return [f"{path.name} is a Git LFS pointer, not the file itself: run `git lfs pull`"]
    if is_model and (len(head) < 12 or head[:4] != b"glTF" or struct.unpack_from("<I", head, 8)[0] != path.stat().st_size):
        return [f"{path.name} is not a whole binary glTF file"]
    if path.suffix == ".json":
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except ValueError as e:
            return [f"{path.name} is not valid UTF-8 JSON: {e}"]
    return []


def write_zip(folder: Path, names: list, out: Path) -> None:
    """The files at the root of a ZIP. Name order, times and attributes are fixed."""
    with zipfile.ZipFile(out, "w") as z:
        for name in names:
            info = zipfile.ZipInfo(name, ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 0  # the same on every OS
            z.writestr(info, (folder / name).read_bytes(), compresslevel=9)


# ----------------------------------------------------------------------------- ContentPacker


def find_packer(given) -> list:
    """The command that runs ContentPacker: --packer, a prebuilt one, or `dotnet run`."""
    if given:
        if not given.is_file():
            raise PackError(f"no ContentPacker at {given}")
        return [str(given)]
    exe = "ContentPacker.exe" if os.name == "nt" else "ContentPacker"
    built = PACKER_PROJECT / "bin"
    for folder in (REPO, built / "Release" / "net8.0", built / "Debug" / "net8.0", built / "Release" / "net8.0" / "publish"):
        if (folder / exe).is_file():
            return [str(folder / exe)]
    missing = []
    if not shutil.which("dotnet"):
        missing.append("the .NET 8 SDK (`dotnet` is not on PATH)")
    if not CIPHER_PROJECT.is_file():
        missing.append(f"the Windows repository in {REPO / 'Win'} (ContentPacker uses its CardioSimulator.Core)")
    if missing:
        raise PackError("no prebuilt ContentPacker, and building it needs " + " and ".join(missing)
                        + ".\nOn a machine without them, use --zip and run `ContentPacker pack` on the ZIP elsewhere.")
    return ["dotnet", "run", "--project", str(PACKER_PROJECT), "--no-launch-profile", "--"]


def _run(packer: list, *args, quiet: bool = False) -> str:
    """Runs ContentPacker and returns what it printed (nothing when quiet)."""
    done = subprocess.run([*packer, *map(str, args)], stdout=subprocess.DEVNULL if quiet else subprocess.PIPE,
                          stderr=subprocess.PIPE)
    text = (done.stdout or b"").decode("utf-8", "replace")
    if done.returncode != 0:
        detail = (text + done.stderr.decode("utf-8", "replace")).strip()
        raise PackError(f"ContentPacker {args[0]} failed (exit {done.returncode}):\n{detail}")
    return text


def check_pack(packer: list, pack: Path, names: list) -> None:
    """Reads the pack back the way the apps do: it must list exactly `names`, and decrypt each."""
    lines = _run(packer, "verify", pack).splitlines()
    header = next((i for i, line in enumerate(lines) if line.endswith(" entries")), None)  # `dotnet run` may print first
    if header is None:
        raise PackError("ContentPacker verify printed no listing")
    listed = [line.strip() for line in lines[header + 1:] if line.startswith("  ")]
    if sorted(listed) != sorted(names):
        raise PackError(f"the pack lists {', '.join(sorted(listed)) or 'nothing'}; expected {', '.join(sorted(names))}")
    for name in names:
        _run(packer, "cat", pack, name, quiet=True)


def pack(folder: Path, names: list, packer: list, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = out.with_name(out.name + ".partial")
    with tempfile.TemporaryDirectory(prefix="heart3d-") as tmp:
        plain = Path(tmp) / "heart3d.zip"
        write_zip(folder, names, plain)
        try:
            _run(packer, "pack", plain, partial)
            check_pack(packer, partial, names)
            os.replace(partial, out)
        finally:
            if partial.exists():
                partial.unlink()


# ----------------------------------------------------------------------------- command line


def main():
    p = argparse.ArgumentParser(description="Packs shared/3d/heart.* into the encrypted heart3d.pak")
    p.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help=f"the pack to write (default: {DEFAULT_OUTPUT})")
    p.add_argument("--source", type=Path, default=MODELS, help="the folder with the set (default: shared/3d)")
    p.add_argument("--packer", type=Path, help="a ContentPacker executable to use")
    only = p.add_mutually_exclusive_group()
    only.add_argument("--check", action="store_true", help="check the set and list it, write nothing")
    only.add_argument("--zip", type=Path, metavar="PATH", help="write only the plain, unencrypted ZIP")
    args = p.parse_args()
    try:
        names = set_files(args.source)
        total = sum((args.source / n).stat().st_size for n in names)
        print(f"{len(names)} files, {total / 1e6:.1f} MB:")
        for name in names:
            print(f"  {(args.source / name).stat().st_size:>12,}  {name}")
        if args.check:
            print("the set is whole (--check: nothing written)")
            return
        if args.zip:
            args.zip.parent.mkdir(parents=True, exist_ok=True)
            write_zip(args.source, names, args.zip)
            print(f"wrote {args.zip} ({args.zip.stat().st_size / 1e6:.1f} MB). It is NOT encrypted: do not ship it.\n"
                  f"next: ContentPacker pack {args.zip.name} heart3d.pak")
            return
        packer = find_packer(args.packer)
        pack(args.source, names, packer, args.output)
    except PackError as e:
        sys.exit(f"pack-heart3d.py: {e}")
    digest = hashlib.sha256(args.output.read_bytes()).hexdigest()
    print(f"wrote {args.output} ({args.output.stat().st_size / 1e6:.1f} MB, SHA-256 {digest[:16]}...)\n"
          f"checked: it lists these {len(names)} files and each one decrypts")


if __name__ == "__main__":
    main()
