# Plan: 3D heart in the platform apps (work on the Windows PC)

**Created:** 2026-12-15
**Status:** IN PROGRESS (2026-12-16): steps 1 and 3 done, step 2 too but for the two dialog plans; Windows has steps 7
and 8 and most of step 5. Android draws the shared model with the shared runtime (step 6), checked so far only in a
desktop browser. It reads the pack too (step 7). Open: Android on a device (steps 4, 6 and 7), and in step 5 the title
and default view of the manifest.
**2026-12-17:** the shared model and runtime changed after the customer's answers (section 13). Windows has all of it
(`Win` `54abf40`, released in 1.0.1.951) and so does Android (`Android` `ea64bc9`), with the new controls of step 6; Android
is in no build for the customer yet and has not been checked on a device.
**2026-12-17, evening:** the model changed again after the customer's answers to the sheet of changes: SA node at the mouth of the
superior vena cava, more twist, 15 % more contraction (section 14). **Windows has it since 2026-12-18** (`Win` `280001c`, released in
1.0.1.953, checked on screen); Android not yet.
**Direction:** **shared/3d → Windows, Android** (Mac and Web: section 9)

Paths are relative to the `CardioSimulator\` folder, with `Win\` and `Android\` checked out inside it.
What the app must do is set by the [asset spec](../asset-spec-3d-heart.md); the stages (1–8) are those of the
[main plan](2026-12-3d-heart-asset-spec-conformity.md), whose §8 this file expands. Sizes compare the steps with
each other: S small, M medium, L large.

---

## 1. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| 1 | Set up the PC | S | — | the three checks in section 3 pass |
| 2 | Inventory of both apps | S | 1 | the "to check" cells in section 2 are filled in |
| 3 | Build `heart3d.pak` | S | 1 | the script reports every file decrypted; **closes the repository part of stage 7** |
| 4 | Try the current model in Windows and Android | S | 1 | results table in section 5 filled in; **decides how the apps play the heartbeat** |
| 5 | Windows: bring the viewer up to the current set | L | 2 | section 6 checks pass |
| 6 | Android: move to the shared runtime | L | 2, decision D1 | section 7 checks pass |
| 7 | Read `heart3d.pak` in Windows, then Android | M | 3, 5, 6 | the apps run with no open `heart.*` files in the release build |
| 8 | Conduction system, then heartbeat | M | 4 | section 8 |

Do 3 and 4 first: they are short, and 4 shows whether the apps can play the heartbeat clip. Steps 5 and 6 are
independent of each other.

---

## 2. Where things stand

"Shared" is `shared/3d/runtime/cardiosim3d.js` with the preview: it has everything below, tested, and is the
reference for both apps. The app columns were checked against the app code on 2026-12-16 (step 2). Windows released the
changes of section 13 in 1.0.1.951 and those of section 14 in 1.0.1.953 (2026-12-18). Nothing in the Android column has been checked on a
device: only in a desktop browser, on the files of the app, and by its unit tests.

| Feature | Shared | Windows | Android |
|---|---|---|---|
| Rendering | Three.js 0.170 | HelixToolkit.SharpDX, `Heart3DDialog.cs` | Three.js 0.170 in a WebView, `Heart3DViewer.kt` + `assets/heart3d/index.html` on the shared runtime (2026-12-16) |
| Current `heart.glb` (new mesh names, `coro_*` split out) | yes | yes (2026-12-16) | yes (2026-12-16), copied from `shared/3d` by Gradle |
| `heart.manifest.json` | yes | model and file names, out of the pack (2026-12-16); title and default view not used | model and file names (2026-12-16); title and default view not used |
| Coronary branches: pick, card, highlight | yes | yes, 1.0.1.945 | yes (2026-12-17), by a tap or from the list |
| Zones and infarct by artery, first version | yes | yes, 1.0.1.945 | yes (2026-12-17): artery, supply type, TIMI and zone overlay |
| Zones after the customer's answers of 2026-12-15 | yes | yes (2026-12-15) | yes (2026-12-17) |
| Wave does not run along the vessel tubes | yes | yes, 1.0.1.945 | the wave is off: no control for it |
| X-ray opacity 0.5 | yes | yes | yes |
| Lead axes `leads_axes` | yes (2026-12-15) | yes, in the ink of the theme (2026-12-17) | yes (2026-12-16); the dialog is always light |
| Conduction system `cond_*`, corrected nodes and wave | yes (2026-12-15) | yes (2026-12-16) | yes, without the wave (2026-12-16) |
| Heartbeat: clip `beat` in step with the ECG | yes (2026-12-16) | yes (2026-12-16) | yes (2026-12-16), off until switched on (2026-12-17) |
| Changes of 2026-12-17 (section 13) | yes | yes (2026-12-17) | yes (2026-12-17), but for the pins: the app has none |
| SA node, twist, stronger beat (section 14) | yes | yes (2026-12-18), 1.0.1.953 | not yet |
| Reading `heart3d.pak` | not planned | yes (2026-12-16) | yes (2026-12-16), not checked on a device |

Still to settle from step 2: two plans of 2026-09-22 contradict each other on the Android dialog.
[Left panel](sync/2026-09-android-3d-model-dialog-left-panel-controls-parity.md) says Windows was *finalized*
without a settings window; [settings overlay](sync/2026-09-android-3d-model-dialog-settings-overlay-parity.md)
says the opposite. Look at `Heart3DDialog.cs`, keep the plan that matches it and mark the other superseded.

---

## 3. Step 1: set up the PC

Needed: Git with **git-lfs**, the **.NET 8 SDK**, Node.js, Python 3.9+, Android Studio. Blender 5.3 only if the
model will be built here too; the Mac can keep doing that.

```powershell
git lfs install
git pull
git lfs pull
python shared\3d\tools\pack-heart3d.py --check
node --test "shared/3d/runtime/*.test.mjs"
dotnet --list-sdks
```

- The first check lists 11 files, 37.9 MB. It fails if `heart.glb` is only an LFS pointer.
- The tests: 86 in all, 86 pass, 0 fail.
- `dotnet` lists an 8.0 SDK, and `Win\src\CardioSimulator.Core` exists.

There is no separate test model any more: since stage 6 (2026-12-16) `shared/3d/heart.glb` itself has the heartbeat
clip. A copy of `shared/3d/build/probe/` from before that is out of date and can be deleted.

---

## 4. Step 3: build `heart3d.pak`

```powershell
python shared\3d\tools\pack-heart3d.py
```

It writes `Data\CurrentPackages\heart3d.pak` and reads it back through ContentPacker. Build the
pack again whenever the set changes.

**Done (2026-12-16):** 11 files, 34.6 MB, from the set of `e91d57e`. Read with the `EncryptedArchive` of the Windows app,
every file is the same as in `shared/3d`; a pack with one changed byte is refused (`AuthenticationTagMismatchException`).

The script takes a prebuilt ContentPacker from `Tools/ContentPacker/bin` if there is one, however old. After a change of the
cipher in `Win/src/CardioSimulator.Core/Data`, build ContentPacker again first.

Files are at the root of the pack: `heart.manifest.json`, the model, and what `files` in the manifest names.

---

## 5. Step 4: the current model in both apps

Load `shared\3d\heart.glb` as a model in Settings, in the Windows app and on a real Android device (if
Android has no such setting, put it in place of `heart.glb` in the assets of a debug build).
It has the conduction system of stage 4 and the heartbeat of stage 6. What is tested here is whether each app can read
them; the preview shows how they should look.

| # | Check | Windows | Android | If it fails |
|---|---|---|---|---|
| 1 | The model loads, textures in place | yes | | stop: compare with the preview first |
| 2 | The heart moves while conduction plays: clip `beat`, 0.8 s, two morph targets on 28 meshes | yes: the importer reads the clip and the targets. The app moves the vertices itself, see section 8 | | that app applies the morph offsets itself, from the two targets in the file |
| 3 | All layers move together; arteries stay on the wall | yes: whole, cutaway, sections, X-ray | | note which mesh stays behind |
| 4 | The 7 empties `cond_node_sa … cond_node_apex` arrive by name, with positions | yes; the app uses `heart.conduction.json` | | that app takes the path from `heart.conduction.json`, which holds the same places |
| 5 | The yellow `cond_*` meshes are bright (the Windows importer reads base colour only, no emission) and keep their UV map | the UV map is kept; the app draws them in a bright material of its own | | the app sets its own bright material for `cond_*`; without UV it cannot light them in step with the impulse |
| 6 | Arteries disappear in the cutaway view | yes | | fixed in step 5 or 6 |
| 7 | Leads view: axes visible, in the theme's ink like the rings; scheme framed well | framed well; the axes are dark on the dark theme | | fixed in step 5 or 6 |
| 8 | Android: smooth enough, no out-of-memory on the weakest supported device | — | | note the device; texture compression becomes a task |

Checks 2 to 5 decide how step 8 is done. A failure there is a result, not a blocker: write it down and step 8 takes
the other way. Put the filled table here and one line in the answers log, §4.

---

## 6. Step 5: Windows

The rules go into `CardioSimulator.Core` with tests, the drawing into `Heart3DDialog`. Port from the shared
runtime, not from prose: the functions below are small and free of Three.js.

| # | Feature | Port from | Watch out for |
|---|---|---|---|
| 1 | Manifest first: model, file names, titles, default view | `parseManifest`, `MANIFEST_FILE_KEYS` | without a manifest, fall back to the usual names |
| 2 | Artery meshes `coro_<CODE>_<n>` belong to the whole heart | `classifyMesh`, `resolveViewState` | shown and hidden with the outer skin, hidden in cutaway, solid in X-ray; `heart_real_myocardium` no longer contains them |
| 3 | Pick a branch by click or list: card, branch yellow, its parents orange | `parseCoronaries`, `coronaryLineage` | in X-ray the click goes through the wall |
| 4 | Zones and infarct by artery, with all rules of 2026-12-15 | `parseTerritories`, `parseTerritoryRules`, `occlusionEffect`, `buildZoneMask`, `softenMask` | branch areas (`parent`), right or left supply (`dominance`), `extraLeads` for LM; not shown on the cutaway skin |
| 5 | TIMI 0–3 | `timiSeverity` | 1 / 0.85 / 0.5 / 0, multiplied by the infarct slider; scar blocks the wave where mask × progress ≥ 0.4 |
| 6 | Wave solved on the muscle only; arteries and veins copy the time of the muscle under them | `nearestPointFinder`, commits `21f5f11`, `e1419b6` | otherwise vessels light late or never |
| 7 | `cond_*` is a role of its own | `classifyMesh`, `cutawaySurfaceMeshes` | unknown names count as outer skin, so until step 8 hide `cond_*`, or it will show in the wrong views and turn the cutaway camera |
| 8 | Lead axes | nothing to port: `leads_axes` counts as a lead mesh by name | recolour it for the theme with the rings and labels |

**Test values** for `CardioSimulator.Core.Tests`, produced by `occlusionEffect` from the current JSON files. Zones
of a trunk also include the areas of its branches. The default artery is LAD, the default supply is right.

| Artery | Zones, right supply | Leads, right supply | Left supply instead |
|---|---|---|---|
| LM | ANTEROSEPTAL, ANTERIOR, LATERAL + D1, D2, OM1, OM2 areas | I, aVR, aVL, V1–V6 | adds POSTERIOR, INFERIOR + PDA, PLB areas; adds II, III, aVF, V7–V9 |
| LAD | ANTEROSEPTAL, ANTERIOR + D1, D2 areas | V1–V4 | same |
| LCX | LATERAL + OM1, OM2 areas | I, aVL, V5, V6 | adds POSTERIOR, INFERIOR + PDA, PLB areas; adds II, III, aVF, V7–V9 |
| RCA | POSTERIOR, INFERIOR, RIGHT_VENTRICLE + AM, PDA, PLB areas | II, III, aVF, V3R–V6R, V7–V9 | only RIGHT_VENTRICLE + AM area; V3R–V6R |
| D1, D2 | own area | V1–V4 | same |
| OM1, OM2 | own area | I, aVL, V5, V6 | same |
| AM | own area | V3R–V6R | same |
| PDA | own area | II, III, aVF | same |
| PLB | own area | II, III, aVF, V7–V9 | same |

The customer has not signed the zones yet. Read everything from the JSON files and hard-code nothing, so that
corrections after the review need new files, not new code.

**Check:** Core tests pass; the dialog and the preview, side by side, show the same zones, leads and highlights for
LAD, LCX, RCA, D1 and PLB with right and left supply and TIMI 0 and 2.

---

## 7. Step 6: Android

**Recommended (D1): run the shared runtime in the WebView instead of porting each feature.** Android already draws
with Three.js, and `HeartModelDriver` takes `THREE` from the host page for exactly this use. It brings every
feature in section 2 at once, and later stages arrive with a file update. The
[August texture plan](../../Implementation/plans/sync/2026-08-android-3d-heart-texture-infarct-parity.md), not started
by its status, then becomes unnecessary.

1. Compare the Three.js in `assets/heart3d/vendor/` with 0.170.0, which the runtime is tested with; update it if
   older. The app must use its own copy: the preview loads Three.js from the internet, the app must not.
2. Move the inline page out of `Heart3DViewer.kt` into an asset file that imports `cardiosim3d.js`. The working
   example is `shared/3d/tools/preview/index.html`.
3. Keep `Heart3DController`'s `window.setXxx(...)` calls and point them at the driver's view state, so the Compose
   dialog changes little. Add calls for artery, supply type, TIMI, zone overlay and branch picking.
4. Have Gradle copy `shared/3d/heart.*` and the runtime into the assets at build time. No second copy in git.
5. Remove `conduction.js` once its functions are covered.

**Check:** the same side-by-side comparison as in section 6, on a device and offline (airplane mode); the app size
before and after is noted.

**Done (2026-12-16), but for the check on a device.** `Android` commit `3d9af4f`; the new calls of point 3 came on 2026-12-17
(`ea64bc9`, section 13).

- `copySharedHeart3d` in `app/build.gradle.kts` copies the set and the runtime. `Android` has to be checked out inside
  this repository, with the LFS files pulled; the build says so if not.
- The debug APK went from 79.3 to 65.5 MB.
- Whole heart, cutaway, infarct, lead scheme, X-ray, playback and "Edit pathway" were checked in a desktop browser, on
  the same page and files. The wave stays off.
- The cut position slider shows only where it does something; the cutaway of the model has a fixed opening.
- The old model was not in git. The one copy on the Windows PC is now in `Data/OldData/android-heart3d/`.

---

## 8. Steps 7 and 8

**Reading `heart3d.pak` (step 7).** Read `heart.manifest.json` first, then the files it names. Never write decrypted
files to disk.

- **Windows: done (2026-12-16).** `HeartManifest` and `HeartModelFiles` (Core, with tests) read the whole pack into
  memory when the 3D window opens, and refuse it whole if a byte is wrong or a file is missing. The build takes
  `Assets\heart3d.pak`, copied there by hand from `Data\CurrentPackages` (`Win/README_BUILD.md`); `Release` and
  `Limited` stop without it and no longer carry the open files. Checked on a published Release build: anatomy with
  pins, conduction with the heartbeat, LAD infarct and the zone overlay out of the pack; a damaged pack gives a
  message; a model from the Settings folder wins. Not in an installer yet.
- **Android: done (2026-12-16) but for the check on a device.** `Heart3DPackHandler` answers the page's requests for
  the files of the set out of the pack, decrypting them as they are read; the pack itself is read in place, inside the
  APK. Gradle puts `Data/CurrentPackages/heart3d.pak` into every build but debug, which keeps the open files. Nothing
  turns WebView debugging on, and it is off by itself in a build that is not debuggable.
  - Android could not read any pack before this: its key was a placeholder and the header was read in the wrong byte
    order, with the errors swallowed. So the bundled `Courses.pak` opens now for the first time.
  - Checked: unit tests on the real pack, on damaged ones and on `Courses.pak`; in a desktop browser the page drew the
    heart, the infarct and the cutaway with the files coming out of the pack through the app's own reader.
- **Both:** a model chosen in Settings wins, then the pack (D2). Open files only in development builds.
- **Check:** a release build contains no open `heart.*`; the heart looks the same as before; a damaged pack gives a
  message, not a crash.

**Conduction system and heartbeat (step 8).** On Android both come with the runtime. On Windows:

- **Conduction system** (ready in `shared/3d`): show `cond_*` in the cutaway, in X-ray and while conduction plays, also
  through the muscle in front of it, as `resolveViewState` and `_setupConductionMeshes` do. Light it by the arrival
  time in its UV map (`conductionArrivals`), in place of the moving ball. Take the phase caption from
  `conductionStageAt`.
- **Wave over the muscle:** atria from the SA node, ventricles only from the points of `cond_purkinje_*`
  (`solveChambers`, `_ventricularMask`). Check at 75 bpm: right atrium about 47 ms, apex 223, right ventricle 238, left
  ventricle 244.
- **Heartbeat:** the clip `beat`, the way section 5 showed to work. Find the place in the clip with `beatClipPosition`
  (do not just stretch the clip to the cycle, or the ventricles contract before or after the QRS), and move the anatomy
  pins with the wall as `movedPoint` does. Pause keeps the shape, reset returns to rest. Test values, ms into
  the cycle → ms into the clip: at 40 bpm 60 → 60, 245 → 245, 300 → 290, 400 → 371; at 75 bpm unchanged; at 120 bpm
  0 → 675, 245 → 245, 300 → 338, 400 → 507; at 180 bpm 0 → 562, 60 → 60, 245 → 245, 300 → 442.

**Done in Windows (2026-12-16).** The rules are in `HeartBeat.cs` (Core, with tests), the drawing in `HeartImporter.cs` and
`Heart3DDialog.Beat.cs`.

- HelixToolkit can morph a mesh on the graphics card, but not the section copies, the conduction tubes, the pins or
  the wave lines. So the importer takes the two targets and the curve of the clip out of the file, and the app moves
  the vertices of everything on screen by itself.
- Do not mark those meshes `IsDynamic`: HelixToolkit then writes into the buffer the last frame is still drawn from,
  and gaps flash between the triangles.
- The wave is solved on the heart at rest, wherever the beat has taken it.
- «No contraction» above the model holds the heart still, like the checkbox of the preview. Play now goes on from
  where it was paused; it used to start the cycle again.
- Release build on the development PC: about 56 frames a second for the whole heart (60 without contraction), 38 in
  the conduction view (50), 32 with the wave and its lines (40). Not measured on a weak PC.

---

## 9. Mac and Web

Not for the Windows PC.

- **Mac:** the app is Swift and needs a Mac to build. It has no 3D heart and no reader for packs yet. The likely way
  is Android's: the shared runtime in a `WKWebView`. It needs its own plan after step 6 shows how that works out.
- **Web:** the app (React) has no 3D heart. The preview page is a starting point, but a browser would need the decryption key,
  so a pack does not protect the model there. Decide how to protect it before planning the rest.

---

## 10. Decisions to make

| # | Question | Recommendation |
|---|---|---|
| D1 | Android: shared runtime, or port each feature by hand? | **Decided 2026-12-16:** shared runtime: one implementation to keep correct, and it is already tested |
| D2 | Is `heart3d.pak` shipped inside the apps or loaded by the user? | Inside, with the existing choice of a model in Settings on top. Windows and Android do this since 2026-12-16; Android has no such setting |
| D3 | Release the new zones before the customer signs the stage 3 sheet? | Build now, release after signing; only the JSON files and the zone atlas should change |

---

## 11. Not in this plan

- ECG signals for V3R–V6R, V7–V9 and the Nehb leads. Their axes and labels are on the model since 2026-12-17.
- ECG changes that follow the occluded artery (ST elevation in the affected leads, main plan §8): the zones already
  give the list of leads, but there are no signals for the new ones. It needs its own plan with a clinician.

## 12. Rules while working

- No branches: commit on `master` in `Android`, on `main` here and in `Win`.
- A fix to the rules goes into `shared/3d/runtime` with a test first, then into the apps.
- After each step, set its status here and correct section 2. Update `asset-spec` §17.5 when an app gains a feature.

---

## 13. Changes of 2026-12-17: what the apps need

The shared part of the [final-answers plan](2026-12-3d-heart-final-answers-plan.md) (steps D1–D5) is done: model, side files,
runtime, preview, tests. Windows followed on the same day.

**First, on the Windows PC:** build `heart3d.pak` again (section 4), copy it to `Assets` by hand (`README_BUILD.md`) and renew the
open set in `Assets/Models`, `heart.glb` included. The Android build takes the pack by itself.

### Windows

The rules go into `CardioSimulator.Core` with tests. Port from the runtime; the function is named in each row.

| # | What | Port from | Watch out for |
|---|---|---|---|
| 1 | Captions: `his` and `bundles` are “PR segment”, not “QRS” | `CONDUCTION_STAGES` | `HeartConduction.cs`; `purkinje` stays “QRS” |
| 2 | Contraction off by default in conduction mode | `resolveViewState` (`beat`), the preview's `viewState()` | two values in place of `_beatOn`, one for conduction mode and one for the rest; the button stays |
| 3 | Balanced supply | nothing: the list is built from the file | add the expected values below to the Core tests |
| 4 | Catalogue entries `pda`, `left_bundle_branch`, `right_bundle_branch` | `ANATOMY_GROUPS` | `HeartAnatomy.cs`, the same texts |
| 5 | Pins of the conduction system also in conduction mode | `isAnatomyPinShown` | today pins show in “Anatomy” only |
| 6 | Infarcted muscle stands still | `parseInterior`, `infarctReach`, `beatAmplitude`, `_updateHeld` | below |
| 7 | Infarct darkens on the cutaway | `_updateHeld` (`dead`), `_holdInfarct` | not on leaflets; none of it on a healthy heart |
| 8 | Valves | the clip itself: shapes 3 and 4 of `heart_cutaway_myocardium` | check that the importer takes four targets and their weights, and that other meshes still have two |
| 9 | Lead sets | `leadSetOfMesh`, `resolveViewState` (`extraLeads`, `nehbLeads`) | hide `*_extra` and `*_nehb` until asked for, and leave them out of the framing; a button “Additional leads” and a separate mode for Nehb, seen from `NEHB_VIEW_DIRECTION` |

**Row 6.** The app moves the vertices itself, so the factor belongs in `BeatingMesh.Pose` and `Move`, on the ventricular shape only;
`IsPosed` must also know the infarct, or the mesh will not follow the slider. Work out `infarctReach` once per artery and
supply type; only the factor changes with the slider and with TIMI. For the cutaway take the places of the leaflets with
`av_valves` at 1, as `_updateHeld` does. Pins and wave lines go through the same factor.

Expected values for the tests, from the runtime's own:

- full motion 1, in the zone: infarct 0 % → 1; 50 % TIMI 0 → 0.5; 100 % TIMI 0 → 0; TIMI 1 → 0.15; TIMI 2 → 0.5; TIMI 3 → 1;
- balanced supply: `LM` ANTEROSEPTAL, ANTERIOR, LATERAL, POSTERIOR + D1, D2, OM1, OM2, PLB areas, all 12 leads and V7–V9; `LAD` as
  before; `LCX` LATERAL, POSTERIOR + OM1, OM2, PLB areas, I, II, III, aVL, aVF, V5–V9; `RCA` INFERIOR, RIGHT_VENTRICLE + AM, PDA
  areas, II, III, aVF, V3R–V6R;
- valves at 75 bpm (share open, inlet / outlet): 100 ms 1 / 0, 270 ms 0 / 0, 430 ms 0 / 1, 600 ms 0 / 0, 740 ms 1 / 0.

**Done in Windows (2026-12-17)**, rows 1–9, `Win` `20b8835`–`54abf40`. The rules of rows 6 and 7 are in `HeartInfarct.cs` (Core, with
tests, also on the shipped model), the drawing in `Heart3DDialog.StillInfarct.cs` and `CutawayInfarct.cs`. Seen on screen in a Release
build: the leads in both themes, the pins and captions, the valves over a beat, a full infarct of the LAD standing still, the cutaway
in infarcts of the LAD and the RCA at 0, 50 and 100 %, in X-ray and with the wave switched on and off, balanced supply with the LCX.

- Row 8 did not work by itself: the importer makes an animation for each of the 32 moving meshes, all named `beat`, and the app took
  the first, which has two shapes. Now the one with the most shapes leads.
- Row 7: vertex colours replace the texture in HelixToolkit's material, they do not tint it. So the cutaway gets a map of its own,
  made from its albedo with the formula of the runtime, and a mask drawn from the vertices into its UV layout.
- The runtime's test of the layers in an infarct leaves the valve shapes out of its meshes; the runtime itself has them. With them
  `cond_internodal_3` and `cond_purkinje_left_net` come up to 1.9 mm off the cutaway, but only beside the leaflets, which leave the
  wall anyway. Elsewhere it is 1.2 mm at most.
- The Nehb labels are “(Неб)” in English too: the text is part of the model.

Frame rate on the development PC, old and new version measured in turn, twice, with the processor at 100 % from other work:

| View | Before | Now |
|---|---|---|
| Whole heart, contracting | 49 | 50 |
| Conduction mode, no contraction (the default now) | 45 | 39 |
| Conduction mode with contraction | 35 | 27 |

### Android

The runtime brings rows 1, 3 and 6–9; rows 4 and 5 are about the pins, which the app does not have. The app itself needed a switch
for the contraction and the controls still missing from step 6.

**Done (2026-12-17)**, `Android` `ea64bc9`:

- «С сокращениями» / “Contraction”, off until switched on: the app has no modes, so one switch holds for every view.
- The occluded artery, the type of supply, the TIMI flow, the list of the zones and leads that follow from them, the zone overlay with
  its legend; a coronary branch picked by a tap or from the list, with its card; buttons for the additional and the Nehb leads, never
  both at once. Labels as in Windows.
- The app knows no arteries, types or zones of its own. The page reads them from the files of the set and reports them to the dialog
  (`Heart3DState.kt`), so corrected files need no new code here either.
- The dialog takes the width of the window now, its two columns of controls scroll, and the cutaway moved to the left one: the old
  width had no room for the names of the arteries.
- Picking a branch or the zone overlay closes the cutaway, as in Windows; hiding the lead scheme puts the additional sets away too.

**Checked:** 124 unit tests, five of them new, on the calls between the app and the page and on what the page reports; a debug build of
both editions. In a desktop browser, on the files taken out of the built APK: the switch while playing and paused; infarcts of the LAD, LCX and RCA with each type of supply at
TIMI 0 and 2 (zones, leads and darkened branches are those of section 6 and of the balanced type above); TIMI 3; the overlay; both lead
sets; the cutaway in an infarct of the LAD; a branch picked by a click, with a drag and a click beside the heart; “Edit pathway”.

**Not checked on a device:** the new dialog has only been compiled, so its layout, scrolling and lists are unseen; nor the tap of a
finger on the thin branches (it counts up to 10 px beside one), the speed and the memory. Look first at the pause when another artery or
type of supply is picked while the infarct shows: the runtime works out anew which muscle stands still, and that took about 1 s on the
development PC while other builds were running.

### Manuals

**Done (2026-12-17)** in text and PDF, with the pins and the additional leads besides. The version at the top of each is still that of the
last pictures: correct it with the first build that has these changes. The wording was:

| Where | Now | Then |
|---|---|---|
| RU, «Увидеть, как бьётся сердце», п. 1 | «Режим (1) может быть любым» | «В режиме «Проводящая система» сердце при этом неподвижно: там сокращение включают отдельно, кнопкой **«С сокращениями»** над моделью» |
| RU, the same, п. 4 | «Чтобы следить только за импульсом, нажмите **«Без сокращений»**…» | «В остальных режимах остановить сердце можно кнопкой **«Без сокращений»**; лента продолжит идти» |
| RU, table of problems, «Сердце в окне «3D» не бьётся» | — | add: «В режиме «Проводящая система» это нормально: сокращение там выключено, пока вы его не включите» |
| EN, “See the heart beat”, 1 | “Any view (1) will do” | “In the “Conduction system” view the heart stays still: there you turn the contraction on yourself, with **“Contraction”** above the model” |
| EN, the same, 4 | “To follow only the impulse, click **“No contraction”** (9)…” | “In the other views **“No contraction”** (9) stops the heart while the strip keeps running” |
| EN, table of problems, “The heart in the “3D” window does not beat” | — | add: “In the “Conduction system” view this is normal: contraction is off there until you turn it on” |
| Both, the cutaway | — | the valves open and shut; an infarcted wall is dark and does not move |

---

## 14. Changes of 2026-12-17, evening: SA node, twist, contraction

Plan: [answers to the sheet of changes](2026-12-3d-heart-changes-sheet-answers.md). Source: `main` of this repository at `67f0e2c`
(pushed). The shared part is done: model, side files, tests, `shared/3d/tools/measure-heart-beat.py`.

**What the apps get.** New `heart.glb`, `heart.conduction.json` and `heart.anatomy.json`; the other eight files of the set are
byte for byte the same as before. **The runtime has no new rule, so the apps have no code to port.** Their work is the new pack, a search
for copies of what changed, and a look at the screen. Not checked: the Win and Android repositories are not on the Mac where this was
written, so every "if" below is a thing to look up there, not something known.

### What changed in the files

| | Before | Now |
|---|---|---|
| `sa` in `heart.conduction.json`, and the `sa_node` pin in `heart.anatomy.json` | [−0.0304, 0.0088, −0.0042] (the pin has the same point) | **[−0.0485, 0.032, −0.0076]** (29.8 mm away, at the mouth of the superior vena cava) |
| `arrivalMs` of the seven nodes | 0, 60, 100, 170, 190, 210, 245 | the same |
| Length of the straight stretch `sa` → `atria` (`ConductionPath.Sample`) | 12.8 mm | **41.3 mm**; `atria` → `av` is 8.9 mm as before |
| Meshes | 40, `cond_*` 15 + 7 locators | the same names; `cond_internodal_1`, `_2`, `_3` and `cond_bachmann` have more triangles |
| Triangles, `heart.glb` | 174 596; 36.1 MB | 178 852; 36 331 080 bytes, SHA-256 `a2f98710308025014ee18c677ece211693e5c5c38e43ca397b25bc432234310f` |
| Beat clip | 25 frames, 4 shapes on the cutaway, 2 on the others | the same; the shapes are 15 % larger for the ventricles and turn more |
| Times along `cond_bachmann` (the U of its UV map) | 0–39 ms | 0–83 ms |
| Times along `cond_internodal_1` and `_2` | 0–100 ms | 0–100 ms; the first ≈ 12 ms is the new stretch from the node |

### Steps on the Windows PC

1. **Get the set.** `git pull` in this repository, then `git lfs pull` (`heart.glb` is an LFS file; the packer refuses a pointer). Check
   `shasum`/`Get-FileHash -Algorithm SHA256 shared\3d\heart.glb` against the table.
2. **Build the pack.** `python shared\3d\tools\pack-heart3d.py` (section 4): 11 files, about 38.1 MB. It reads the pack back; a failed run
   leaves the old pack alone. Copy `Data\CurrentPackages\heart3d.pak` to the Windows app's `Assets` by hand (`Release` and `Limited` read the pack) and renew
   `Assets/Models` with the three changed files (a Debug build reads them open, section 8). The Android build takes the pack from
   `Data/CurrentPackages` by itself; its debug build keeps the open files, so renew those wherever it reads them if that is the build you run.
3. **Look for copies of what changed in `Win`** (and in `Android`, for the same words):
   ```powershell
   git -C Win grep -n -e "0\.0304" -e "0\.0088" -e "-0\.0042" -e "0\.03040" -e "sa_node"
   ```
   Expected places: `HeartAnatomy.cs` if it keeps its own pins (then set `sa_node` to the new point), a Core test that checks the `sa`
   anchor, and `Assets/Models`. The beat needs no search: the app plays the clip and holds no copy of the descent, the inward motion or
   the twist.
4. **Core tests with the new values.** If a test reads `heart.conduction.json` from the shipped model, it needs nothing. If one has the
   numbers typed in, use these (metres, the glTF frame of the files):
   - `sa` anchor [−0.0485, 0.032, −0.0076]; `ConductionPath.Sample(0 ms)` gives it; at 30 ms (half way to `atria`, [−0.0212, 0.001, −0.0085])
     it gives [−0.03485, 0.0165, −0.00805]; at 60 ms the `atria` anchor;
   - the node anchors other than `sa` are unchanged, and so is `arrivalMs` of all seven.
   If the Windows solver of the wave is tested on the whole skin, the runtime gives these times (ms) at the anatomy pins; the C# solver
   should land within a few ms of them. The ventricles and the other pins do not move (`apex` 223, `left_ventricle` 244, `right_ventricle` 238).

   | Pin | `svc` | `right_atrium` | `pulmonary_veins` | `left_atrium` | `aorta` | `pulmonary_trunk` | `sa_node` |
   |---|---|---|---|---|---|---|---|
   | before | 33 | 47 | 41 | 55 | 35 | 49 | 2 |
   | now | **25** | **59** | **59** | **82** | **88** | **98** | 1 |

   The test of the layers in an infarct (a conduction mesh against the cutaway muscle, with the valve shapes): the amplitude is 15 % larger, so its
   deviations are about 20 % larger. The runtime's own measure of it, with the valve shapes in: 0.72 → 0.86 mm farther than 5 mm from a
   leaflet, 3.4 → 4.1 mm beside one. Windows measures differently (1.2 and 1.9 mm in section 13), so widen its two limits by a factor of
   1.2, not to the numbers above.
5. **Look at the screen**, the dialog beside the preview (`?mode=conduction&view=anterior` and `?mode=anatomy&view=anterior&beat=1&cutaway=1&t=0` and
   `&t=560`):
   - the SA node, pin 1, at the mouth of the superior vena cava; four strands run from it side by side down the front of the right atrium;
   - **the moving pulse** (`Pathway` on): it now goes 41 mm in a straight line from the node to the `atria` anchor, which the wall does not
     follow. A rough measure on the shared model puts it between 3 mm outside and 6 mm inside the outer skin: the stretch
     crosses the groove between the vein and the appendage, so in the middle it may show over the wall. If that looks wrong in the dialog, say so before changing anything:
     the same happens in the preview, so a fix belongs in the shared runtime (`sampleConduction`) with a test first, and then in
     `ConductionPath`;
   - at 560 ms the left wall is thick and the cavity small, the arteries lie turned; the cutaway of the dialog and of the preview agree;
   - the wave in conduction mode: the atria light from the vein downwards, the left atrium last; the ventricles as before;
   - the frame rate in the three views of section 13, measured the same way as there (old and new in turn). The clip has the same size and the
     triangles grew by 2.4 %, so no change is expected; write down the numbers if there is one.
6. **Manuals.** The text of both manuals names the pins without saying where they are, so it stays. The pictures of the conduction view show
   the node where it was: take them again when a build with these changes goes to the customer (`Docs/UserManual_RU`, `Docs/UserManual_EN`,
   `shots.json`).
7. **Close it.** Set the status at the top of this plan and §2, add what was found here (the way section 13 does), and update the rows of [the asset spec](../asset-spec-3d-heart.md) §17.6 that say the apps do not have
   the SA node, the twist or the stronger beat yet (the two "Подпись врача …" rows) with the commits.

### Done when

The pack is built from `67f0e2c` and read back, the Windows dialog shows the node at the mouth of the vein and the stronger, turned beat, the
Core tests pass with the values above, the pulse has been looked at, and this section has the commits and the frame rates.

### Done in Windows (2026-12-18)

`Win` `280001c` (model files and tests), released in **1.0.1.953** (`d5a2e58`), on Google Drive the same night. Android: not done.

- **Set and pack.** `heart.glb` has the SHA-256 of the table. The pack: 11 files, 35.4 MB, SHA-256 `21d6e444bbf2c058…`, read back
  whole; the installer of 1.0.1.953 carries this file and no open `heart.*`. `Assets/Models` differed from `shared/3d` in exactly the three
  files of the table. Shared runtime tests on this PC: 87 of 87 (one fails on its 2 s time limit when other builds load the processor).
- **Search.** The old point was only in `Assets/Models`. `HeartAnatomy.cs` keeps texts, no positions; no Core test had the anchor typed in.
- **Core tests.** Two tests failed exactly where the plan said: the right atrium lit at 59.1 ms (47 expected) and `cond_bachmann` ran to
  83.2 ms (39). The wave test now checks all pins of the table (`sa_node`, `svc`, `right_atrium`, `pulmonary_veins`, `left_atrium`,
  `aorta`, `pulmonary_trunk`, and the ventricles as before): the C# solver is within 3 ms of each, and in the order vein, right atrium, left
  atrium. A new test checks the `sa` anchor, the `sa_node` pin on it, its place at the mouth of the vein (the runtime's own condition),
  the 41.3 mm to `atria` and the seven times. The test of the layers in an infarct passes with its limit unchanged (1.5 mm on everything
  more than a leaflet's motion from the wall), so it was not widened. `ConductionPath.Sample` is in the App project, which has no tests; it
  interpolates linearly, which gives the point of the plan at 30 ms.
- **Screen**, 1.0.1.953 unpacked from its MSI, English, dark theme, beside the preview:
  - pin 1 at the mouth of the superior vena cava, the strands from it down the front of the right atrium, Bachmann's bundle across: the
    same as the preview;
  - the moving pulse (Anatomy, playing, 0.01×): from the node in a straight line down across the right atrium to the `atria` point, in even
    steps over 60 ms, then on to the AV node. The dialog always draws this pulse over the tissue, so the stretch that runs up to 3 mm outside
    the wall cannot look different there. Nothing looks wrong;
  - cut in half, a slowed cycle: near 560 ms the apex has risen, the cavities are small, the left wall is thick and the lower part has
    turned; the preview at `t=560` shows the same, the right bundle's loop and Bachmann's bundle bent alike;
  - the wave in conduction mode: it starts at the vein, runs down the right atrium, reaches the left atrium last, then the ventricles from
    the apex as before.
- **Frame rate**, the Release build with a frame counter added in a scratch copy, the pack of 1.0.1.952 and the new one in turn, twice, on a
  quieter PC than in section 13 (the processor at 12–59 % from other work before each run):

  | View | Before | Now |
  |---|---|---|
  | Whole heart, contracting | 60, 60 | 54 (the processor at 59 %), 60 |
  | Conduction mode, no contraction (the default) | 53, 54 | 51, 56 |
  | Conduction mode with contraction | 42, 42 | 39, 38 |

  The whole heart is held by the 60 Hz screen either way. Conduction with contraction lost about 3 frames a second: the app moves the
  vertices of the conduction meshes itself, and the four strands near the node have more triangles now.
- **Manuals (step 6), 2026-12-18.** Neither manual had a picture of the conduction view, so none showed the old node; step 6 assumed one. The
  pictures of the 3D chapter, «Анатомия» / “Anatomy” and the infarct, were taken again from 1.0.1.953 in both languages (the Russian ones
  were from 1.0.1.945, without «Без сокращений»), and a new picture of the conduction view, pin 1 at the mouth of the vein, joined
  «Узнать, из чего состоит проводящая система» / “See the parts of the conduction system”. The Russian text now numbers «Без сокращений» (9)
  as the English one does and says where the supply type and TIMI are set; its note about 1.0.1.945 is gone. The version at the top of each
  manual stays that of the other pictures (1.0.1.945 and 1.0.1.949). The PDFs are in `Win/docs` and beside the installer on Google Drive;
  the installer of 1.0.1.953 itself still carries the PDFs it was built with.
