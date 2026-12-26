# Plan: 3D window in the app's own design, with one artery list, a clear cut button and a four-chamber cut

**Created:** 2026-12-26
**Status:** NOT STARTED
**Sources:** the customer's voice and text messages of 2026-12-24 (the voice messages were transcribed, so a quote may
miss a word); backlog items VLN-0058 to VLN-0061 in `vln-hub`; the code and the model as they were on 2026-12-26
**Direction:** **shared/3d → Windows → Android** (Mac and Web have no 3D heart)

Paths are relative to the `CardioSimulator\` folder; `App/` stands for `Win/src/CardioSimulator.App/` and `Core/` for
`Win/src/CardioSimulator.Core/`. Sizes compare the steps with each other: S small, M medium, L large. The window these
fixes are about was built by [the plan of the two-pane window](2026-12-3d-window-ecg-and-orchestra.md).

Three names used below:

- **the page**: `shared/3d/tools/preview/index.html`. It is the preview, and also the window the Android app shows.
- **the outer skin**: `heart_real_myocardium`, the heart from outside. It has no chambers inside.
- **the opened skin**: `heart_cutaway_myocardium`, the model's second skin, with chambers, septa and valves. The artist
  has cut its front left side away.

---

## 1. What the customer asks for

| Part | Backlog | The customer's words, in short | What it means for the app |
|---|---|---|---|
| A | VLN-0059 | «Второй список убрать, поставить чекбокс "видимость", так же, как зоны кровообращения» | In ACS («ОКС») one list picks the artery. A check box shows or hides it on the heart |
| B | VLN-0060 | «Нажимаешь на разрез — и показываем вот этот стандартный, первый, а потом все остальные» | A press on the cut button cuts the heart at once. The other cuts come after it, in one list |
| C | VLN-0058 | «Привести в наш общий дизайн», «от синих кружочков избавиться», «как у интерфейса ЭКГ, кнопки нижние и т. д.» | The window looks like the ECG screen, its bottom bar too. No blue circles |
| D | VLN-0061 | «Не увидел разреза "четырёхкамерная"… и оба предсердия, и оба желудочка» | A new cut that shows both atria and both ventricles at once |

The four-chamber view is known from ultrasound, but ultrasound itself is not asked for: the customer calls it a
separate speciality.

---

## 2. Where the app stands

| Topic | Today | Where |
|---|---|---|
| Look of the window | A palette of its own: solid blue buttons (`#5B9BD5`, darker when on), a cream card, a blue description card. The main screen has flat buttons, lists as pills with a thin edge, hairlines between groups, and green `#33A06A` for what is on | `App/Controls/Heart3DDialog.cs` (`Cream`, `Blue`, `IconButton`, `FunctionButton`, `StyleModeButton`), `Heart3DDialog.Layout.cs` (`TabButton`, `BarButton`). The main screen: `App/Controls/Tab.xaml`, `MonitorControlPanel.xaml`, `App/Theming/AppTheme.cs` |
| Blue circles | In three places: the numbered pins of Anatomy and Conduction; «СА», «АВ», «ЛН», «ПН» in «МурМур»; the pins of `heart.hotspots.json`. The orientation cube is blue too, with an English "F" | `DrawAnatomyPins` (`Heart3DDialog.Anatomy.cs`), `DrawPlacePins` (`Heart3DDialog.Orchestra.cs`), `UpdateHotspotMarkers` (`Heart3DDialog.cs`); on the page `.pin`, `.pin.place`, `updatePins` |
| ECG paper | Always pink with a black trace. The main screen has the paper picked in the settings: cream with a teal trace (the default), blue-grey, pink, or the black bedside sheet | `PaperColor`, `GridFine`, `GridBold`, `TraceInk` in `Heart3DDialog.EcgPane.cs`; `App/Rendering/EcgColors.cs` |
| Artery lists in ACS | Windows has two, «Артерия» and «Коронарная ветвь», with **the same 11 arteries** (checked on the shipped model). Each changes the other: a branch picked in the second also becomes the blocked artery, and a choice in the first clears the second. Only the second lights the branch up, opens its card and turns the heart. The page has one list in ACS already | `Heart3DDialog.Territories.cs` (`_occludedCombo`), `Heart3DDialog.Coronaries.cs` (`BuildCoronaryControls`, `SelectCoronary`); on the page `#occluded`, `#coronary` (in Anatomy) |
| Cut button | In Windows «Срезы» only opens a list: a button «Разрезать», then three planes. Conduction has three more cuts in the bar itself, under «Разрез»; its «По центру» is the same cut as «Разрезать». The page is built the same way, but its button is called «Разрез» | `BuildViewControls` (`Heart3DDialog.Layout.cs`), `BuildConductionControls`, `SelectCutPreset`, `ToggleCutaway` (`Heart3DDialog.cs`); on the page `#cutBtn`, `#cutFly`, `#cutPresets`, `selectCutPreset` |
| View of the half cut | Windows leaves the view as it is («Разрезать») or turns to the front («По центру»), where the chambers are seen at a slant. The page turns into the opening, where both ventricles and the septum are in full view | `CutPresetViewDirection`; `cutViewDirection` in `cardiosim3d.js` |
| What the planes cut | In Windows «По желудочкам» and «По волокнам Пуркинье» slice the opened skin and fill the cut faces. The frontal, sagittal and axial planes slice the outer skin, so they show no chambers. On the page **every** plane slices the outer skin, and the faces stay open. No cut slices the conduction system, in either viewer | `SlicesAuthoredCutaway`, `BuildCutRepresentation`; `resolveViewState` and `apply` in `cardiosim3d.js` |
| One table of cuts? | No: each viewer has its own, and they differ. The Purkinje plane has another direction in Windows than on the page. No C# test covers cuts, because the table is inside the window | `CutPresetNormal` (`PurkinjePlaneUp`); `CUT_PRESETS`, `computeCutPlaneSpec` |
| Android | The page always opens light, whatever theme the app has, because it is only given the language and the heart rate. The frame around it is white | `Heart3DViewer.kt`, `Heart3DDialog.kt`, `TeachingScreen.kt` |

---

## 3. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| A | ACS: one artery list and the check box «Видимость» | S | — | the checks of section 4 pass |
| B | One «Разрез» button: the standard cut at once, all the others in its list | S | — | the checks of section 5 pass |
| C1 | Plates in the app's look instead of the blue circles | S | — | the checks of section 6.1 pass |
| C2 | The whole window in the look of the main screen, with its ECG paper and, on Android, its theme | M | C1 | the checks of section 6.2 pass |
| D1 | The four-chamber cut; every plane shows chambers | M | B | the checks of section 7.1 pass |
| D2 | The outer wall of the left ventricle, missing in the opened skin | L | D1, the answer to Q3, Blender 5.3 | the checks of section 7.2 pass |
| M | Both manuals and the texts of the description card | S | with each build | pictures and words match the build |

A, B and C1 do not depend on each other. They come first because they are small and the customer has been told that the
cuts, the buttons and the circles are being changed. Suggested builds: **first** A + B + C1, **second** C2 + D1. All four
requests are then met. D2 is an improvement for later, and only if the customer misses it (section 7.2).

Each step goes to the page first, with a test where it changes a rule, then to Windows. Android gets it with the page
and needs a build.

---

## 4. Part A: one artery list in ACS

«Коронарная ветвь» goes away. A check box **«Видимость»** / "Visibility" stands right after the list «Артерия», in the
look of «Зоны кровоснабжения». Its tooltip says what it does: «Выделить артерию на сердце» / "Highlight the artery on
the heart". Nothing is lost, because the two lists hold the same arteries.

| The user | The app |
|---|---|
| ticks it | the artery of the list lights up as a picked branch does today, and the heart turns to it. A cut heart becomes whole: only the outer skin has separate arteries |
| clears it | the highlight goes; the infarct, the zone and the ECG stay as they are |
| picks another artery | that artery is the blocked one; with the tick on, the highlight and the view follow |
| presses a branch on the heart | as today: it becomes the blocked artery and its card opens. The list and the tick follow |
| presses beside the branches | as today: highlight and card go, and so does the tick |

The tick is off at first, like that of the zones. The highlight is drawn over the darkening of the blocked artery, so with
the tick on one does not see the artery darken.

**Steps**

1. **Page.** The check box after `#occluded`. It needs no new state: ticked means that `state.coronary` is the blocked
   artery. `selectCoronary` gets an option that leaves the card closed.
2. **Windows.** `BuildCoronaryControls`, `_coronaryCombo` and `SyncCoronaryCombo` go; `Heart3DDialog.Territories.cs` gets
   the check box beside `_occludedCombo`. `_coronarySelection` stays the one state behind the tick, the highlight and the
   card. The handler of `_occludedCombo` keeps the highlight when the tick is on, instead of clearing it.
3. **Texts.** `Core/Domain/HeartModeGuide.cs` (`Acs`) sends the user to «Коронарная ветвь», so it has to change. The
   page's `GUIDE` gets a sentence about the tick.

**Checks:** with each of the 11 arteries, the tick changes nothing on the ECG and in the infarct; list, tick and a press
on the heart always name the same artery; a cut and the X-ray view behave as before; the bar of ACS is one line shorter
than in the manual's picture (`heart-acs.png`).

---

## 5. Part B: the cut button

The button is called **«Разрез»** / "Cut" in both viewers. It is green while the heart is cut.

- **A press on a whole heart** shows the standard cut at once, turns the heart so that one looks into the opening, and
  opens the list with that cut marked.
- **A press on a cut heart** only opens the list. Nothing else changes.
- The list is the same in every mode. It stays open while the user tries one cut after another.

| # | In the list | English | Today |
|---|---|---|---|
| 1 | Стандартный | Standard | «Разрезать», and «По центру» in Conduction |
| 2 | Четырёхкамерный | Four-chamber | new, with step D1 |
| 3 | По желудочкам | Ventricles | only in Conduction |
| 4 | По волокнам Пуркинье | Purkinje fibers | only in Conduction |
| 5 | Фронтальный | Coronal | «Плоскость среза» |
| 6 | Сагиттальный | Sagittal | «Плоскость среза» |
| 7 | Аксиальный | Axial | «Плоскость среза» |
| — | Целое сердце | Whole heart | the second state of «Разрезать» |

The slider for the position of the plane stays under the list and shows for cuts 2 to 7. The row «Разрез» leaves the bar
of Conduction, which makes room there. What each mode opens with does not change: Conduction with the standard cut,
Anatomy with a cut only for a structure inside the heart, a case of hypertrophy with its own cut, the rest with the
whole heart.

**Steps**

1. **Runtime.** One `CUT_ORDER` in `cardiosim3d.js` instead of `CONDUCTION_CUT_ORDER` and `ANATOMICAL_CUT_ORDER`, and the
   new name of `center`. A test holds the order: the standard cut is first.
2. **Page.** `#cutBtn` calls `selectCutPreset('center')` when the heart is whole, then opens `#cutFly`. The check box
   «Разрезать» and the row `#cutPresets` go.
3. **Windows.** The flyout's `Opening` event calls `SelectCutPreset(CutPreset.Center)` when the heart is whole. The list
   comes from one array. `CutPresetViewDirection` gives `CutOpeningDirection()` for the standard cut; that function
   exists already, for the cases of hypertrophy.
4. **Texts.** `HeartModeGuide.Conduction` names the group «Разрез»; say where the cuts are now.

**Checks:** in every mode one press shows the standard cut and the next press changes nothing; every cut can be picked in
every mode, and «Целое сердце» undoes each; the camera stays put in the leads scheme, as today; after a change of mode the
heart is as that mode opens; with «Видимость» or the zones ticked, a cut hides them and the whole heart brings them back.

---

## 6. Part C: the design

### 6.1 Plates instead of blue circles (C1)

A **plate** is a small square with rounded corners in the look of the main screen's lists: white with a thin grey edge in
the light theme, dark with a grey edge in the dark one, the number in the text colour. The picked plate is green with
white text, and the name of the structure stands beside it in the same look. A plate behind the muscle stays faded, as
today.

- The same plate goes into all three places. In «МурМур» it is wider and holds «СА», «АВ», «ЛН», «ПН» as now.
- **The numbers stay for now.** The list «Структуры» has the same numbers. And the marks of the conduction system stand
  too close for names: the AV node and the bundle of His are 6 mm apart, and their circles touch already at the first
  zoom. Short names (ПП, ЛЖ, СА-узел) are question Q2: 14 of the 21 marked structures have one in
  `Core/Domain/HeartAnatomy.cs` already.
- **The orientation cube** in Windows gets grey faces with letters in the language of the interface (`ViewCubeTexture`,
  one picture with six faces in a row). The page has no cube; it has the list «Виды».

**Checks:** no blue mark is left in any mode, in either theme, in Windows and on the page; every plate can be pressed and
still tells its name to assistive tools (`AutomationProperties`); in Conduction plates 3 and 4 can both be hit at the
first zoom.

### 6.2 The window in the look of the main screen (C2)

| Part of the window | Today | Becomes |
|---|---|---|
| Background | cream card, dark card | the page background of `AppTheme`; the heart and the ECG are two panels with a thin edge |
| Tabs of the modes | solid blue | flat; the open mode is green with white text |
| Buttons of the bars | solid blue | flat, a light fill under the pointer, green while on; hairlines between the groups |
| Lists | light pills already | edge, corners and dark colours from `AppTheme` |
| Description card | solid blue with white text | a panel with a thin edge and the theme's text colours |
| ECG paper | pink, black trace | the paper picked for the main screen, with its trace colour |

**Steps**

1. **Windows, colours.** The window's own set (`Cream`, `Blue`, `BlueHover`, `BluePressed`, `CardDark`, `PanelDark` and the
   rest) goes, and `AppTheme` takes its place.
2. **Windows, buttons.** Change the few functions that make the controls (`IconButton`, `FunctionButton`, `TabButton`,
   `BarButton`, `StyleModeButton`), not each control. **Keep real `Button`s** and give them the look of `Tab`. Do not
   swap them for `Tab`: it answers only to a tap, so the window would lose the keyboard and the button role it has now.
3. **Windows, paper.** `MainScreen` passes `EcgColors.Palette(mode.GridScheme, mode.BlankSheet)` to
   `Heart3DDialog.ShowAsync`, and the ECG pane draws with it. The red of the pen, of the marked rows and of the notes has
   to be readable on all four papers, the black one too.
4. **Page.** The same colours in the variables of its `:root`, light and dark; the dusty red accent and the blue go. A
   new parameter `paper` picks one of the four papers.
5. **Android.** `Heart3DViewer` passes `dark` and `paper` too, taken from the app's settings through `TeachingScreen`.
   `Heart3DPageTest` lists the parameters and changes with it. The frame and the spinner of `Heart3DDialog.kt` take the
   theme's colours. In the app the page's own ☾ goes away, because the app's setting decides.

**Checks:** before starting, list the controls of every mode; afterwards each is still there and does the same. Look at
all five modes in both themes and both languages, at the sizes the window was checked at before (1600×930, 1093×614,
1000×720, 800×500, 800×1000), and with each of the four papers. `0x5B, 0x9B, 0xD5` no longer occurs in
`Heart3DDialog*.cs`.

---

## 7. Part D: the four-chamber cut

### 7.1 The plane (D1)

**It works with the model as it is.** A plane through the two inlet valves and the apex passes within about 2 mm of the
centre of all four chambers. Drawn from the model by a script on 2026-12-26, the cut shows both atria, both ventricles,
the mitral and the tricuspid valve and both septa. Section 14 has the numbers.

- **Defined by the model, not by fixed numbers.** Both viewers put the plane through three pins of `heart.anatomy.json`:
  the mitral valve, the tricuspid valve and the apex. The apex pin exists. The valves have no pins yet; their places are
  in `shared/3d/source/heart.build.json`. A new model then brings its own plane.
- **Seen face-on**, with the atria at the top and the right heart on the left, as in an anatomy atlas.
- **It slices the opened skin**, with filled faces. Windows can do that already. On the page both are new.
- **The frontal, sagittal and axial planes slice the opened skin too.** Drawn the same way, all three then show chambers,
  with no work on the model. The price: the separate coronary arteries and the colours of the zones are only on the outer
  skin, so these three cuts no longer show them (decision 6).
- **The conduction system lies on this cut.** The bundle of His, the right branch and the stem of the left one run within
  about 3 mm of the plane, and no cut slices them, so the cut is useful in Conduction too. The SA node and the paths over
  the atria stand up to 27 mm in front of it, because the muscle around them is gone, as with the other planes today.
- **Names on the cut** (our addition): the four chambers get a second place, inside, for when a plane cuts the heart.
  Without it the pins of the ventricles are hidden there, and four others, that of the right atrium among them, would
  hang in the air where the heart has been cut away.

**Steps**

1. **Data.** In `heart.anatomy.json`: pins for the four valves, and an optional second place `cut` for the four chambers.
   A reader that does not know `cut` skips it.
   - `package.test.mjs` and `acceptance.py` of the Blender build want every pin within 3 mm of its skin. The middle of the
     mitral valve is 3.7 mm away, so its pin goes 1 mm towards the leaflet: (0.0083, −0.0025, −0.0104). The places from
     the build file do for the other three.
   - They measure only `position`. The places in `cut` are in the middle of a chamber and must stay out of that check.
   - Describe both in `Docs/asset-spec-3d-heart.md` §9.1, and change the test that counts 21 pins.
2. **Runtime.** The preset `four_chamber` and its plane from the pins in `computeCutPlaneSpec`; in `resolveViewState`
   every plane slices the opened skin when the model has one. Tests: the plane is within 3 mm of the four centres in
   `heart.build.json`; the opened skin is up for every cut.
3. **Page, filled faces.** The renderer needs `stencil: true`: three.js 0.170 leaves it off. Then the usual two stencil
   passes over the skin and one face in the plane, in the red Windows uses. The passes have to follow the heartbeat, or
   the face stands still while the wall moves.
4. **Pins behind the muscle.** To find what hides a pin, both viewers also count the half that has been cut away
   (`updatePins` on the page, `IsAnatomyPinOccluded` in Windows). They have to skip that half, as a tap does already.
5. **C#.** The table of cuts moves out of the window into `Core/Domain` (order, names, plane, view, which skin). The
   runtime's test writes `cuts.reference.json`, and a C# test must agree with it, as for the ECG and the sounds. This
   also settles the Purkinje plane: take the one of Windows, which was fitted to the fibres of this model.
6. **Windows.** The new preset, all planes on the opened skin, the second place of the pins. `IsCutOff`, made for
   «МурМур», says which pins are in the half that is gone. The pins of the conduction system stay: it is not sliced, and
   three of them are 1 to 2 mm in front of this plane.

**Checks:** the first look at the cut shows four chambers, two valves and two septa, in Windows and on the page; it works
in every mode, with the heartbeat, the X-ray view, the wave, an infarct and the slider of the plane; no pin of the muscle
hangs in the air; the frame rate on the PC with Intel UHD graphics is no lower than in «По желудочкам»; the C# table
agrees with the reference file. A clinician looks at the picture before the build goes out.

**A limit that stays:** a filled face has one colour. An infarct, the zones and the wave show on the walls beside it, not
on the face itself, as in «По желудочкам» today.

### 7.2 The outer wall of the left ventricle (D2, only if the customer wants it)

The artist cut the front left side of the opened skin away, and with it most of the outer wall of the left ventricle in
this plane: 98 of the 384 mm of the outline, from below the valve to the apex. On the picture the wall is still there,
but a little deeper than the plane and in the pale colour of the artist's cut. The four chambers read well without a
repair. Turning or moving the plane does not close the gap: the best of the planes tried still lacks 53 mm and makes the
other chambers smaller.

**What it takes.** A piece of wall over the gap: its outside is the outer skin, it is about 10 mm thick near the base and
6 mm near the apex (read off the edge of the artist's cut), and it is closed on all sides, so that its faces fill.

1. A new part in the Blender build (`shared/3d/tools/blender/cardiosim_heart`), named so that no viewer takes it for the
   opened skin: **no "cutaway" in the name**, or it would show in the standard cut and close its opening.
2. A role of its own in `classifyMesh` and in `Core/Domain/HeartMeshes.cs`: up only while a plane cuts the heart.
3. It has to follow all that moves or colours the wall: the heartbeat, the infarct, the wave, hypertrophy.
4. A clinician confirms the thickness.

The build needs Blender 5.3, which is not installed on this computer. `shared/3d/README.md` has the commands for Windows and
macOS.

**Checks:** in the four-chamber plane the outline of the left ventricle is closed; the standard cut looks exactly as
before; the acceptance check of the Blender build passes.

---

## 8. Platforms

| App | What it gets | Note |
|---|---|---|
| Shared runtime and the page | everything, first | the reference for the rules, and the page for a quick look in a browser |
| Windows | everything | |
| Android | everything, with the page | a new build, plus theme and paper from the app (C2). So far the page has been checked only in a desktop browser at phone and tablet sizes, never on a device |
| Mac, Web | nothing | no 3D heart there |

---

## 9. Decisions to make

| # | Question | Recommendation |
|---|---|---|
| 1 | Do the small fixes wait for the big ones? | No. A, B and C1 go out first; C2 and D1 follow |
| 2 | Numbers or short names on the plates? | Numbers now: they match the list and they fit. Names if the customer asks for them (Q2) |
| 3 | Does the tick «Видимость» open the card of the artery too? | No. It lights the artery up and turns the heart to it. The card opens on a press on the heart, or with «Описание» |
| 4 | One list of cuts for all modes, or the conduction cuts only in Conduction? | One list. The customer asks for one button with all the others behind it, and the cut across the ventricles is useful in Anatomy as well |
| 5 | Which way does the standard cut face? | Into the opening, as on the page. From the front, as in Windows now, the chambers are seen at a slant |
| 6 | Do the frontal, sagittal and axial planes go on slicing the outer skin? | No. On the opened skin they show chambers. They lose the separate arteries and the zone colours, which the whole heart shows better anyway |
| 7 | The four-chamber plane: fixed numbers in both viewers, or three pins of the model? | Three pins. The viewers cannot drift apart, and the valves get the pins they lack |
| 8 | ECG paper of the 3D window: pink, or that of the main screen? | That of the main screen. The customer names the ECG screen as the model (Q4) |
| 9 | Is the missing wall built before the cut goes out? | No. The cut shows the four chambers without it. Ask with a picture (Q3) |

---

## 10. Questions for the customer

None of them holds up A, B, C or D1. Send them with pictures of the first build.

| # | Question | По-русски |
|---|---|---|
| Q1 | Is the half cut the "standard" one that opens at a press? | Стандартный разрез — это нынешний «Разрезать» (половина сердца)? Он будет открываться сразу по нажатию, а остальные — в списке |
| Q2 | On the plates that replace the circles: numbers as now, or short names? | Вместо синих кружков ставим плашки в стиле кнопок ЭКГ. На них номера, как сейчас, или короткие названия (ПП, ЛЖ, СА-узел)? |
| Q3 | The four-chamber cut shows all four chambers, but the outer wall of the left ventricle lies a little deeper than the plane. Leave it, or build the wall? | В четырёхкамерном разрезе видны все четыре камеры, но наружная стенка левого желудочка видна чуть глубже плоскости разреза. Оставить так или достроить стенку в модели? |
| Q4 | The ECG in the 3D window takes the paper of the main screen instead of the pink one. Is that right? | Лента ЭКГ в 3D-окне будет такой же, как на главном экране (сейчас она всегда розовая). Так и нужно? |

---

## 11. Risks

| Risk | What to do about it |
|---|---|
| Restyling breaks a control in a window of about 4,200 lines and nine more files | Change the makers of the controls, not each control; compare the list of controls before and after (6.2) |
| An old WebView gives no stencil buffer | Ask the context for it; without it the faces stay open, as they are now |
| Colours made for pink paper are hard to read on black or cream | Check the marked rows and the notes on all four papers |
| The two viewers drift apart again | One reference file for the cuts, checked on both sides (7.1, step 5) |
| The app shows an old model | A change in `shared/3d/heart.*` also needs the copies in `App/Assets/Models` and a new `Data/CurrentPackages/heart3d.pak` (`shared/3d/tools/pack-heart3d.py`) |

---

## 12. Not in this plan

- Ultrasound: pictures, a probe, or its orientation of the heart.
- The same blue in other places: the electrodes window (`ElectrodesDialog.cs`) and the value cards on the trace
  (`MonitorView.cs`, `EcgRenderer.cs`). The customer spoke only of the 3D window.
- A plane that the user turns by hand.
- An infarct, the zones or the wave on the filled faces.
- The branch list of the page in Anatomy: the customer's remark is about ACS.

## 13. Rules while working

- No branches: commit on `main` here and in `Win`, on `master` in `Android`.
- **Other work is unfinished in the same folders.** On 2026-12-26 `Win` has 14 changed or new files that are not committed,
  `Tab.xaml(.cs)` among them, `Android` has `Tab.kt`, and this repository has `shared/i18n`. Commit only the files of this
  plan, and take the look of `Tab` as it is after that work.
- A rule goes into `shared/3d/runtime` with a test first, then into the apps. The tests:
  `node --test shared/3d/runtime/*.test.mjs` here, `tests/CardioSimulator.Core.Tests` in `Win`, the unit tests in `Android`.
- Check the Windows window with App Clicker, as `Win/CLAUDE.md` asks. On this computer it is in
  `D:\Automation_projects\App_Clicker`, not on the `E:` drive that file names.
- The manuals are `Docs/UserManual_RU` and `Docs/UserManual_EN`. The 3D chapter names «Срезы», the numbered pins and the
  supply zones, and has four pictures of this window (`heart-*.png`). Each folder has a file on how to change its manual.
- After each step, set its status at the top of this file and correct section 2.

## 14. Notes: how part D was measured

Read from `shared/3d/heart.glb` by scripts on 2026-12-26. Nothing was changed, and none of it has been seen in the app
yet. Metres; x to the subject's left, y up, z to the front.

- **Places** (`heart.build.json`, `beat`): mitral valve (0.0075, −0.002, −0.01), tricuspid valve (−0.021, −0.007, 0.0045),
  aortic valve (−0.0162, 0.0125, −0.0047), pulmonary valve (−0.0062, 0.0353, −0.0025). They are 3.7, 1.0, 0.7 and 1.4 mm
  from the nearest corner of the opened skin. The apex pin of `heart.anatomy.json`: (0.0409, −0.0333, 0.0284).
- **The plane proposed**, through the mitral pin moved by 1 mm, the tricuspid valve and the apex pin: normal
  (0.146, 0.831, 0.537), offset −6.5 mm. The centres of the chambers lie at −1.8 mm (left ventricle), −2.1 (right
  ventricle), −0.9 (left atrium) and −1.7 (right atrium). It is turned by 18° from the Purkinje plane of Windows.
- **The gap in this plane:** 98 of 384 mm of the outline. Over the whole skin about 73 of 427 cm² of the outer surface are
  missing, 58 cm² of them in one patch: the front of the left ventricle, the outflow of the right one and the front of
  the pulmonary trunk.
- **Other planes tried:** turned by up to 45° in steps of 5° and moved by −6 to +2 mm, each chamber keeping at least 60 %
  of its opening. The best one still lacks 53 mm.
- **The opened skin is a closed body** (no open edges), so its cut faces can be filled.
- **Pins in front of the plane**, where the muscle is cut away: aorta 37 mm, superior vena cava 32, right atrium 8, base of
  the heart 5. Of the conduction system: SA node 22 mm, bundle of His 1.9, its two branches 1.2 each.
