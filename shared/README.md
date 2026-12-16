# shared/ — cross-platform sources for CardioSimulator

Single source of truth for assets, 3D model files, localization catalogs, and reference content shared across all platform builds (`Win`, `Android`, `Mac`, `Web`). Follows the `MatrSimLabor/shared/` layout convention.

| Folder | Contents |
|---|---|
| `3d/` | Canonical 3D heart model (`heart.glb`), its sidecars, listed in `heart.manifest.json` (anatomy pins, conduction nodes, coronary branches, supply zones, infarct maps), the Blender master and raw artist PBR maps (`source/`), the build pipeline (`tools/blender/`), map generators and packer (`tools/`), Three.js runtime (`runtime/cardiosim3d.js`), and interactive 3D preview (`tools/preview/`) — see [3d/README.md](3d/README.md) |
| `i18n/` | Cross-platform UI string catalogs (`en.json`, `ru.json`, `zh.json`, `es.json`, `hi.json`): flat `key -> string` UTF-8 JSON (no BOM, LF endings, sorted keys, `{0}` placeholders). `en.json` is the complete fallback table; `ru.json` stays at 100% parity with `en.json`; partial languages (`zh`, `es`, `hi`) fall back to `en.json` for untranslated keys |
| `content/` | Shared clinical and educational source data: canonical ECG acronym taxonomy (`taxonomy.tsv`), rhythm group catalog (`groups.txt`), standing question bank JSON (`question_bank.json`), OSCE station forms & sample answer key (`oske/`), and minimal fallback sample course (`sample-course/`) |
| `assets/` | Shared static visual and web assets: product branding (`branding/main_logo.png`, `branding/main_logo.svg`), ECG/electrode and 3D button diagrams (`diagrams/`), and the offline KaTeX bundle (`katex/`) used to render math formulas in lectures |
| `tools/` | Validation and maintenance scripts for `shared/` — run `python shared/tools/verify_i18n_catalog.py` after editing `shared/i18n/*.json` |

## Conventions

- **Plaintext sources only:** `shared/` holds authoring and cross-platform source files. Large encrypted dataset `.pak` bundles (`Pathologies*.pak`, `Courses.pak`, `QuestionBank.pak`, `Oske.pak`) are built by `Tools/`, and `heart3d.pak` by `shared/3d/tools/pack-heart3d.py`; they are kept outside this repository in `Data/CurrentPackages/`.
- **Platform consumption:** platform repositories (`Win/`, `Android/`, `Mac/`, `Web/`) sit next to `shared/` inside `CardioSimulator/` and reference `../shared/` (or `../../../shared/`) during their build/asset-bundling steps rather than maintaining divergent copies.
