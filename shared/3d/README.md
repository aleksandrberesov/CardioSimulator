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
| `runtime/cardiosim3d.js` | How the preview and web/WebView viewers drive the file: mesh classification, anatomy catalog & pins, conduction pathway & ECG beat synthesis, Fast Marching eikonal wavefront & streamlines, infarct shader blending, and `HeartModelDriver` (Three.js); `cardiosim3d.test.mjs` tests it against `heart.glb` and the sidecars (`node --test shared/3d/runtime/cardiosim3d.test.mjs`) |
| `tools/make-heart-infarct-maps.py` | Reproducible Python script that derives `heart.healthy.jpg`, `heart.infarct.jpg`, and `heart.mask.png` directly from `heart.glb` |
| `tools/preview/` | Three.js preview page (`index.html`) and Windows launcher (`launch.bat`) that drives `heart.glb` and all sidecars through `runtime/cardiosim3d.js`: four app modes, whole/cutaway skin swap, X-ray, ECG leads scaffold, anatomy pins & reference cards, conduction playback + synchronized ECG strip + eikonal wavefront & streamlines, infarct progression + scar block, anatomical camera presets, EN/RU labels, and light/dark theme |

## 3D preview tool

Serve `shared/` over HTTP and open `/3d/tools/preview/`:

- **Windows one-click:** run `shared\3d\tools\preview\launch.bat` (optional mode argument, e.g. `launch.bat conduction`; set `PORT` to override `8767`, `NO_OPEN=1` to skip auto-opening the browser).
- **Manual / cross-platform:** `.claude/launch.json` defines `3d-preview` / `3d-preview-win`, or run:

```bash
python -m http.server 8767 --bind 127.0.0.1 --directory shared
```

Then open http://127.0.0.1:8767/3d/tools/preview/ . Query parameters: `?model=<url>`, `?mode=anatomy|leads|conduction|acs`, `?view=anterior|posterior|left|right|superior|inferior|leads`, `?cutaway=1`, `?cut=coronal|sagittal|axial|ventricles|center|purkinje`, `?xray=1`, `?leads=1`, `?infarct=0.7`, `?wavefront=1`, `?streamlines=1`, `?pathway=1`, `?play=1`, `?anatomy=lad`, `?dark=1`, `?lang=ru`. Console handle: `window.cardiosim.set({...})` / `.cut(...)` / `.info()`.

Run the runtime tests against `heart.glb` and its sidecars:

```bash
node --test shared/3d/runtime/cardiosim3d.test.mjs
```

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
