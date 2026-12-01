#!/usr/bin/env python3
"""Delete specific pathologies (rhythms) from a CardioSimulator Pathologies.zip.

Unlike `dataset-subset/subset_pathologies.py`, which *samples* a group-balanced
subset, this tool removes an **exact, explicitly named** set of rhythms by id.
You hand it a list of pathology ids; every matching `<id>.dat` is dropped and
`manifest.txt` is rebuilt without those `pathology:` lines, with the aggregate
`pathologies` / `total_lead_streams` / `total_samples` header counts recomputed.
`groups.txt` and every other entry are copied through byte-for-byte, and entry
names/order are preserved.

Output text is UTF-8 *without a BOM* (a BOM breaks the app's first-line parse)
with LF line endings, matching the rest of the dataset.

Inputs
  --in        source Pathologies.zip                (default: the repo asset)
  --out       destination zip                       (default: <in stem>.pruned.zip)
  --ids       comma-separated pathology ids to delete
  --ids-file  file with one pathology id per line ('#' comments and blanks ok);
              combined with --ids (union)
  --keep      invert: KEEP only the listed ids and delete everything else
  --dry-run   report what would be deleted, but do not write the zip

Examples
  # delete two rhythms from the bundled asset
  python delete_pathologies.py --ids afib,pacemaker

  # delete a curated list from a named source into a named output
  python delete_pathologies.py --in Pathologies.zip \\
      --ids-file drop.txt --out Pathologies.clean.zip

  # preview only
  python delete_pathologies.py --in Pathologies.zip --ids sinus --dry-run
"""
import argparse
import os
import sys
import zipfile
from collections import OrderedDict

DEFAULT_IN = os.path.normpath(os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "..", "..", "src", "CardioSimulator.App", "Assets", "Pathologies.zip"))


# ── manifest helpers ──────────────────────────────────────────────────────────
def parse_fields(line):
    """Parse a `key:value;key:value` manifest line into an ordered dict."""
    fields = OrderedDict()
    for part in line.split(";"):
        if ":" in part:
            k, v = part.split(":", 1)
            fields[k.strip()] = v.strip()
    return fields


def manifest_ids(text):
    """Return the set of pathology ids declared in a manifest.txt."""
    ids = set()
    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if line.startswith("pathology:") and not line.lstrip().startswith("#"):
            pid = parse_fields(line).get("pathology", "").strip()
            if pid:
                ids.add(pid)
    return ids


def rebuild_manifest(text, delete_ids):
    """Drop the `pathology:` lines whose id is in delete_ids; recompute headers.

    Non-entry lines (version/format header, comments, blanks) are preserved
    verbatim and in place, so the file structure matches the source exactly.
    Returns (new_text, kept_paths, kept_leads, kept_samples).
    """
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out = []
    total_paths = total_leads = total_samples = 0
    for line in lines:
        if line.startswith("pathology:") and not line.lstrip().startswith("#"):
            f = parse_fields(line)
            pid = f.get("pathology", "").strip()
            if pid in delete_ids:
                continue
            total_paths += 1
            total_leads += int(f.get("leads", "0") or 0)
            total_samples += int(f.get("samples", "0") or 0)
        out.append(line)

    def set_header(key, value):
        for i, l in enumerate(out):
            if l.startswith(key + ":") and not l.lstrip().startswith("#"):
                out[i] = f"{key}:{value}"
                return
    set_header("pathologies", total_paths)
    set_header("total_lead_streams", total_leads)
    set_header("total_samples", total_samples)

    text_out = "\n".join(out)
    if not text_out.endswith("\n"):
        text_out += "\n"
    return text_out, total_paths, total_leads, total_samples


def load_ids(args):
    """Union of --ids (comma list) and --ids-file (one per line)."""
    ids = set()
    if args.ids:
        ids.update(s.strip() for s in args.ids.split(",") if s.strip())
    if args.ids_file:
        if not os.path.isfile(args.ids_file):
            print(f"ERROR: --ids-file not found: {args.ids_file}", file=sys.stderr)
            return None
        with open(args.ids_file, "rb") as f:
            for raw in f.read().decode("utf-8", "replace").splitlines():
                s = raw.strip()
                if s and not s.startswith("#"):
                    ids.add(s)
    return ids


# ── main ──────────────────────────────────────────────────────────────────────
def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(
        description="Delete named pathologies (rhythms) from a Pathologies.zip.")
    ap.add_argument("--in", dest="inp", default=DEFAULT_IN, help="source Pathologies.zip")
    ap.add_argument("--out", dest="out",
                    help="destination zip (default: <in stem>.pruned.zip)")
    ap.add_argument("--ids", help="comma-separated pathology ids to delete")
    ap.add_argument("--ids-file", dest="ids_file",
                    help="file with one pathology id per line ('#' comments ok)")
    ap.add_argument("--keep", action="store_true",
                    help="invert: KEEP only the listed ids, delete everything else")
    ap.add_argument("--dry-run", action="store_true",
                    help="report what would be deleted, but do not write the zip")
    args = ap.parse_args(argv)

    if not os.path.isfile(args.inp):
        print(f"ERROR: source zip not found: {args.inp}", file=sys.stderr)
        return 2

    requested = load_ids(args)
    if requested is None:
        return 2
    if not requested:
        print("ERROR: no ids given (use --ids and/or --ids-file)", file=sys.stderr)
        return 2

    out = args.out or (os.path.splitext(args.inp)[0] + ".pruned.zip")
    if not args.dry_run and os.path.abspath(out) == os.path.abspath(args.inp):
        print("ERROR: --out must differ from --in", file=sys.stderr)
        return 2

    # Read every entry up front (preserving names/order) so the output is a
    # faithful copy with only the targeted .dat entries removed.
    with zipfile.ZipFile(args.inp) as zin:
        entries = [(info.filename, zin.read(info.filename)) for info in zin.infolist()]

    manifest_name = next((n for n, _ in entries if os.path.basename(n) == "manifest.txt"), None)
    if manifest_name is None:
        print(f"ERROR: manifest.txt not found in {args.inp}", file=sys.stderr)
        return 2
    manifest_text = dict(entries)[manifest_name].decode("utf-8", "replace")

    # An id is "present" if it appears as a manifest pathology line or a <id>.dat.
    src_ids = manifest_ids(manifest_text)
    present = set(src_ids)
    present |= {os.path.basename(n)[:-4] for n, _ in entries
               if os.path.basename(n).endswith(".dat")}

    # Resolve the actual delete set. --keep inverts: delete everything not listed.
    if args.keep:
        delete_ids = present - requested
    else:
        delete_ids = requested & present

    missing = sorted(requested - present)
    if missing:
        print("WARNING: id(s) not found in package:", ", ".join(missing), file=sys.stderr)

    # ── report ──────────────────────────────────────────────────────────────────
    new_manifest_text, kept_paths, _kl, _ks = rebuild_manifest(manifest_text, delete_ids)

    print(f"Source        : {args.inp}")
    print(f"Output        : {out}")
    print(f"Pathologies   : {len(src_ids)} in source")
    print(f"Deleting      : {len(delete_ids)}"
          + (" (keep-mode)" if args.keep else ""))
    print(f"Remaining     : {kept_paths}")
    if delete_ids:
        preview = ", ".join(sorted(delete_ids)[:12])
        if len(delete_ids) > 12:
            preview += f", … (+{len(delete_ids) - 12} more)"
        print(f"  deleted ids : {preview}")

    if not delete_ids:
        print("Nothing to delete.", file=sys.stderr)
        return 1

    if args.dry_run:
        print(f"\nDry run: would write {out}")
        return 0

    written_dat = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for name, data in entries:
            base = os.path.basename(name)
            if name == manifest_name:
                zout.writestr(name, new_manifest_text.encode("utf-8"))
            elif base.endswith(".dat") and base[:-4] in delete_ids:
                continue  # deleted rhythm
            else:
                zout.writestr(name, data)  # groups.txt, kept .dat, any aux files
                if base.endswith(".dat"):
                    written_dat += 1

    print(f"\nWrote {out} ({os.path.getsize(out):,} bytes): "
          f"{written_dat} pathology .dat file(s) kept.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
