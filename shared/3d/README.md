# shared/3d — 3D heart model

The canonical cross-platform 3D heart asset set used by the 3D Heart viewer (anatomy pins, conduction pathway animation, coronary supply zones, and myocardial infarction by occluded artery). Contract and target multi-layer spec: [Docs/asset-spec-3d-heart.md](../../Docs/asset-spec-3d-heart.md). How the set is being brought up to that spec without a 3D artist: [Docs/plans/2026-12-3d-heart-asset-spec-conformity.md](../../Docs/plans/2026-12-3d-heart-asset-spec-conformity.md).

The set is stored with **Git LFS** (`*.glb`, `*.blend`; see the root `.gitattributes`): install [git-lfs](https://git-lfs.com) and run `git lfs install` once, or a clone gets small pointer files instead of `heart.glb` and `heart.blend`. The signs of that: Blender says "File format is not supported" about `heart.blend`, and the tests say that `heart.glb` is only a pointer. `git lfs pull` then fetches the real files. Versions committed before LFS was enabled stay ordinary git objects.

| Path | Contents |
|---|---|
| `heart.manifest.json` | Entry point of the set (asset-spec §10): titles, model, default view, and every other file under its key; written by the build |
| `heart.glb` | 3D heart model (glTF 2.0 binary, ~36.1 MB), built from `source/heart.blend` by `tools/blender/build_heart.py`: meshes `heart_real_myocardium` and `heart_real_veins` (whole outer skin), `coro_<CODE>_<n>` (the coronary arteries by branch, on the skin's texture), `heart_cutaway_myocardium` (cutaway skin), `cond_*` (the conduction system, with the locators `cond_node_*`), `leads_electrodes` (the two rings of the lead scheme), `leads_labels`, `leads_axes` (the lead axes, made by the build), `leads_*_extra` and `leads_*_nehb` (more leads, shown on request: [Lead axes](#lead-axes)), and `scaffold_silhouette`, with embedded 2048² PBR textures and the heartbeat clip `beat` ([Heartbeat](#heartbeat)) |
| `heart.coronaries.json` | Coronary branches (asset-spec §5): code, parent branch, zone, EN/RU names and affected ECG leads. **A draft until the customer signs it** ([review sheet](../../Docs/3D_Heart_Review_Stage_2_RU.pdf)) |
| `heart.ecg.json` | The ECG of the 3D window ([plan](../../Docs/plans/2026-12-3d-window-ecg-and-orchestra.md) §6): the normal beat in the independent leads I, II, V1–V6 (P, Q, R, S, T in mV and the level of the ST segment; III, aVR, aVL and aVF are computed from I and II), the lead axes, the leads of the back and of the right chest (`extraLeads`: V7–V9, V3R–V6R, each with its normal beat and its place around the chest), the places a beat can be born (SA node, atrial wall, AV junction, either bundle branch, either ventricle), each with the waves it changes, as a vector of the heart or per lead, and what an occluded artery does (`infarct`: the ST shift of each zone of `heart.territories.json` at the acute stage, the stages of the development slider, the factors of TIMI 2, the width of the Q of dead muscle), a short ischaemia (`ischaemia`), the ready-made cases of the «МурМур» mode (`cases`, `caseGroups`: from normal to WPW), and the heart tones and murmurs (`sounds`). Read by `runtime/cardiosim-ecg.js` and `runtime/cardiosim-sound.js`. **A draft until a clinician signs it** (`"status": "draft"`; steps C1, C3 and O1 of the plan) |
| `heart.hypertrophy.json` | How the wall of each ventricle gets thicker in the hypertrophy cases: a list of places with the shift of each for a full hypertrophy of the left and of the right ventricle; written by `tools/make-heart-hypertrophy.mjs`. **A draft until a clinician signs it** |
| `heart.territories.json` | Supply zones (asset-spec §6): code, feeding artery, key colour in the atlas, the ECG leads in which the zone's loss shows, and EN/RU names; "branch areas" (`parent`: a small zone of one side branch inside its trunk's zone); `dominance` (right, balanced and left supply type), `extraLeads`, and `interior` (the zones inside the heart, written by `tools/make-heart-territories.py`). **A draft until the customer signs it** ([review sheet](../../Docs/3D_Heart_Review_Stage_3_RU.pdf)) |
| `heart.territories.png` | Zone atlas (2048²) on the outer skin's UVs: one flat key colour per zone, black elsewhere; built by `tools/make-heart-territories.py` |
| `heart.anatomy.json` | Model-specific 3D anchor coordinates (`position`, `skin`: `whole` / `cutaway` / `both`) pinning the heart anatomy reference structures onto `heart.glb` |
| `heart.conduction.json` | Cardiac conduction pathway nodes (`sa`, `atria`, `av`, `his`, `bundles`, `purkinje`, `apex`), their 3D anchors (the build makes the `cond_node_*` locators from them), EN/RU labels, and depolarization arrival times (`ArrivalMs`) |
| `heart.hotspots.json` | Optional custom annotation hotspot sidecar (currently empty `[]`; ready for authored pins) |
| `heart.healthy.jpg` | Extracted healthy base-color UV atlas (2048²) of the outer skin — renders at infarct progress `0` |
| `heart.infarct.jpg` | Derived necrotic myocardium UV atlas (2048²) — blended with `heart.healthy.jpg` via `heart.mask.png` |
| `heart.mask.png` | Anterior-apical (LAD) infarct UV mask (2048² grayscale): the asset-spec §7 stand-in for a set without the zone atlas. With the atlas, the runtime makes the mask of the occluded artery from the atlas instead, for both texture blending and the scar in the depolarization solver |
| `source/` | Raw artist-delivered 2048² PBR maps (`AO_*`, `BaseColor_*`, `Metallic_*`, `Normal_*`, `Roughness_*` for both whole and cutaway meshes) plus `heart.glb.log` (the original 3ds Max export log) |
| `source/heart.blend` | Editable Blender master of `heart.glb` (~4.4 MB; its textures are linked from the maps beside it, not packed), split into the collections `base`, `guides` and `export` — see [Editing the model in Blender](#editing-the-model-in-blender) |
| `source/heart.build.json` | Build parameters: the manifest's titles and default view (`manifest`), which `base` object becomes which exported mesh and how a part is split (`parts`), which artery tube is which branch, where tubes are cut and which branches are shortened (`coronaries`, `trims`), how the conduction system is split, which strands are added and where its networks grow (`conduction`), the axes of the lead scheme, the additional leads and what they replace in its labels (`leads`), where the supply zones lie (`territories`), and the timing and motion of the heartbeat and the valves (`beat`) |
| `tools/blender/` | The build pipeline: `build_heart.py` (command line, and the CardioSim panel inside Blender) and the `cardiosim_heart` package it runs (also a Blender add-on) |
| `tools/export-heart-glb.py` | The older entry point, kept so existing commands work: runs the same build, with only `--check` and `--out` |
| `runtime/cardiosim3d.js` | How the preview and web/WebView viewers drive the file: mesh classification, the manifest (`parseManifest()`, `MANIFEST_FILE_KEYS`), coronary branches (`parseCoronaries()`, picking and highlight), anatomy catalog & pins, conduction pathway & ECG beat synthesis, the heartbeat clip in step with the ECG at any heart rate (`beatClipPosition()`), infarcted muscle that stands still (`infarctReach()`, `beatAmplitude()`), the sets of leads (`leadSetOfMesh()`), Fast Marching eikonal wavefront & streamlines, supply zones and infarct by occluded artery, supply type and TIMI flow (`parseTerritories()`, `parseTerritoryRules()`, `occlusionEffect()`, `timiSeverity()`), infarct shader blending, and `HeartModelDriver` (Three.js) |
| `runtime/cardiosim-ecg.js` | The ECG engine: twelve leads written from a list of beat events, so the point on the heart and the point on the trace are two drawings of one timeline (`EcgRhythm`: sinus beats at a rate that may change, beats born elsewhere with their pauses; `makeBeat()`, `beatValue()`, `markerAt()`, `parseEcgRules()`; `infarctChanges()`: the occluded zones, the slider and the TIMI grade as changes of the waves, with the Q of dead muscle as a wave of its own; for the «МурМур» mode `setCase()`, `play()`, `addIschaemia()`, `heartAt()`, `heartWeights()`, `waveSource()`, `pointOf()`, `regionOfTap()`: what plays, where each beat starts and what the atria and the ventricles do meanwhile). Pure, no Three.js; it imports from `cardiosim3d.js` and not the other way, so apps that copy only that file keep working |
| `runtime/cardiosim-sound.js` | The heart tones and murmurs, made from the same beats as the ECG (`parseSounds()`, `heartSoundTrack()`, `HeartSoundSynth`). Pure: it fills blocks of samples, the player is the app's |
| `runtime/ecg.reference.json` | Beat events in, samples of all twelve leads out, written by `cardiosim-ecg.test.mjs`: the C# mirror of the engine must agree with it (plan §6). Write it again only after a deliberate change, with `CARDIOSIM_WRITE_ECG_REFERENCE=1` |
| `runtime/sound.reference.json` | The same for the sound, written by `cardiosim-sound.test.mjs` with `CARDIOSIM_WRITE_SOUND_REFERENCE=1` |
| `runtime/*.test.mjs` | `cardiosim3d.test.mjs` tests the runtime against `heart.glb` and the sidecars; `cardiosim-ecg.test.mjs` tests the ECG engine against `heart.ecg.json` (sinus rhythm keeps the old lead II, Einthoven at every sample, no jump when the rate or the origin of a beat changes, the two markers agree; the infarct of each artery in its leads and their mirror, the Q of a scar by the Fourth Universal Definition, no jump along the slider; V7–V9 and V3R–V6R normal, in a posterior and a right ventricle infarct and in the blocks) and keeps `ecg.reference.json`; `cardiosim-ecg-cases.test.mjs` tests the cases, the taps, the short ischaemia, what the heart is shown by and the thicker walls; `cardiosim-sound.test.mjs` tests the sound; `package.test.mjs` checks the set against the acceptance checklist of asset-spec §14 (the set meets all of them since plan stage 6); `gltf-reader.mjs` is the GLB/image reader they share |
| `tools/make-heart-infarct-maps.py` | Reproducible Python script that derives `heart.healthy.jpg`, `heart.infarct.jpg`, and `heart.mask.png` directly from `heart.glb` |
| `tools/make-heart-territories.py` | Builds `heart.territories.png` and the `interior` of `heart.territories.json` from `heart.glb`, `heart.territories.json` and `source/heart.build.json`, and brings `heart.manifest.json` up to date |
| `tools/make-heart-hypertrophy.mjs` | Builds `heart.hypertrophy.json` from `heart.glb` and the supply zones (Node, no packages). Run it again after a change of either |
| `tools/measure-heart-beat.py` | The numbers of the `beat` clip, read from the built `heart.glb` (numpy only, no Blender): ejection fraction, thickening of the left ventricle's wall, twist, the furthest a point moves, shrinking of the outer volume. Run it after every change to `beat` and write what it prints in [Heartbeat](#heartbeat) |
| `tools/trim-coronaries.py` | Shortens the branches listed in `source/heart.build.json` → `coronaries.trims` in an already built `heart.glb` (numpy only, no Blender); the Blender export runs the same code (`cardiosim_heart/trim.py`). Running it twice changes nothing |
| `tools/pack-heart3d.py` | Packs the set into the encrypted `heart3d.pak` the apps ship, through `Tools/ContentPacker` ([Packing the set](#packing-the-set)) |
| `tools/heartmaps.py` | What the two map scripts share: reading the GLB and painting triangles into the UV atlas |
| `tools/preview/` | Three.js preview page (`index.html`) and Windows launcher (`launch.bat`) that drives `heart.glb` and all sidecars through `runtime/cardiosim3d.js` and `runtime/cardiosim-ecg.js`, in the frame proposed for the 3D window (plan 2026-12-3d-window-ecg-and-orchestra, step A1): the modes as tabs on top (the fifth, «МурМур», is the electrical orchestra: taps, ready-made cases, short ischaemia, tones and murmurs), the heart and the ECG in two panes with a divider (one large lead, all twelve, or V7–V9 with V3R–V6R, written by a point at the instant the heart shows, 25/50 mm/s, 5/10/20 mm/mV; pause holds both, a drag on the trace moves both), the settings in a bar at the bottom; five app modes, whole/cutaway skin swap, X-ray, ECG leads scaffold, anatomy pins & reference cards, coronary branches picked by click or from a list, heartbeat and conduction playback + synchronized ECG strip + eikonal wavefront & streamlines, infarct progression + scar block from a chosen artery with its zones and ECG leads, supply-zone overlay, anatomical camera presets, EN/RU labels, and light/dark theme. **It is also the page of the Android app**, which copies it into its assets: there it hides what only the preview needs, takes touches and offers "Edit pathway" (`?app=1` shows that in a browser, for a folder laid out like the assets) |
| `build/` | Build output, not committed: `review/` (review renders) |

## 3D preview tool

Serve `shared/` over HTTP and open `/3d/tools/preview/`:

- **Windows one-click:** run `shared\3d\tools\preview\launch.bat` (optional mode argument, e.g. `launch.bat conduction`; set `PORT` to override `8767`, `NO_OPEN=1` to skip auto-opening the browser).
- **Manual / cross-platform:** `.claude/launch.json` defines `3d-preview` / `3d-preview-win`, or run:

```bash
python -m http.server 8767 --bind 127.0.0.1 --directory shared
```

Then open http://127.0.0.1:8767/3d/tools/preview/ . The page reads `heart.manifest.json` first and takes the model, the sidecars, the title and the default view from it; `?manifest=<url>` points it at another set. `?model=<url>` opens a bare model instead, with its sidecars looked up beside it by the conventional names. If the page fails after an update with a "does not provide an export" error, the browser kept an old copy of the runtime: reload with the cache bypassed (Cmd/Ctrl+Shift+R). Other query parameters: `?mode=anatomy|conduction|leads|acs|orchestra`, `?ecg=1|12` (one lead or twelve), `?lead=II`, `?paper=25|50`, `?gain=5|10|20`, `?split=0.5` (the heart's share of the width), `?view=anterior|posterior|left|right|superior|inferior|leads`, `?cutaway=1`, `?cut=coronal|sagittal|axial|ventricles|center|purkinje`, `?xray=1`, `?leads=1`, `?extra=1` (with V3R–V6R and V7–V9), `?nehb=1` (the Nehb leads), `?infarct=0.7`, `?occluded=RCA`, `?dominance=right|balanced|left`, `?timi=0|1|2|3`, `?territories=1`, `?wavefront=1`, `?streamlines=1`, `?pathway=1`, `?play=1`, `?beat=0` / `?beat=1` (contraction off or on; left out, it is on except in conduction mode), `?t=560` (moment of the cycle in ms, for a still of the contracted heart and the trace at that moment), `?anatomy=lad`, `?coronary=LAD`, `?dark=1`, `?lang=ru`. Console handle: `window.cardiosim.set({...})` / `.cut(...)` / `.info()`, and `.rhythm` (the `EcgRhythm` both panes read).

Run the runtime tests and the §14 checklist against `heart.glb` and its sidecars:

```bash
node --test "shared/3d/runtime/*.test.mjs"
```

To run the checklist on another folder laid out the same way (a delivery, for example), set `CARDIOSIM_ASSET_DIR`:

```bash
CARDIOSIM_ASSET_DIR=path/to/set node --test shared/3d/runtime/package.test.mjs
```

## Accepting the set

What has to hold before a set goes to the customer or into the apps (asset-spec §14; the state of every requirement is in its §17):

1. `build_heart.py -- --check` passes ([Build from the command line](#build-from-the-command-line)).
2. `node --test "shared/3d/runtime/*.test.mjs"` passes.
3. It can be made again: in a clean clone, delete `heart.glb`, the three infarct maps and the zone atlas, then run the build, `make-heart-infarct-maps.py` and `make-heart-territories.py`. `git status` must show no change.
4. Every function works in the preview: the five modes, pins and cards, branches by click and from the list, playback with the heartbeat and the wave, an infarct for each artery, supply type and flow, the zones, the sections, X-ray, both languages and both themes.
5. The customer has signed the [final review sheet](../../Docs/3D_Heart_Review_Final_RU.pdf). It gathers what is still open from the sheets of the stages (`Docs/3D_Heart_Review_Stage_*_RU.pdf`).

Last done in full on 2026-12-16. After the changes of 2026-12-17 ([plan](../../Docs/plans/2026-12-3d-heart-final-answers-plan.md)) points 1 and 2 hold, the build and the two map scripts gave the same files twice in a row, and the new functions were looked at in the preview; the signature is outstanding, also under the [sheet of changes](../../Docs/3D_Heart_Review_Changes_RU.pdf).

## Editing the model in Blender

`source/heart.blend` is the editable master of `heart.glb` (Blender 5.3). It was built on 2026-12-02 from the original 3ds Max `heart.glb`: the 3ds Max pivot helpers were removed and their rotation and the mm → m scale applied, so every part sits at the origin with scale 1, in metres. Its textures are linked from the PNG maps in `source/`, so keep `heart.blend` and those maps together.

`heart.blend` has three collections:

| Collection | Contents | Who changes it | Exported |
|---|---|---|---|
| `base` | The artist's meshes, named `base_<name>` (`base_hear`, `base_heart_half`, ...) | nobody | no |
| `guides` | Helper objects the build reads: the arrows `coro_split_<CODE>` that cut artery tubes into branches ([Coronary branches](#coronary-branches)); later stages add more | a developer, by moving them | no |
| `export` | Exactly what `heart.glb` contains | only the build | yes |

The build deletes `export`, makes it again from `base`, `guides` and `source/heart.build.json`, checks it against the asset spec, and exports only that collection. With the same inputs and Blender version it writes a byte-identical `heart.glb`. `heart.blend` is always saved with `export` empty, so it only changes when `base` or `guides` change.

Rules the viewers and tools depend on:

- **Names:** the viewers assign each part's role from its mesh name (`classifyMesh()`). Exported names come from `parts` in `heart.build.json` and follow asset-spec §4.1: `base_heart_half` → `heart_cutaway_myocardium`, `base_ECG_Leads_System` → `leads_electrodes`, `base_ECG_Leads_Text` → `leads_labels`, `base_Human_Silhouette` → `scaffold_silhouette`. Rename a `base_*` object only together with its entry there. The build gives every exported object and its mesh data the same name. Name new parts with the §4.1 prefixes (`coro_<CODE>_*`, `cond_*`, `leads_*`, `scaffold_*`).
- **Splitting a part:** the artist's `hear` holds the myocardium with the great vessels and, as separate tubes, the coronary arteries and veins. Its entry exports it as `heart_real_myocardium` and moves the pieces a `split` rule takes into a mesh of their own. The rule picks pieces by mesh density and by their average colour in the base-colour texture: `{"export": "heart_real_veins", "min_faces_per_cm2": 300, "min_blue_minus_red": 0.0}` takes the 6 dense, bluish vein tubes; the limits a rule can set are `min_`/`max_faces_per_cm2` and `min_`/`max_blue_minus_red`. The build prints how many pieces went where and warns when a rule takes none. Split meshes keep the material, UVs and normals.
- **Coronary branches:** the artery tubes leave the skin for `coro_<CODE>_<n>` meshes (next subsection).
- **Conduction system:** the network the artist modelled inside the cutaway skin leaves it for `cond_*` meshes ([Conduction system](#conduction-system)).
- **Lead axes:** the build adds `leads_axes` to the lead scheme and takes the artist's spokes out of `leads_labels` ([Lead axes](#lead-axes)).
- **New parts:** put the mesh in `base` and add it to `parts`; the build warns about `base` meshes that `parts` leaves out, and ignores objects outside the three collections.
- **Infarct maps:** keep `heart_real_myocardium` and `heart_real_veins` on their one shared material, and rebuild the infarct maps (next section) whenever its UV layout or base colour changes.
- **Size and orientation:** model at real size in metres (scene unit scale 1.0; the UI shows millimetres). The front of the heart faces Blender's Front view (−Y) and the base points up (+Z); the exporter turns that into glTF +Z anterior, +Y up.

### Coronary branches

The `coronaries` section of `heart.build.json` turns the artist's 13 artery tubes into one mesh per branch segment, `coro_<CODE>_<n>`, with the codes of asset-spec §5, and takes them out of `heart_real_myocardium`:

- `rule` picks the artery tubes among the pieces of `base_hear`, by mesh density and texture colour; `min_faces` leaves two 1–2 face scraps in the skin.
- `tubes` says which branch each tube is, by a point on it (glTF metres, like the sidecars). The tubes of one entry become one mesh; meshes are numbered per code from the proximal end. The build stops if a tube has no entry.
- `splits` cuts a tube that holds more than one branch. Each cut is an arrow in `guides`, `coro_split_<CODE>`: it starts at the cut, points into the branch that gets that code, and is as long as the cut is wide. The build creates a missing arrow from `heart.build.json`; after that **the arrow decides**, so move or rotate it in Blender, Rebuild, and save `heart.blend`. A cut that does not separate the tube, or that clips a neighbouring part of it, stops the build with a message saying so.

To check the codes, press **Colour branches** after Rebuild (Solid view, one colour per code), or build with `--review`. `heart.coronaries.json` holds the names, parents and leads; the build refuses to export when its codes and the meshes disagree, so change both together.

### Conduction system

The artist modelled the conduction system as one network of tubes inside the muscle of the cutaway skin: the SA node, two internodal tracts, the AV node, the bundle of His, both bundle branches and a strand up the wall of each ventricle. The `conduction` section of `heart.build.json` takes it out, as `coronaries` does with the arteries, and adds what it lacks:

- `network` is a point on the network; `cuts` are the planes that cut its tubes; `parts` says which piece becomes which mesh and between which two nodes the impulse runs through it, or, with `share`, through which part of that stretch. Every triangle stays where the artist put it, with one exception: `move` (`{"to": [x, y, z]}`) carries a piece as a whole, so that its middle lies at that point. That is the SA node, raised to the mouth of the superior vena cava (customer's answer of 2026-12-17; it lay about 2 cm below, on the front wall of the right atrium).
- `paths` are strands the artist did not model: a tube of `radius_mm` along a smooth curve through `points`, laid onto the wall where that is within `press_mm`. There are three (customer's answers of 2026-12-17):
  - `cond_internodal_3` is the **anterior** internodal tract. The artist's two are the middle one (`_1`, through the septum) and the posterior one (`_2`, down the side wall and back past the inferior vena cava);
  - `cond_bachmann` runs from the SA node over the front of the superior vena cava, between it and the aorta, and behind the aorta along the front wall of the left atrium. Its times (0–83 ms) are those at which the wave passes the same places, so the atrium needs no second source; they were 0–39 ms while the node was 2 cm lower, and a test keeps them within 10 ms of the wave;
  - `cond_bundle_left_posterior` leaves the left bundle for the papillary muscle. The **anterior** fascicle, `cond_bundle_left_anterior`, is the rest of the artist's tube, which follows the front edge of the septum: the anterior papillary muscle itself was cut away with the front wall. `cond_bundle_left` is the common trunk, 190–198 ms; both fascicles take 198–210 ms.
- **The strands from the raised SA node.** The artist's two tracts began at the old place of the node, at the two ends of it. A path with `into` (the name of a part) instead of `mesh` joins the mesh of that part: `cond_internodal_1` and `cond_internodal_2` each get a strand from the new node to the start of the artist's tube, the anterior tract and Bachmann's bundle start at the new node. All four leave the node side by side, 1 mm apart, along the front wall of the right atrium (the shortest way over the outer skin, taken once and written into `points`), and part where the old paths began. The strands of the two tracts take the first tenth of the stretch from `sa` to `av` (`share` [0, 0.1], about 12 ms); the artist's tubes carry on from there (`share` [0.1, 1]). No mesh is added, so the names of the file stay the same.
- `nets` are the Purkinje networks, `cond_purkinje_right_net` and `cond_purkinje_left_net`. They grow over the inner wall of each ventricle (`purkinje.py`) from the given points of the artist's network, as a tree that reaches points spread evenly over the wall. `net` sets how dense and how thick they are, `walls` what they may cover: not the cut faces (`cuts`), nothing nearer the base than `from_height` along the axis in `territories`, nothing thinner than `min_thickness_mm` (leaflets, tendons). Nothing is random. They are a schematic, not the anatomy of a particular heart.
- The locators `cond_node_*` come from `heart.conduction.json`, the one place that says where the nodes are. Move a node there and build again.

**Arrival times.** U in the UV map of a `cond_*` mesh says when the impulse reaches a vertex: U × 6 is the place between the seven nodes, 0 at `sa` to 6 at `apex` (3.5 is half way between the arrivals of `his` and `bundles`). The times in ms stay in `heart.conduction.json`. The meshes have no texture, so nothing else uses the UV map, and any importer keeps it.

In the runtime (`conductionArrivals()`, `solveChambers()`, `HeartModelDriver`) the system shows in conduction mode, in the cutaway and in X-ray, with a faint copy over the muscle in front of it, and glows as the impulse passes. The depolarization wave starts from the SA node in the atria, and enters the ventricles only through the Purkinje fibres; the zones of the territory atlas tell ventricle from atrium. A model without `cond_*` meshes or an atlas behaves as before: seven nodes as seeds on one surface. Since the SA node is at the mouth of the superior vena cava the wave reaches the vein at 25 ms, the right atrium at 59 ms (the `atria` node of `heart.conduction.json` says 60) and the left atrium at 82 ms (47 and 55 ms with the node lower down): the atria are lit within the P wave, the left one last, as in a living heart. The wave also crosses the great vessels and the ends of the pulmonary veins, which are no muscle of the atria, and reaches the furthest of those only after the AV node has taken over (up to 165 ms).

### Lead axes

The `leads` section of `heart.build.json` makes `leads_axes` (plan stage 5), the axes of the ECG leads that the model this one replaced had as `ECG_Leads_Axes`. Every lead is an axis through the centre of its ring: a solid half with an arrowhead at the positive pole and a dashed half towards the negative pole, both ending at the ring.

- The two rings of `leads_electrodes` give the centre, the frontal and the horizontal plane and the length of the axes, so the axes follow the scheme if it is moved or scaled.
- `frontal`: the hexaxial system of the limb leads in ECG degrees (from the subject's left, positive downwards): I 0, II +60, III +120, aVF +90, aVL −30, aVR −150, as in the app's EOS window. The build refuses other angles.
- `horizontal`: V1–V6 in degrees from the subject's left towards the front, each pointing at its electrode label on the model: V1 127, V2 86, V3 70, V4 54, V5 26, V6 0. Lead I and V6 share the half-line to the subject's left, which is built once.
- `tube_mm`, `arrow_mm`, `dash_mm`: thickness of the axes, size of the arrowheads, length of the dashes and the gaps between them.
- The axes replace the artist's spokes: every piece of `leads_labels` that comes within `spoke_reach_mm` of the centre is dropped (the frontal spokes were up to 5° off the hexaxial angles, and lead I had none). The artist left the letters and spokes as loose faces, so the build counts faces that touch as one piece. `drop_labels` drops two labels of no lead of the twelve: "Fv" in the frontal plane and an unreadable one in the horizontal plane, front right. Each entry needs `what` (why) and must match a piece, or the build stops. `add_labels` adds text in Blender's built-in font, as deep as the artist's letters: the scheme had no label for lead I.
- `leads_axes` has one untextured material in the lead ink (`#3B444F`), like the other lead meshes: the viewers ink them for the theme (`setTheme()`), and on a light background the base colour alone is enough.

The viewers need no change: they show every `leads_*` mesh with the lead scheme. The axes stay inside the rings, so the leads view keeps its zoom; it is centred 8 mm further to the subject's left (+X), because the dropped "Fv" no longer widens the labels on the right side of the body and the new I label widens them on the left.

Two more sets of leads are meshes of their own, which a viewer shows on request (`leadSetOfMesh()` tells them by their suffix); switched off, they do not change the scheme or its framing:

- `extra` makes `leads_axes_extra` and `leads_labels_extra`: V3R 140°, V4R 153°, V5R 167°, V6R 180°, V7 −25°, V8 −50°, V9 −75°, labels upright and facing outwards like those of V1–V6. The angles are a draft. They have no dashed halves: V3R–V6R lie almost opposite V7 and V8, and the dashes would run along the other axes.
- `nehb` makes `leads_axes_nehb` and `leads_labels_nehb`: the Nehb leads, arrows between three `electrodes` (D from the second right intercostal space to V7, A from there to V4, I from V7 to V4), shown in place of the twelve leads. `NEHB_VIEW_DIRECTION` in the runtime is a view that does not see the triangle on edge.

### Heartbeat

The `beat` section of `heart.build.json` makes the contraction (plan stage 6): one clip `beat`, 0.8 s at 30 fps, that drives two shape keys, `atrial_systole` and `ventricular_systole`, on every mesh of the heart. The motion (`contraction.py`) is one field over space, the same for every mesh, so the arteries, veins and Purkinje fibres stay on the wall they lie on. The conduction system follows it along the middle of its tubes, so they do not swell where the wall around them thickens.

- `phases_ms`: onset, peak and end of each contraction in ms after the SA node fires. The onsets are the arrival times of `atria` and `apex` in `heart.conduction.json`; the ventricles are smallest near the end of the T wave. `BEAT_CLIP` in the runtime holds the same times, and a test compares them.
- `ventricles`: the apex stays, the plane of the valves comes down by `descent_mm` and stretches the atria over `reach_mm`, the base and the apex turn by `twist_deg`. Each entry of `chambers` is a line through the middle of a cavity from the valves to the apex, with the size of the cavity (`radius_mm`) and how far its inner surface moves (`inward_mm`) at either end. `wall_fade` is how fast the motion fades beyond the inner surface: the outer surface moves less, so the wall gets thicker, and a higher value makes it thicker still.
- `atria`: the same for both atria, with one size per chamber; `filling` is how much the ventricles widen meanwhile, as a share of their systole.
- `fixed`: what does not move (the inferior vena cava, which opens at the height of the valves).

With the present values, which `tools/measure-heart-beat.py` reads from the built file, the ejection fraction, counted from the fullest volume after the atrial contraction, is about 61 % for the left ventricle (measured on the inner wall of the cutaway) and 63 % for the right (from the idealised cavities of `chambers`). The free wall of the left ventricle thickens by 40 % on average (15 to 55 % from place to place, less near the apex); a test keeps the mean between 30 and 45 %, the range of a healthy heart. The outer volume of the heart shrinks by 7.9 %, and no point moves more than 11.9 mm. The outer skin turns about the axis of the left ventricle by 9.8° between the valves and the apex (−1.8° and +8.1°; a test keeps it between 8° and 20°). It is a schematic, not a measured beat; **a draft until the customer signs it** ([review sheet](../../Docs/3D_Heart_Review_Stage_6_RU.pdf), [sheet of 2026-12-17](../../Docs/3D_Heart_Review_Twist_SA_RU.pdf)).

**Customer's request of 2026-12-17: more twist and 15 % more amplitude.** `descent_mm` went from 8 to 9.2 and every `inward_mm` of the three chambers of the ventricles was multiplied by 1.15 (the atria are untouched until the customer says otherwise); `twist_deg` went from [−3, 6] to [−5, 10], which the measured turn of the surface shows as 5.7° → 9.8° (the base is held back by the blend over the valves, `VALVE_BLEND_M`). Before: ejection fraction 55 % (left, by the same measure) and 57 % (right), wall thickening 35 %, furthest point 10.3 mm, outer volume −7.2 %. The figure of 63 % that stood on this page and on the review sheets came from an earlier, one-off measurement of the inner wall that was not kept; the script is stricter and gives 55 % for the same shapes, and the same 6 points more now, so by the earlier count the left ventricle would be at about 69 %, near the top of the normal range (55–70 %). Two limits moved with the amplitude: the guard against folding in `beat.py` (`MIN_VOLUME`, the smallest share of its volume a bit of tissue may keep: 0.15 → 0.12; the least now is 0.14, in the middle of the cavity) and the test that keeps the fibres of the conduction system on the wall (0.8 → 1.0 mm).



**Valves.** The artist modelled all four valves in the cutaway skin, as part of its one surface, and left them half open. `valves` (`valves.py`) adds two shape keys to that mesh alone, after the other two, because viewers tell shapes apart by their number: `av_valves` shuts the mitral and tricuspid valves, `semilunar_valves` opens the aortic and pulmonary ones. At rest, which is the end of diastole, the first two are open and the others shut, so all weights are 0 there; this is the one place where the build moves the skin itself.

- Each entry is a valve: a point in its opening (`at`), the direction of the blood (`flow`), and how much of the surface along it is valve (`depth_mm`). The build looks along `flow`, finds the hole, and shuts it by moving every point of the free edge to the middle line of the hole; `open` is how far, as a share of that way, the edge stands back from the artist's pose when the valve is open. The motion fades out over `leaflet_mm` along the surface, so tendons go with their leaflet. `cut` closes the outline of the pulmonary valve, whose front was cut away.
- `phases_ms` of a valve has four times: it leaves its place of rest, is at the other end, leaves that, is back. At 75 bpm the inlet valves are shut from 245 to 640 ms and the outlet valves open from 295 to 560 ms; between them all four are shut. **A draft until a doctor signs it.**
- The build stops when it finds no opening or when two valves share vertices. The tests measure the openings along the flow: 106, 142 and 64 mm² open (mitral, tricuspid, aortic), at most 1.3 mm² shut. Leaflets touch each other and the aortic wall by at most 0.2 mm.

**Infarct.** Infarcted muscle does not contract: the runtime multiplies `ventricular_systole` by 1 − infarct × TIMI severity there, the same amount that darkens it (`beatAmplitude()`). `infarctReach()` gives every vertex its share: 1 in the infarct, falling to 0 over 18 mm beside it. It depends on the place alone, so all layers stay together, and a narrower border would fold the surface. Where a place belongs is asked of the nearest vertex of the outer skin, through the atlas, or of the nearest point of `interior` in `heart.territories.json`: without those the septum would stand still with the right ventricle's wall. On the cutaway the same share darkens the muscle, because the infarct maps do not fit its UVs.

In the runtime, `beatClipPosition()` finds the place in the clip for a moment of the cycle: both contractions start on time at every heart rate, and their length follows the rate as the QT interval does. Pause keeps the shape of that moment, reset returns to rest. Places given as coordinates (anatomy pins, the moving pulse) go through `HeartModelDriver.movedPoint()`, which takes them along with the wall; the wave lines move with it too.

After changing `beat`, build, run the tests and look at the preview from all sides and in the cutaway. The outer skin at rest does not change, so the infarct maps and the zone atlas stay valid; after changing `valves`, which do move the cutaway skin, run `make-heart-territories.py`, whose `interior` comes from that skin. In Blender, press Rebuild and play the timeline.

### Build from the command line

Checks first, then writes `shared/3d/heart.glb` and `heart.manifest.json` only if they pass:

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup shared/3d/source/heart.blend -P shared/3d/tools/blender/build_heart.py
```

On Windows: `"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup shared\3d\source\heart.blend -P shared\3d\tools\blender\build_heart.py`. `--factory-startup` keeps your own Blender add-ons out of the build. Options go after `--`:

| Option | Effect |
|---|---|
| `--check` | build and check only, the files beside `heart.glb` included; write nothing |
| `--out PATH` | write the `.glb` there instead of `shared/3d/heart.glb` |
| `--stage S` | build up to stage `S` (`layout`, `parts`, `coronaries`, `conduction`, `leads`, `beat`) and stop: no checks, no `.glb` |
| `--review` | also render the review views (below) |
| `--save` | save `heart.blend` afterwards, with `export` empty (needed after changing `guides` from a script) |

The older command, `-P shared/3d/tools/export-heart-glb.py` with `-- --check` or `-- --out <path>`, runs the same build.

The build writes nothing and exits with status 1 when a check fails. It refuses:

- **anything asset-spec §14 would not accept** (`acceptance.py`): a layer in another scale or place than the outer skin, a heart that is turned or reshaped so that the pins of `heart.anatomy.json` leave it, a missing cutaway skin, lead scheme, body silhouette or conduction system, a missing `cond_node_*` locator, conduction meshes that are dark or have no emission, names outside §4.1, a skin with no UV map, two of them, or UVs outside 0–1;
- **a model the viewers or the map scripts cannot use** (`validate.py`): no outer skin, a heart that is not about 0.12 m across (a scale or units slip), more than 500k triangles, a mesh named differently from its object, a missing texture file, skins and branches that do not share one material, a branch code outside §5, `LAD`, `LCX` or `RCA` missing, `heart.coronaries.json` malformed or naming other codes than the meshes, a heart mesh without the shape keys of the heartbeat, any animation other than one named `beat`;
- **parameters in `heart.build.json` that do not work out**: a `base` object that does not exist, missing manifest titles, artery tubes, cuts or pieces of the conduction network that no entry names or two do, a network that does not reach its wall, frontal leads at other than the hexaxial angles, rings that are not in the frontal and the horizontal plane, a contraction that squeezes tissue so hard that it may fold.

The files beside the model are checked too: file names and UTF-8 JSON, the size of the infarct maps and of the zone atlas, the colours of the atlas against `heart.territories.json`, the arteries of the zones, and whether `heart.manifest.json` lists this set. With `--check` these are errors. A build only warns about them, because the maps and the atlas are made from the model it is about to write.

It warns about a missing `heart_real_myocardium` or `heart_real_veins`, a split rule that takes no piece, `base` meshes not listed in `parts`, objects outside the three collections, and a Blender version other than the one in `heart.build.json`. It refuses to delete anything in `export` it did not make. It writes GLB with +Y up, modifiers applied (unless a mesh has shape keys), textures embedded, and no Draco compression (the viewers have no Draco decoder).

### Build inside Blender: the CardioSim panel

Open `heart.blend`, then in the Scripting workspace open `shared/3d/tools/blender/build_heart.py` (Text › Open) and click Run Script. The 3D view's sidebar (press N) gets a **CardioSim** tab:

- **Rebuild** (optionally only up to a stage): fills `export` and shows it instead of `base`;
- **Check**: rebuild and check, the files beside `heart.glb` included; errors and warnings appear in the status bar and the Info editor;
- **Export heart.glb**: rebuild, check, write `shared/3d/heart.glb` and `heart.manifest.json`;
- **Review renders**: rebuild and render the review views;
- **Colour branches**: switch the 3D view to solid shading with each coronary code in its own colour;
- **Clear**: empty `export` and show `base` again.

Working with guides comes down to moving an object in `guides` and pressing Rebuild. While the panel is loaded, saving `heart.blend` empties `export` first, so press Rebuild after saving to see it again.

### After exporting

1. Run `node --test "shared/3d/runtime/*.test.mjs"`.
2. Rebuild the infarct maps if the outer skin's UVs or base colour changed, and the zone atlas if its shape or UVs changed (the two sections below).
3. Look at the model in the 3D preview tool and in the platform apps. Their own importers are not covered by these tests.
4. Commit what changed together: `heart.glb`, `heart.manifest.json`, `source/heart.build.json`, and `source/heart.blend` if `base` or `guides` changed. Git LFS keeps `heart.glb` (~36 MB) and `heart.blend` (~4.4 MB) out of the ordinary history.

Since 2026-12-02 `heart.glb` is the export of `heart.blend`; before, it was the 3ds Max file. The two hold the same geometry (every vertex of every mesh in the same place), materials and texture pixels, and the preview renders them the same, with one exception: the leads view now frames the scene about 16 % tighter. The 3ds Max file put `ECG_Leads_Text` under a pivot rotated by about 74°, which inflated the bounding box the viewers frame the leads view by. The Blender file has vertices in metres with plain node transforms, AO/roughness/metallic packed into one texture, mipmapped texture sampling, and is ~30 MB instead of ~38 MB. Its meshes carry the §4.1 names since plan stage 1; the 3ds Max names (`hear`, `heart_half`, `ECG_Leads_System`, `ECG_Leads_Text`, `Human_Silhouette`) are still classified the same way, so older files keep working.

### Review renders

`--review` (or Review renders) writes front, back, left and cutaway views of `export` as 1024² PNGs to `shared/3d/build/review/`, rendered with EEVEE in a temporary scene, for the customer to check anatomy without opening Blender. The cutaway view looks into the opening from the direction the viewers use (`computeCutawayViewDirection()`). It also writes 1600² `coronaries_*.png`: the branches coloured and labelled by code, on the opaque heart from five sides and, as `coronaries_tree_*`, with the heart almost transparent.

## Rebuilding infarct sidecar maps

Whenever `heart.glb` is replaced with a model that has a new UV layout, regenerate the three infarct maps beside it:

```bash
python -m pip install numpy pillow
python shared/3d/tools/make-heart-infarct-maps.py
```

or, with [uv](https://docs.astral.sh/uv/), without installing anything: `uv run --no-project --with numpy --with pillow python shared/3d/tools/make-heart-infarct-maps.py`. The script reads `shared/3d/heart.glb` (the outer skin: `heart_real_myocardium`, `heart_real_veins` and the `coro_*` branches) and overwrites `heart.healthy.jpg`, `heart.infarct.jpg`, and `heart.mask.png` deterministically. The names stay the same, so `heart.manifest.json` needs no update.

## Rebuilding the supply-zone atlas

Run it after `heart.glb`, `heart.territories.json` or the `territories` parameters change (no Blender needed):

```bash
python shared/3d/tools/make-heart-territories.py
```

It needs the same numpy and Pillow, writes `heart.territories.png` and updates `heart.manifest.json`. The zones are a schematic of the AHA 17-segment model laid on this model; the rules are at the top of the script. `territories` in `heart.build.json` holds what places them (points in glTF metres, like the sidecars):

- `axis`: the left ventricle's long axis, middle of the mitral ring to the apex; `apical_from` and `apex_from` are heights along it;
- `av_groove`: the ring of points where the ventricles begin; beyond it the atlas stays black;
- `exclude`: capsules over what hangs over a ventricle but is not one (the left atrial appendage, the root of the pulmonary trunk);
- `anterior_groove`, `posterior_groove`: the meshes that mark the interventricular grooves; `septal_band_mm` is the width of the strip that shows the septum;
- `free_wall_split`, `apical_split`: where the left ventricle's free wall turns from anterior to lateral and from lateral to the diaphragmatic surface (inferior and posterior), as fractions of the way from the anterior to the posterior groove (`apical_split` is the same for the apical segments);
- `posterior_to`: height along the axis below which the diaphragmatic surface is posterior (the posterobasal wall) and above which it is inferior;
- `septum`: how far back the LAD feeds the septum (`split`, the share of the way from the anterior to the posterior groove; below `apical_from` all of it) and how far apart its points stand (`spacing_mm`). The script finds the middle of the septal wall in the cutaway skin and writes it into `interior` of `heart.territories.json`, with points on the atrial side that belong to no zone;
- `bleed_px`: how far each zone's colour runs past the edge of a UV island, so that seams show no gaps.

Branch areas (entries of `heart.territories.json` with `parent`) are not drawn from these rules: each is the part of its trunk's zones that lies nearer to that branch than to any other artery along the surface. Their key colour is a shade of the parent zone's colour. The script reports how far each zone agrees with "the nearest artery along the surface"; `--nearest PATH` writes that second map to compare, and `--preview PATH` writes the atlas with the branch areas in contrasting colours.

### Shortening a branch

`coronaries.trims` in `source/heart.build.json` lists branches that are cut short, each as `{ "code", "at", "toward" }`: the faces of every `coro_<CODE>_*` mesh whose centre lies on the `toward` side of the plane through `at` are dropped (glTF metres). The first diagonal `D1` is trimmed so that it ends within the LAD zones, as the customer asked on 2026-12-15. The Blender export applies it after writing `heart.glb`; for a file that is already built (no Blender), and to check:

```bash
python shared/3d/tools/trim-coronaries.py
```

The tubes lie over an unbroken myocardium surface, so a cut leaves no hole. After a trim, rebuild the infarct maps and the atlas (the two sections above).

## Packing the set

The apps ship the set as one encrypted file, `heart3d.pak` (asset-spec §12), in the same container as the pathology and course packs. After the set is built and the tests pass:

```bash
python shared/3d/tools/pack-heart3d.py
```

It takes the files `heart.manifest.json` names, puts them at the root of a ZIP and has `Tools/ContentPacker` encrypt it to `Data/CurrentPackages/heart3d.pak` (outside git, like the other packs; `--output PATH` writes elsewhere). Then it reads the pack back: ContentPacker must list exactly those files and decrypt each one. Only a pack that passes replaces the old one, and the plain ZIP is deleted.

It refuses a set that is not whole: a file the manifest names is missing, a `heart.*` file is not in the manifest, a JSON is broken, or `heart.glb` is still a Git LFS pointer. `--check` only runs these checks and lists the files.

ContentPacker has to run: either prebuilt (in the repository root or `Tools/ContentPacker/bin`, or given with `--packer PATH`), or through the .NET 8 SDK with the Windows repository checked out in `Win/`, whose `CardioSimulator.Core` holds the cipher. Without them, `--zip PATH` writes just the ZIP, the same bytes on every run, to encrypt elsewhere with `ContentPacker pack heart3d.zip heart3d.pak`. That ZIP is not protected: do not ship it.

The preview keeps reading the open files; it does not read packs.

## Coordinate frame & mesh conventions

- **Axes (glTF 2.0):** right-handed, `+Y` up (base of the heart), `+Z` anterior (toward the viewer), `+X` subject's left; real-world scale in metres (~0.12 m).
- **Skins:** `heart_real_*` (whole outer heart: `heart_real_myocardium` and `heart_real_veins`) and `heart_cutaway_*` (cutaway interior). The `coro_<CODE>_*` branches belong to the whole heart: shown and hidden with `heart_real_*`, opaque in X-ray. The `cond_*` meshes lie inside the muscle and belong to neither skin. Scaffold meshes (`scaffold_silhouette`, `leads_electrodes`, `leads_labels`, `leads_axes`) are toggled separately by the viewer.
- **Sidecar tolerance:** every `.json` / image sidecar is optional; missing sidecars gracefully disable only the corresponding overlay/feature in the viewer.
