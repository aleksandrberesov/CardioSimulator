# ECG Data Structure (canonical)

The rhythm ("pathology") dataset format, as the shipping code actually reads and writes it. This is
the cross-platform reference for `Win/`, `Android/` and `Mac/`; the per-platform copies under
`<platform>/docs/data-structure.md` describe the same format from that platform's point of view, and
`Docs/data-structure.ru.md` is an older Russian translation that predates most of what is below.

The format is defined by two mirrored implementations, which are the ground truth if this document
and the code ever disagree:

| Platform | Parser |
|----------|--------|
| Windows / Mac | `Win/src/CardioSimulator.Core/Domain/PathologyParser.cs` |
| Android | `Android/app/src/main/java/com/example/cardiosimulator/domain/PathologyParser.kt` |

---

## 1. Shapes a dataset can take

The same logical dataset appears in three containers:

| Shape | What it is | Used for |
|-------|------------|----------|
| Loose directory | `manifest.txt` + `groups.txt` + one `<id>.dat` per rhythm, plain UTF-8 text | authoring, the master dataset, Python tooling |
| Plaintext ZIP | the same files, flat, DEFLATE (`Pathologies.zip`) | legacy distribution, small curated sets |
| Encrypted pack | `*.pak` — a ZIP encrypted with `ContentCrypto`, waveforms compiled to `CSD1` binary | what ships to students (§6) |

Every rhythm is one `<id>.dat` holding all of its leads. There are no part/series references, no
per-record calibration and no cross-file dependencies: a rhythm can be copied between datasets by
copying its `.dat` and its manifest line.

Current packs (`Data/CurrentPackages`): 45,157 rhythms in `Pathologies-All.pak`, with
495 / 4,991 / 9,986 / 29,958-rhythm subsets built from the same master.

---

## 2. `manifest.txt`

Dataset metadata plus one line per rhythm. Read it first: it validates the dataset and gives a full
table of contents without touching a single `.dat`. `key:value` per line; a blank line separates the
header from the rhythm index.

### 2.1 Header keys

| Key | Example | Notes |
|-----|---------|-------|
| `version` | `1.0` | **Required.** Data-format version. Both parsers *reject* a dataset whose value is not `1.0`. Not to be confused with the per-rhythm `revision` (§5). |
| `baseline` | `1024` | **Required.** Isoelectric ADC value. Non-integer or missing is a parse error. |
| `lead_order` | `I,II,III,aVR,aVL,aVF,V1,V2,V3,V4,V5,V6` | **Required.** Canonical lead order; unknown tokens are skipped. |
| `pathologies` | `45157` | Count of rhythm lines. Informational; regenerated on save. |
| `total_lead_streams`, `total_samples` | — | Informational aggregates, written and recomputed by the Python tools when a master carries them. Ignored by both parsers. |
| `created`, `format`, `encoding`, `line_endings`, `source`, `skipped_*` | — | Legacy provenance fields written by the original `build_pathologies.py`. Ignored by both parsers; harmless if present. |

The current shipping packs carry exactly four header keys:

```
version:1.0
baseline:1024
lead_order:I,II,III,aVR,aVL,aVF,V1,V2,V3,V4,V5,V6
pathologies:45157
```

### 2.2 Rhythm index

One line per rhythm, `;`-separated fields, `pathology:` first:

```
pathology:<id>;leads:<n>;title:<en>[;number:<int>][;name:<ru>][;group:<key>][;clinical_case:<csv>][;acronym:<csv>][;verify:<token>][;revision:<hex>]
```

```
pathology:ecg00010;leads:12;title:Asystole aVF PW3;number:10;group:arrhythmia;revision:6bea6a
pathology:ecg00013;leads:12;title:AV nodal reentrant tachycardia;number:13;group:arrhythmia;acronym:AVNRT;revision:6b31cb
```

| Field | Meaning |
|-------|---------|
| `pathology` | Stable rhythm id, also the `.dat` basename. **Never changes** once published. |
| `leads` | Number of lead blocks in the `.dat`. |
| `title` | English display name. |
| `number` | Optional 1-based clinical-case number (`enumerate_pathologies.py`). |
| `name` | Optional Russian display name; when absent it is resolved from `acronym`/`title` via the taxonomy. |
| `group` | Optional group key from `groups.txt` (§4). |
| `clinical_case` | Optional `key=value` CSV, e.g. `age=48,gender=Female,title=Sinus Rhythm`. Its presence marks a *clinical* rhythm. |
| `acronym` | Optional comma-separated taxonomy codes (`SB`, `LVH`, `MI_ANT`, …); the first is the primary diagnosis and drives group filing. |
| `verify` | Optional doctor-verification status: `verified` / `review` / `unchecked` (aliases `in_review`, `inreview`, `not_checked`, `unverified`). Unset means *verified* for an academic rhythm and *unchecked* for a clinical one. |
| `revision` | Optional short content id for this rhythm's current version — see §5. |
| `samples` | Legacy per-line total, written by some Python builders. Ignored by both parsers. |

Order is not significant to parsers, but both serializers emit the order above, so keeping it makes
diffs readable.

---

## 3. `<id>.dat` — text form

Plain UTF-8 (a BOM is tolerated on read, never written), LF endings, `key:value` per line. A blank
line separates the header block from each lead block.

### 3.1 Grammar

```
<file>       ::= <header> <blank> ( <lead-block> <blank> )+
<header>     ::= "pathology:" <id> NL "title:" <text> NL [ <header-field> NL ]*
<lead-block> ::= "lead:" <lead> NL "count:" <int> NL "points:" <int>(,<int>)* NL
                 [ "elements:" <element>(,<element>)* NL ]
<lead>       ::= "I" | "II" | "III" | "aVR" | "aVL" | "aVF"
               | "V1" | "V2" | "V3" | "V4" | "V5" | "V6"
NL           ::= "\n"
```

### 3.2 Header fields

| Key | Type | Meaning |
|-----|------|---------|
| `pathology` | string | **Required.** Rhythm id; must match the filename. |
| `title` | string | English display name. |
| `number` | int | Optional clinical-case number. |
| `name` | string | Russian display name (may be empty). |
| `group` | string | Optional group key (§4). |
| `acronym` | csv | Optional taxonomy codes; first = primary diagnosis. |
| `clinical_case` | csv | Optional `key=value` patient parameters. |
| `verify` | token | Optional verification status (tokens as in §2.2). |
| `description` | string | Optional free text; literal newlines are escaped as `\n`. |
| `leads` | int | Number of lead blocks that follow (written for convenience; the parsers count blocks). |
| `markers` | csv | Optional significant points, `index:TYPE` pairs (§3.5). |
| `tips` | string | Optional authored annotation overlays (§3.6). |
| `tip_notes` | string | Optional authored comments, `~`-separated, percent-escaped. |
| `revision` | string | Optional content id for this rhythm's version (§5). |

Both parsers build the header as a `key → value` map and then read only the keys they know, so an
**unknown key is ignored, never an error**. The flip side: a key a parser does not know is *dropped*
when it re-serializes the rhythm (§7).

### 3.3 Lead blocks

| Key | Type | Meaning |
|-----|------|---------|
| `lead` | string | Lead identifier from the 12-lead vocabulary. |
| `count` | int | Number of samples on the `points:` line. A mismatch with the actual count is a parse error. |
| `points` | ints | Comma-separated raw ADC samples, no whitespace. |
| `elements` | csv | Optional placed-element annotations, `Type:start:length:ampMv` (Windows only; Android ignores the key). |

`elements` types: `Baseline`, `PWave`, `QrsComplex`, `TWave`, `StSegment`. `start`/`length` are
sample indices, `ampMv` is an invariant-culture float in millivolts. The samples stay the render
source of truth — an element records only what was generated and where.

A lead whose block is absent is simply missing (e.g. `emd` ships 6 limb leads and no V1–V6); no
placeholder block is written.

### 3.4 Sample values

- Signed integers; in practice all fit `int16` (required by the binary form, §4).
- Baseline (isoelectric line): `1024` ADC counts, i.e. 1024 counts per mV.
- Sampling rate is **not** stored: consumers treat the array as a uniform series at the playback
  engine's own rate.

### 3.5 Markers (significant points)

`markers:<index>:<TYPE>,…` — landmarks shared by all leads of the rhythm, drawn by the renderer.
`index` is a 0-based sample index. `TYPE` is one of `P_START`, `P_PEAK`, `P_END`, `QRS_START`,
`Q_PEAK`, `R_PEAK`, `S_PEAK`, `J_POINT`, `QRS_END`, `T_START`, `T_PEAK`, `T_END`. Tokens with a bad
shape, a non-integer index or an unknown type are skipped rather than failing the file.

```
markers:120:P_START,145:P_PEAK,160:P_END,210:QRS_START,225:R_PEAK
```

### 3.6 Tips (authored overlays)

One `tips:` line holds every overlay: overlays separated by `~`, fields inside an overlay by `|`:

```
Kind|EndCap|Lead|Text|s:a;s:a;…[|#RRGGBB]
```

`Kind` ∈ `Arrow`, `LeadArea`, `GraphArea`, `FreeformArea`, `EcgPart`, `VerticalLines`,
`HorizontalLines`, `Label`, `Points`. `EndCap` ∈ `Plain`, `Dots`, `Arrows`. `Lead` is a lead token or
empty (whole-graph). `Text` is percent-escaped (`%`, `|`, `~`, CR, LF) so it can never collide with a
delimiter or break the single line. Points are `sample:adc` pairs joined by `;`, in ECG data space.
The sixth field is optional and written only when the author picked a marker colour; without it (or
when it is not `#RRGGBB`) the element is drawn in its group's default colour: captions (`Arrow`,
`Label`) blue `#1565C0`, guide lines (`VerticalLines`, `HorizontalLines`) crimson `#C2185B`, all other
kinds (highlights) orange `#EF6C00`. Readers that know only five fields ignore it.
Malformed overlays and points are skipped.

### 3.7 Example

```
pathology:ecg00100
title:Sinus Rhythm
number:100
name:Синусовый ритм
group:sinus
acronym:SR
clinical_case:age=48,gender=Female,title=Sinus Rhythm
leads:12
markers:120:P_START,145:P_PEAK,160:P_END
revision:34d969

lead:I
count:2262
points:1024,1024,1023,1022,...,1024

lead:II
count:2782
points:1024,1024,1024,1024,...,1024

... (10 more lead blocks)
```

---

## 4. `<id>.dat` — `CSD1` delta-binary form

Inside a pack, a `.dat` is normally stored as a compact binary blob instead of the decimal text: the
waveform dominates the file, and 16-bit deltas zip far smaller (≈27 % on the arrhythmia corpus,
≈64 % on the smooth built-in library). Loose files on disk stay text for editing.

```
[4]      magic 'C','S','D','1'
string   header text block (exactly the text header of §3.2, LF-terminated lines)
int32    lead count N
N ×      { uint8 lead index; string elements text (nullable); int32 sampleCount;
           int16[sampleCount] delta samples }
```

- A `string` is an `int32` byte length (`-1` = null) followed by that many UTF-8 bytes; integers are
  little-endian.
- Samples are deltas from the previous sample, starting at 0. Reconstruction relies on two's-complement
  wrap-around, so every sample that itself fits `int16` decodes exactly.
- `uint8 lead index` is the ordinal in the canonical lead order of §3.1.
- All metadata is carried by the **same text header encoding**, so text and binary round-trip
  identically and a new header field needs no binary format change.
- There is no version field inside: the 4-byte magic is the discriminator (an incompatible framing
  change would become `CSD2`).
- A record whose samples fall outside `int16` cannot be delta-encoded and stays text. Readers
  auto-detect per entry by the magic, so a pack may legitimately mix text and binary `.dat`.

---

## 5. `revision` — per-rhythm content id

The optional `revision:` field gives each rhythm a short id for its **current content**, so two
builds of a dataset can be compared rhythm by rhythm to see which waveforms actually changed. It
lives in two places, always with the same value: the rhythm's manifest line (§2.2) and its `.dat`
header (§3.2).

```
revision:6bea6a
```

- **Value.** First 6 hex characters of SHA-256 over the rhythm's own bytes with the `revision:` line
  itself removed. Recomputing is idempotent — stamping an already-stamped rhythm yields the same
  value — while any edit to that rhythm (a header field or a single sample) yields a new one.
- **Scope.** A revision identifies a version of **one** rhythm and is only meaningful read together
  with the `pathology:` id, which never changes. Six characters are deliberately short and do collide
  between *different* rhythms (~62 such pairs across the 45k-rhythm dataset); for the same rhythm
  across versions a collision is ~1 in 16.7 M per edit. `--length` can widen it (8 → ~21 % chance of
  one colliding pair dataset-wide, 12 → effectively none), and a longer value shares the shorter
  one's prefix.
- **Same rhythm, every pack.** Because the value depends on content alone, a rhythm carries the same
  revision in every pack built from one master — verified on the current packs.
- **Written by** `ContentPacker stamp-revisions <in.pak> <out.pak> [--length 6] [--value V | --map F]
  [--report F] [--dry-run]`, or `Tools/stamp-pack-revisions.ps1` for a whole directory of packs. Only
  the manifest text and each `.dat`'s length-prefixed header are rewritten; waveform bytes are copied
  untouched, so stamping can never alter a signal. Each run also writes a per-rhythm
  `*.revisions.tsv` report (`id`, `old_revision`, `new_revision`, `status`).
- **Not yet a parser field.** Both parsers currently ignore the key, so a stamped dataset loads
  exactly like an unstamped one — and any step that re-serializes a rhythm drops it (§7). Stamp
  **last**, and re-stamp after any rebuild, until the parsers carry the field themselves.

---

## 6. `groups.txt`

The catalog behind the `group:` field and the rhythm-list group filter. Bundled with the dataset and
read by the app, so group names need no app release.

```
version:1.0
groups:14

# Format: group:<key>;<lang>:<name>;...   (lang tags: ru, en, zh, es)
group:sinus;ru:Синусовый;en:Sinus;zh:窦性;es:Sinusal
group:arrhythmia;ru:Нарушения ритма;en:Rhythm disturbances;…
```

Lines are in display order. Current keys: `sinus`, `arrhythmia`, `conduction`, `hypertrophy`,
`ischemia`, `infarction`, `electrolyte`, `syndromes`, `pacemaker`, `special`, `pediatric`, `newborn`,
`pregnant`, `clinical`. A `group:` value in a dataset must exist here.

---

## 7. Encrypted pack (`*.pak`)

A pack is a flat ZIP (`manifest.txt`, `groups.txt`, `<id>.dat` at the root) encrypted with
`ContentCrypto`; plaintext is never written to disk. Course packs use the same container but keep a
directory tree.

- **`CSP2`** (current) decrypts in 64 KiB chunks on demand, so a multi-GB pack costs only the ZIP
  central directory plus a small chunk cache, with no 2 GB ceiling. Corruption therefore surfaces on
  the failing read, not at open.
- **`CSP1`** (legacy) cannot be decrypted piecewise and stays resident; it exists so packs already in
  the field keep working. Migrate with `ContentPacker repack`.
- Entry order is cosmetic — everything is looked up by name.

Recommended read order for any consumer: open the container → read `manifest.txt` → check `version` →
build the id → file index → read `groups.txt` → read individual `.dat` lazily.

---

## 8. Parser tolerance rules

These are the invariants that make the format extensible; both platforms implement them:

1. **Unknown keys are ignored on read** — in the manifest header, a manifest line, a `.dat` header or
   a lead block. Adding a field never breaks an older build.
2. **Unknown keys are dropped on write.** Anything that parses a rhythm and serializes it again keeps
   only the fields it knows: `ContentPacker binarize`, `pack`, `apply-acronyms`, and saving a rhythm
   in the constructor. Byte-copy operations keep everything: `pack-dir` (already-binary `.dat`),
   `prune`, `add`, `stamp-revisions`, and the Python subsetter (which preserves manifest lines
   verbatim).
3. **Required keys are enforced**: manifest `version` (must equal `1.0`), `baseline`, `lead_order`;
   `.dat` `pathology`, and per lead `lead` / `count` / `points` with `count` matching.
4. **Malformed optional values are skipped, not fatal** — markers, elements, tips, acronyms.
5. **UTF-8, LF, no BOM on write**; a BOM is tolerated on read. Decimal values use invariant culture.

Field support differs slightly between platforms today:

| Field | Windows / Mac | Android |
|-------|---------------|---------|
| `verify` (manifest + `.dat`) | read + written | ignored |
| `description` on a manifest line | ignored (read from the `.dat`) | read |
| `elements` (lead block) | read + written | ignored |
| `revision` | ignored (stamped by the tool) | ignored |

---

## 9. Tooling map

Everything lives in `Tools/` (see each folder's README for detail):

| Task | Tool |
|------|------|
| Build the shipping packs from a master directory | `build-pathology-packs.ps1` (binarize → subset → `pack-dir`) |
| Pick a group-balanced subset | `dataset-subset/subset_pathologies.py` |
| Pack / migrate / inspect / edit a pack | `ContentPacker` (`pack`, `binarize`, `pack-dir`, `repack`, `prune`, `add`, `apply-acronyms`, `stamp-revisions`, `verify`, `cat`, `inspect-pathologies`, `inspect-courses`) |
| Stamp per-rhythm revisions (last step) | `stamp-pack-revisions.ps1` → `ContentPacker stamp-revisions` |
| Assign taxonomy acronyms | `taxonomy-build/build_rhythm_acronyms.py` + `tag_dataset_paks.py` |
| Assign / regroup `group:` keys | `pathology-groups/` (`regroup_from_report.py`, `update_zip_groups.py`, `add_groups.py`) |
| Number clinical cases | `pathology-enumerate/enumerate_pathologies.py` |
| Import raw WFDB/PhysioNet records | `wfdb-import/add_wfdb.py` |
| Amplitude / boundary fixes on a plaintext ZIP | `amplitude-scale/`, `boundary-corrector/` |

Pack files and generated reports are build artifacts, not sources: rebuild them from the master
dataset rather than editing a pack by hand.
