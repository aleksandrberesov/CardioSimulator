# pathology-delete

`delete_pathologies.py` removes an **exact, explicitly named** set of rhythms
from a CardioSimulator `Pathologies.zip`.

Where [`dataset-subset`](../dataset-subset/README.md) *samples* a group-balanced
subset statistically, this tool deletes the specific pathology ids you hand it —
nothing more, nothing less. Every matching `<id>.dat` is dropped and
`manifest.txt` is rebuilt without those `pathology:` lines, with the aggregate
`pathologies` / `total_lead_streams` / `total_samples` header counts recomputed.
`groups.txt` and every other entry are copied through byte-for-byte, and entry
names/order are preserved.

Output is UTF-8 **without a BOM** with LF line endings, matching the rest of the
dataset.

## Usage

```sh
# delete two rhythms from the bundled Assets zip (default --in)
python delete_pathologies.py --ids afib,pacemaker

# delete a curated list from a named source into a named output
python delete_pathologies.py --in Pathologies.zip \
    --ids-file drop.txt --out Pathologies.clean.zip

# preview only — write nothing
python delete_pathologies.py --in Pathologies.zip --ids sinus --dry-run
```

With `--out` omitted the output defaults to the input path with a `.pruned`
suffix (`Pathologies.zip` → `Pathologies.pruned.zip`). With `--in` omitted it
defaults to the bundled `src/CardioSimulator.App/Assets/Pathologies.zip`.

> **Plain `Pathologies.zip` only.** An encrypted `*.pak` (CSP2) is not a zip and
> can't be read here — use ContentPacker's `prune` verb for those:
> `ContentPacker prune <in.pak> <out.pak> <ids|@file>`.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--in FILE` | bundled Assets zip | source `Pathologies.zip` |
| `--out FILE` | `<in>.pruned.zip` | destination zip |
| `--ids A,B,C` | — | comma-separated pathology ids to delete |
| `--ids-file FILE` | — | file with one id per line (`#` comments & blanks ok); unioned with `--ids` |
| `--keep` | off | **invert**: keep only the listed ids, delete everything else |
| `--dry-run` | off | print the plan, write nothing |

## Notes

- An id is matched if it exists in the package (as a `pathology:` line or a
  `<id>.dat`). Requested ids that aren't present are reported as a `WARNING` and
  skipped — the run still deletes the ones that do match.
- If nothing matches (all requested ids absent), the tool writes nothing and
  exits non-zero, like the other dataset tools.
- The header counts are recomputed from the surviving `pathology:` lines, so the
  output manifest stays internally consistent.

> ⚠️ **Deleting a rhythm removes its id.** Any Course/Test data (e.g.
> `Courses.zip`) that references a deleted pathology id will no longer resolve
> (it falls back gracefully), and a user's "last selected rhythm" preference for
> a deleted id will reset. See [`pathology-enumerate`](../pathology-enumerate/README.md)
> for the same caveat on id changes.
