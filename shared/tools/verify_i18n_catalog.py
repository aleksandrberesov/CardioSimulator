"""Checks the shared UI string catalog in shared/i18n/ and cross-checks shared/content/.

Run after editing any catalog file:  python shared/tools/verify_i18n_catalog.py
Exit code 0 = all invariants hold.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
I18N = ROOT / "shared" / "i18n"
CONTENT = ROOT / "shared" / "content"

BASE = "en"  # fallback table: every key must exist here
COMPLETE_LANGS = ("en", "ru")  # authored/primary languages expected to stay at 100% parity
LANGS = ("en", "ru", "zh", "es", "hi")
PLACEHOLDER = re.compile(r"\{(\d+)(?::[^}]*)?\}")

failures = []
warnings = []


def fail(msg):
    failures.append(msg)
    print(f"  FAIL {msg}")


def warn(msg):
    warnings.append(msg)
    print(f"  WARN {msg}")


def ok(msg):
    print(f"  ok   {msg}")


def load_catalog(tag):
    path = I18N / f"{tag}.json"
    if not path.exists():
        fail(f"missing catalog file: {path.relative_to(ROOT)}")
        return None
    raw = path.read_bytes()
    if raw[:3] == b"\xef\xbb\xbf":
        fail(f"{path.name} has a UTF-8 BOM (must be BOM-less)")
    if b"\r\n" in raw:
        fail(f"{path.name} has CRLF line endings (must be LF)")
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in data.items()):
        fail(f"{path.name} must be a flat string-to-string JSON object")
        return None
    keys = list(data.keys())
    if keys != sorted(keys):
        fail(f"{path.name} keys are not sorted alphabetically")
    return data


def main():
    print("Catalog files:")
    tables = {tag: load_catalog(tag) for tag in LANGS}
    if any(t is None for t in tables.values()):
        print("\nFAILED")
        return 1
    for tag in LANGS:
        ok(f"{tag}.json loaded, {len(tables[tag])} keys")

    base = tables[BASE]

    print("\nFallback integrity:")
    for tag in LANGS:
        if tag == BASE:
            continue
        orphans = sorted(set(tables[tag]) - set(base))
        missing = sorted(set(base) - set(tables[tag]))
        if orphans:
            fail(f"{tag}: {len(orphans)} key(s) absent from {BASE} "
                 f"(typo, or a key added without updating {BASE}): {orphans[:5]}")
        elif tag in COMPLETE_LANGS and missing:
            fail(f"{tag}: missing {len(missing)} key(s) present in {BASE}: {missing[:5]}")
        else:
            ok(f"{tag}: subset of {BASE}"
               + (f" ({len(missing)} key(s) fall back to {BASE})" if missing else " (complete)"))

    print("\nEmpty values:")
    blanks = [(tag, k) for tag in LANGS for k, v in tables[tag].items() if not v.strip()]
    if blanks:
        for tag, k in blanks[:10]:
            fail(f"{tag}[{k}] is empty -- delete the key instead, so it falls back to {BASE}")
    else:
        ok("no empty values")

    print("\nPlaceholders:")
    bad = 0
    for tag in LANGS:
        if tag == BASE:
            continue
        for key, value in tables[tag].items():
            if key not in base:
                continue
            want = set(PLACEHOLDER.findall(base[key]))
            got = set(PLACEHOLDER.findall(value))
            if got != want:
                bad += 1
                fail(f"{tag}[{key}]: placeholders {sorted(got)} != {BASE} {sorted(want)} "
                     f"-- string.Format/format() will throw or drop an argument")
    if not bad:
        ok(f"every translated string has the same {{n}} placeholder set as {BASE}")

    print("\nRhythm group coverage (shared/content/groups.txt -> i18n fallback keys):")
    groups_path = CONTENT / "groups.txt"
    if not groups_path.exists():
        warn("shared/content/groups.txt not found; skipping group coverage check")
    else:
        group_keys = []
        for raw in groups_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if line.startswith("group:"):
                first = line.split(";", 1)[0]
                key = first.split(":", 1)[1].strip()
                if key:
                    group_keys.append(key)
        missing_groups = [g for g in group_keys if f"group_{g}" not in base]
        if missing_groups:
            warn(f"{len(missing_groups)} group(s) in groups.txt have no group_<key> in {BASE}: {missing_groups}")
        else:
            ok(f"all {len(group_keys)} rhythm groups in groups.txt have group_<key> entries in {BASE}")

    print(f"\n{'FAILED' if failures else 'PASSED'}"
          f" -- {len(failures)} failure(s), {len(warnings)} warning(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
