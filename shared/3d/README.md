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
| `source/` | Raw artist-delivered 2048² PBR maps (`AO_*`, `BaseColor_*`, `Metallic_*`, `Normal_*`, `Roughness_*` for both whole and cutaway meshes) plus `heart.glb.log` (the original 3ds Max export log) |
| `source/heart.blend` | Editable Blender master of `heart.glb` (~4.4 MB; its textures are linked from the maps beside it, not packed) — see [Editing the model in Blender](#editing-the-model-in-blender) |
| `tools/export-heart-glb.py` | Blender script that checks `source/heart.blend` against the asset spec and exports it to `heart.glb` with the settings the viewers expect |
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

## Editing the model in Blender

`source/heart.blend` is the editable master of `heart.glb` (Blender 5.3). It was built on 2026-12-02 from the original 3ds Max `heart.glb`: the 3ds Max pivot helpers were removed and their rotation and the mm → m scale applied, so every part sits at the origin with scale 1, in metres. Its textures are linked from the PNG maps in `source/`, so keep `heart.blend` and those maps together.

Rules the viewers and tools depend on:

- **Names:** keep `hear` (outer skin) and `heart_half` (cutaway skin); the viewers assign each part's role from its mesh name (`classifyMesh()`). Name new parts with the asset-spec §4.1 prefixes (`coro_<CODE>_*`, `cond_*`, `leads_*`, `scaffold_*`). An object and its mesh data must have the same name.
- **Infarct maps:** keep a single material on `hear`, and rebuild the infarct maps (next section) whenever its UV layout or base colour changes.
- **Size and orientation:** model at real size in metres (scene unit scale 1.0; the UI shows millimetres). The front of the heart faces Blender's Front view (−Y) and the base points up (+Z); the exporter turns that into glTF +Z anterior, +Y up.
- **What gets exported:** every mesh and empty in the scene, hidden or not; cameras and lights are skipped. Delete reference objects before exporting.

Export (checks first, writes `shared/3d/heart.glb` only if they pass):

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b shared/3d/source/heart.blend -P shared/3d/tools/export-heart-glb.py
```

On Windows: `"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b shared\3d\source\heart.blend -P shared\3d\tools\export-heart-glb.py`. Or, with `heart.blend` open in Blender, open the script in the Scripting workspace (Text › Open) and click Run Script; this exports the scene as it is in Blender, including unsaved changes. Add `-- --check` to run the checks only, or `-- --out <path>` to write somewhere else.

The script refuses to export if there is no outer skin, a skin has no UV map, the heart is not about 0.12 m across (a scale or units slip), an object and its mesh data are named differently, a linked texture file is missing, `hear` has more than one material, or the scene exceeds 500k triangles. It warns about a missing cutaway skin, a missing `hear`, an incomplete set of `cond_node_*` locators, and animations without one named `beat`. It writes GLB with +Y up, modifiers applied (unless a mesh has shape keys), textures embedded, and no Draco compression (the viewers have no Draco decoder).

After exporting:

1. Run `node --test shared/3d/runtime/cardiosim3d.test.mjs`.
2. Rebuild the infarct maps if `hear`'s UVs or base colour changed (next section).
3. Look at the model in the 3D preview tool and in the platform apps. Their own importers are not covered by these tests.
4. Commit `source/heart.blend` and `heart.glb` together. There is no Git LFS, so each commit adds about 4.4 MB and 30 MB respectively to the repository history.

The first export from `heart.blend` is laid out differently from the 3ds Max file: vertices are in metres with plain node transforms, AO/roughness/metallic are packed into one texture, and the file is ~30 MB instead of ~38 MB. It renders the same: positions, texture pixels and all but two normals match the 3ds Max file, and the runtime tests pass.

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
