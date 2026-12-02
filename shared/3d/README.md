# shared/3d — 3D heart model

The canonical cross-platform 3D heart asset set used by the 3D Heart viewer (anatomy pins, conduction pathway animation, and anterior-apical myocardial infarction shading). Contract and target multi-layer spec: [Docs/asset-spec-3d-heart.md](../../Docs/asset-spec-3d-heart.md).

| Path | Contents |
|---|---|
| `heart.glb` | Exported 3D heart model (glTF 2.0 binary, ~38.3 MB): meshes `hear` (whole outer skin), `heart_half` (cutaway skin), `ECG_Leads_System`, `ECG_Leads_Text`, and `Human_Silhouette`, with embedded 2048² PBR textures |
| `heart.anatomy.json` | Model-specific 3D anchor coordinates (`position`, `skin`: `whole` / `cutaway` / `both`) pinning the heart anatomy reference structures onto `heart.glb` |
| `heart.conduction.json` | Cardiac conduction pathway nodes (`sa`, `atria`, `av`, `his`, `bundles`, `purkinje`, `apex`), their 3D anchors, EN/RU labels, and depolarization arrival times (`ArrivalMs`) |
| `heart.hotspots.json` | Optional custom annotation hotspot sidecar (currently empty `[]`; ready for authored pins) |
| `heart.healthy.jpg` | Extracted healthy base-color UV atlas (2048²) of the `hear` mesh — renders at infarct progress `0` |
| `heart.infarct.jpg` | Derived necrotic myocardium UV atlas (2048²) — blended with `heart.healthy.jpg` via `heart.mask.png` |
| `heart.mask.png` | Anterior-apical (LAD) infarct UV mask (2048² grayscale) used both for texture blending and non-conducting scar masking in the depolarization solver |
| `source/` | Raw artist-delivered 2048² PBR maps (`AO_*`, `BaseColor_*`, `Metallic_*`, `Normal_*`, `Roughness_*` for both whole and cutaway meshes) plus `heart.glb.log` |
| `tools/make-heart-infarct-maps.py` | Reproducible Python script that derives `heart.healthy.jpg`, `heart.infarct.jpg`, and `heart.mask.png` directly from `heart.glb` |

## Rebuilding infarct sidecar maps

Whenever `heart.glb` is replaced with a model that has a new UV layout, regenerate the three infarct maps beside it:

```bash
python -m pip install numpy pillow
python shared/3d/tools/make-heart-infarct-maps.py
```

The script reads `shared/3d/heart.glb` (`hear` mesh) and overwrites `heart.healthy.jpg`, `heart.infarct.jpg`, and `heart.mask.png` deterministically.

## Coordinate frame & mesh conventions

- **Axes (glTF 2.0):** right-handed, `+Y` up (base of the heart), `+Z` anterior (toward the viewer), `+X` subject's left; real-world scale in metres (~0.12 m).
- **Skins:** `hear` (whole outer heart) and `heart_half` (cutaway interior). Scaffold meshes (`Human_Silhouette`, `ECG_Leads_System`, `ECG_Leads_Text`) are toggled separately by the viewer.
- **Sidecar tolerance:** every `.json` / image sidecar is optional; missing sidecars gracefully disable only the corresponding overlay/feature in the viewer.
