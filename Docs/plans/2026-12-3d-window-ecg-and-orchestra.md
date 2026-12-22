# Plan: 3D window with two panes, an ECG that follows the heart, and the "Orchestra" mode

**Created:** 2026-12-21
**Status:** IN PROGRESS
- **E1 done** 2026-12-21: the engine `shared/3d/runtime/cardiosim-ecg.js`, its numbers `shared/3d/heart.ecg.json`
  (a draft), the tests `cardiosim-ecg.test.mjs` and the reference `ecg.reference.json` (section 15).
- **A1 built** 2026-12-21 in `shared/3d/tools/preview/index.html`, on the engine of E1 instead of the old one-lead
  formula; not yet shown to the customer.
- **E2 done** 2026-12-21: the C# mirror `Win/src/CardioSimulator.Core/Domain/HeartEcg.cs` and `EcgRhythm.cs`; its tests
  replay every case of the runtime's `ecg.reference.json` and agree (section 15).
- **Review sheet** 2026-12-21: [3D_Heart_Review_Window_ECG_RU.pdf](../3D_Heart_Review_Window_ECG_RU.pdf), in two parts: the
  window of A1 with questions Q1–Q10 for the customer, and the draft numbers of E1 (the normal 12 leads, intervals, the
  six other places a beat can start, the rules of the pauses) for the clinician to sign. Not yet sent.
- **A2 built** 2026-12-21 in the Windows window (`Heart3DDialog.Layout.cs`, `Heart3DDialog.EcgPane.cs`, `WrapRow.cs`),
  on the timeline of E2; checked on screen in both languages, both themes and five window sizes (section 15). Built
  at the owner's word before the customer's word on A1: what the customer says to Q1–Q10 goes into both.
- **C1 sheet ready** 2026-12-21: [3D_Heart_Review_Infarct_ECG_RU.pdf](../3D_Heart_Review_Infarct_ECG_RU.pdf), from draft
  rules in `heart.ecg.json` `infarct` and `infarctChanges()` in the runtime, with tests; the recordings of the 28
  infarcts counted (section 15). Not yet sent; C1 is done when the clinician signs.
- **Q answered** 2026-12-22: the customer returned the first sheet with every row ticked and answered Q1–Q10 (section 11).
  No clinician has signed: everything clinical stays a draft, and the app says "Draft ECG".
- **C2 built** 2026-12-22 in the preview and in Windows: the trace follows the artery, the supply type, the flow and the
  slider. On the draft numbers of C1, at the owner's word ("complete the feature"); the signature still has to come.
- **O2 built** 2026-12-22 in the preview and in Windows: the tab «МурМур» / "Murmur" with taps, 27 ready-made cases, the
  waves, a short ischaemia, thicker walls, tones and murmurs (section 15).
- **C3 built** 2026-12-22: V7–V9 and V3R–V6R as a third view of the ECG pane.
- **P built** 2026-12-22: the Android app shows the preview's page itself. Compiled, and its page checked in a desktop
  browser at phone and tablet sizes; not on a device.
- **O1 sheet ready** 2026-12-22: [3D_Heart_Review_Orchestra_RU.pdf](../3D_Heart_Review_Orchestra_RU.pdf), with C3 in it. Not
  yet sent. **Still open: the clinician's signature on both sheets (C1, O1/C3), and a customer build.**
- **M done** 2026-12-22: the 3D chapter of both manuals with new pictures. Their version and build lines wait for the build.

**Sources:** the customer's four messages and hand sketch, passed on 2026-12-21
([sketch](../Concept/3D%20window%20layout%20sketch%202026-12-21.jpg)); the code as it was on 2026-12-21.
**Direction:** **shared/3d → Windows → Android** (Mac and Web have no 3D heart: section 9)

Paths are relative to the `CardioSimulator\` folder. Sizes compare the steps with each other: S small, M medium,
L large. Everything clinical in this plan (which leads change, in what order, what a tapped region gives) is a
**draft for a clinician to sign**, as the zone and branch files already are.

---

## 1. What the customer asks for

| # | Idea | The customer's words, in short | What it means for the app |
|---|---|---|---|
| 1 | New layout of the 3D window | The function menu goes to the top (anatomy, conduction, leads, ACS), the settings to the bottom. Two large panes: the heart and the ECG | The left rail goes away. The ECG stops being a thin band under the heart and gets half of the window |
| 2 | One point on both panes | "A point that runs both there and there and, depending on the work of the heart, draws the ECG" | A marker travels through the heart while a second one writes the ECG trace at the same instant. The trace is produced by what the heart is doing, not played beside it |
| 3 | A new mode, "Murmur heart orchestra" / "Электрический оркестр сердца" | Press or "pluck" a region of the heart and see the answer on the ECG. A single beat or a continuous one. A flash of the impulse. Every region, conductor, muscle or coronary artery has its own impulse on the ECG. Ready-made cases: flutter, fibrillation, extrasystole; and what a hypertrophied heart shows | The student starts the impulse by hand and sees where it is born and how it looks on the ECG |
| 4 | The ECG changes with the infarct | "The ECG rhythm has to change in step with the infarct. It can be taken from the database, but I think it can be generated for the current kind of infarct." Teachers show where the infarct is and how it reads and changes on the tape | In the ACS mode the trace follows the chosen artery and the stage of the infarct |

The sketch shows three tabs at the top (the text names four), the heart on the left with a point near the top of
the right atrium and a line down to the apex, the ECG on the right with a point on the P wave, and five buttons
along the bottom.

All four ideas rest on the same thing: **the ECG has to be produced from the state of the heart**. Today it is
not (section 2). That is why the plan builds one ECG engine first and hangs the layout, the infarct and the
Orchestra on it.

---

## 2. Where the app stands

Read from the code on 2026-12-21; corrected after E1, A1, A2 and C1 the same day, and after C2, C3, O2 and P on
2026-12-22.

| Topic | Today | Where |
|---|---|---|
| Modes | Five tabs: Anatomy, Conduction, Leads, ACS and, since O2, «МурМур» / "Murmur" (`Heart3DMode.Orchestra` in the code) | `Win/src/CardioSimulator.App/Controls/Heart3DDialog.cs` (`Heart3DMode`, `SetMode`), `Heart3DDialog.Layout.cs` (`BuildHeader`) |
| Layout | Since A2 (Windows) and A1 (preview): tabs on top, the heart and the ECG as two panes with a divider, a bar at the bottom (run · controls of the mode · view). Long lists and the cut controls open from bar buttons as flyouts; the description is a floating card, as before | `Heart3DDialog.Layout.cs` (`BuildCard`, `BuildPanes`, `BuildBar`) |
| ECG band | Since A2 an ECG pane in both: one large lead or all twelve, from the engine of E1 (C# mirror of E2 in Windows), written by a point. Since C3 a third view has V7–V9 and V3R–V6R. The old one-lead formula stays in `cardiosim3d.js` only as the timing of a normal beat | `Heart3DDialog.EcgPane.cs`, `EcgRhythm.cs`; `cardiosim-ecg.js`; the old `buildEcgTiming`, `ecgSampleAt` |
| Heart and ECG in step | Yes: one timeline drives the impulse in the conduction system, the contraction clip and the trace; since A2 in Windows it is the rhythm of E2, with a rate slider (40–180 per minute) and a reset | `_timeMs`, `ShowInstant` in `Heart3DDialog.EcgPane.cs`, `Heart3DDialog.Beat.cs`, `HeartConduction.cs` |
| A point on the heart | Both, since A1 and A2: a point in every mode, along the nodes, fading at the ventricles during T and waiting at the SA node in diastole (the proposal of Q4), drawn above the numbered pins | `markerAt()` in `cardiosim-ecg.js`; `HeartEcg.MarkerAt`, `PlaceMarker` in `Heart3DDialog.EcgPane.cs` |
| Wave over the muscle | Yes: arrival times solved over the surface from the conduction nodes, off the UI thread and cached; an infarct blocks the wave | `EikonalSolver.cs`, `SolveWavefront` |
| Infarct | Artery, supply type, TIMI flow, development 0–100 %. Colour, zones, a wall that stops moving. Each zone lists its ECG leads; two zones list only leads outside the standard 12 (section 7.1) | `Heart3DDialog.Territories.cs`, `HeartInfarct.cs`, `shared/3d/heart.territories.json` |
| Infarct on the ECG | Since C2 in every app: the occluded zones, the slider and the TIMI grade change the waves of the coming beats; the note over the trace names the zone, the stage and the leads. Draft numbers that wait for the clinician | `infarctChanges()` in `cardiosim-ecg.js`; `EcgInfarct.cs`, `SyncInfarctOnEcg` in `Heart3DDialog.EcgPane.cs`; `heart.ecg.json` `infarct` |
| Starting an impulse by hand | Since O2: a tap on the heart or a button of the list «Места» / "Places", once or again and again | `EcgRhythm.play()`, `regionOfTap()`; `Heart3DDialog.Orchestra.cs` |
| Other rhythms in the 3D window | Since O2: 27 ready-made cases, made by the engine. The app's rhythm database is not connected to the 3D window | `heart.ecg.json` `cases`, `beats`; `EcgCases.cs` |
| Infarct recordings in the database | The customer's list names 28: anterior, septal, anteroseptal, lateral, anterolateral, inferior, inferoposterior, each plain, with ST elevation, recent and old. Counted in C1: only "acute anterior" (3 in the shipped pack, 40 in the 30,000 pack) and "side wall" (6 / 86) have recordings, and "side wall" is doubtful (section 15); no stage is labelled | `Docs/Concept/Акронимы инфарктов (детальная привязка).txt`; `Data/CurrentPackages/*.pak` manifests |
| Android | Since P: the preview's page itself in a WebView, with the whole window in it; the dialog is only its frame | `shared/3d/tools/preview/index.html`; `Heart3DViewer.kt`, `Heart3DDialog.kt` |
| Earlier decision | "ECG changes that follow the occluded artery" were left out of the platform plan as needing "its own plan with a clinician" | [platform apps plan](2026-12-3d-heart-platform-apps.md) §11 |

All four ideas are built (2026-12-22). What is left is outside the code: the clinician's signature, and a build for the
customer.

---

## 3. The approach: one timeline, two drawings

```
 what the user set                 beat events                    two drawings of the same events
 ┌──────────────────────┐      ┌───────────────────┐      ┌─────────────────────────────────────┐
 │ mode, heart rate     │      │ when, where born, │ ───► │ heart: marker, lit path, wave, beat │
 │ infarct: artery,     │ ───► │ which way it runs,│      └─────────────────────────────────────┘
 │   stage, flow        │      │ what is damaged   │      ┌─────────────────────────────────────┐
 │ Orchestra: tap, case │      │                   │ ───► │ ECG: every lead, marker on the trace│
 └──────────────────────┘      └───────────────────┘      └─────────────────────────────────────┘
```

A **beat event** says when an impulse starts, in which region, which path it takes and what state the muscle is in.
The heart and the ECG are both drawn from the list of events. The two markers cannot drift apart, because neither
is the source of the other.

A recording from the database cannot do this: it has no marks for where the impulse is at each instant, so the
heart could only be played next to it, not in step with it. That is the main reason for decision D2.

---

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| Q | Send the questions of section 11 to the customer; find the clinician who signs | S | — | answers to Q1–Q6 at least |
| A1 | Layout as a clickable page in the 3D preview | M | — | the customer has seen it in a browser and agreed or corrected it |
| E1 | ECG engine in the shared runtime: 12 leads, beat events, tests | L | — | section 6 checks pass |
| E2 | The same engine in C#, checked against the same numbers | M | E1 | the C# tests read the runtime's reference file and agree |
| C1 | Infarct on the ECG: table of changes, signed | M | Q, E1 | the clinician has signed the review sheet |
| C2 | Infarct on the ECG in the preview, then Windows | M | C1, E2 | section 7 checks pass |
| C3 | Leads V7–V9 and V3R–V6R, for the posterior and right ventricle infarcts | M | C2 | those two zones show in their own leads |
| A2 | Windows: the new frame of the window, two panes, both markers | L | A1 agreed, E2 | section 5 checks pass |
| O1 | Orchestra: regions and their answers, signed | M | Q, E1 | the clinician has signed the review sheet |
| O2 | Orchestra in the preview, then Windows | L | O1, A2 | section 8 checks pass |
| P | Android: page layout and the new runtime | M | A2, C2, O2 | the app builds and its page works in a desktop browser, as the earlier Android steps were checked |
| M | Manuals RU and EN, strings in `shared/i18n` | S | each release | pictures and text match the build |

A1 and E1 can start today and do not depend on each other. A1 is cheap and settles the layout before any WinUI
work. Suggested releases for the customer: **first** A2 + C2 (new window, infarct on the ECG), **second** O2
(Orchestra).

---

## 5. Part A: the layout

### 5.1 Proposal

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ [Anatomy] [Conduction] [Leads] [ACS] [Orchestra]                    [?]  [Close] │  modes
├───────────────────────────────────────┬──────────────────────────────────────────┤
│                                       │  Lead: [II ▾]   [1 lead | 12 leads]      │
│              3D heart                 │                                          │
│                                       │        ECG, written by the marker ●      │
│           ● marker on the path        │                                          │
│                                       │  speed and gain of the paper             │
│  (description card, as today)         │                                          │
├───────────────────────────────────────┴──────────────────────────────────────────┤
│ [▶ Play] [Speed] [Rate] │ controls of the mode … │ [Beat] [X-ray] [Cut] [Descr.] │  settings
└──────────────────────────────────────────────────────────────────────────────────┘
```

- **Top:** the modes as tabs, in the customer's order. Orchestra is the fifth (decision D5).
- **Middle:** two panes with a divider the user can drag; half each to begin with. Below about 1100 px of width the
  ECG goes under the heart, as today.
- **Bottom:** on the left what runs the cycle, in the middle the controls of the active mode (today's rail section),
  on the right what changes the view in every mode. Long lists (structures, arteries) open as a flyout from a
  bottom button, because a bar cannot hold them.
- **ECG pane:** one large lead with a choice of lead, or all 12 stacked, which a tall pane suits. In the ACS mode
  the leads of the affected zone are marked.

### 5.2 The two markers

- **On the heart:** a bright point that follows the impulse: SA node, atria, AV node (where it waits), bundle of
  His, branches, Purkinje fibres, ventricular muscle. The lit conduction system and the wave stay as they are.
- **On the ECG:** the trace is written from left to right by a point, as on a monitor, and what was written a
  screen ago is wiped ahead of it (decision D6). The point is at the sample that belongs to the instant shown on
  the heart.
- **After the QRS** the impulse has nowhere further to go, yet the trace goes on to the T wave. Proposed: the
  heart marker fades into the ventricular wall, the wall glows through repolarisation, and the marker comes back
  at the SA node for the next beat (question Q4).
- A pause holds both; a drag on the ECG moves both (new: today the cycle cannot be dragged, only paused).

### 5.3 Steps

1. **A1, preview.** Rebuild the frame of `shared/3d/tools/preview/index.html`: tabs on top, two panes, bottom bar,
   both markers on today's one-lead formula. Put it before the customer with the questions of section 11.
2. **A2, Windows.** Move the frame of `Heart3DDialog` out of the 4,900-line file into its own partials
   (`Heart3DDialog.Layout.cs`, `Heart3DDialog.EcgPane.cs`) while rebuilding it. The mode sections keep their
   controls and move from the rail to the bottom bar. The 3D view itself is not touched.
3. Check the smallest window the app allows and both themes; check with App Clicker as `Win/CLAUDE.md` asks.

**Checks:** every control of today's rail is reachable in the new frame (list them from `BuildContent` before
starting, tick them after); both markers stand still on pause and agree at P, at the R peak and at the end of T
at 40, 75 and 180 per minute; the window works at the smallest size and in both themes and languages.

---

## 6. Part E: the ECG engine

One set of pure functions, first in `shared/3d/runtime` (with tests), then mirrored in
`Win/src/CardioSimulator.Core/Domain` (the rule of the platform plan, §12).

- **Input:** a list of beat events, the state of the muscle (infarct zones and stage, hypertrophy), the lead.
- **Output:** the value of that lead in mV at any instant, and for the heart: which region the impulse is in.
- **How:** today's formula, grown from one lead to twelve. Each lead has its own sizes of P, Q, R, S, T and a
  level for the ST segment; a beat born elsewhere, or damaged muscle, changes those numbers by rule. The numbers
  live in a new file of the set, `heart.ecg.json`, listed in the manifest, so a clinician's correction is a
  change of data and not of code.
- **Leads:** the 12 standard ones first. III, aVR, aVL and aVF are computed from I and II (as `DerivedLeads.cs`
  does), so they can never contradict each other. V7–V9 and V3R–V6R are step C3; the Nehb leads are not in this
  plan.
- **One answer on every platform:** the runtime's tests write a reference file (events in, samples out); the C#
  tests read it and must agree to a small tolerance. A rule changed in one place and not the other then fails a
  test instead of reaching the customer.

**Checks:** normal sinus rhythm gives today's lead II unchanged; Einthoven's law holds at every sample; the trace
is continuous across a change of rate and across beats of different origin; C# agrees with the reference file.

**Kept apart on purpose:** a physical model, in which the leads are computed from the wave over the muscle and the
positions of the electrodes on the model. It would give the Orchestra any point of the heart for free, but the
model has a surface and no wall thickness, and a believable QRS is not certain. Try it for two or three days after
E1 (decision D4); the plan does not depend on it.

---

## 7. Part C: the ECG follows the infarct

### 7.1 What changes

Draft, to be signed in step C1. The second column is what `heart.territories.json` lists today; the third is new
and would be added there as `reciprocal`.

| Zone (artery in the right type) | Leads in the file | Opposite changes, proposed |
|---|---|---|
| Anteroseptal (LAD) | V1–V4 | II, III, aVF |
| Anterior (LAD) | V1–V4 | II, III, aVF |
| Lateral (LCX) | I, aVL, V5, V6 | III, aVF |
| Inferior (RCA) | II, III, aVF | I, aVL |
| Posterior (RCA) | V7–V9 | V1–V3 as a mirror: ST lower, R taller |
| Right ventricle (RCA) | V3R–V6R | — |
| Left main | aVR (`extraLeads`) | ST lower in many leads |

Three things follow from the file as it is:

- **The posterior and right ventricle zones name no lead of the standard 12.** On a 12-lead ECG a posterior
  infarct would show only by its mirror in V1–V3, and a right ventricle infarct not at all. So the first release
  needs the mirror, and V7–V9 and V3R–V6R should follow closely (step C3, decision D9). Their axes are on the
  model already.
- **The two LAD zones list the same leads**, so the ECG could not tell an anterior infarct from an anteroseptal
  one, while the customer's list of infarcts has separate entries for septal, anterior and anteroseptal. The clinician decides
  whether to split them (for example V1–V2 and V3–V4).
- The supply type already moves zones between arteries, and the ECG follows the zones, so it follows the supply
  type with no further work.

### 7.2 How it changes over the slider

Today's slider is "development of the infarct, 0–100 %". Proposed reading, as stages (question Q5):

| Slider | Stage | In the zone's leads |
|---|---|---|
| 0 | Healthy | normal |
| to 25 % | First minutes | tall, pointed T |
| to 60 % | Acute | ST rises and takes in the T; ST falls in the opposite leads |
| to 85 % | Subacute | a pathological Q forms, R shrinks, ST comes down, T turns negative |
| 100 % | Old | Q stays, ST on the baseline, T negative or back to normal |

**TIMI flow:** today the grade scales how much of the infarct develops (0: all of it, 1: 85 %, 2: half, 3: none).
Proposed for the ECG: grades 0 and 1 give the table above; grade 2 gives ST depression or a negative T instead of
ST elevation, which is what the app's own description says of a partial occlusion; grade 3 leaves the ECG normal,
as it leaves the heart (question Q6).

### 7.3 Steps

1. **C1.** List which of the 28 infarcts of the customer's list have a recording in the pack. Write the table of 7.1 and 7.2 with numbers
   (mm of ST, depth of Q) as a review sheet in Russian, in the form of the earlier 3D sheets, with pictures from
   the engine. The clinician signs or corrects.
2. **C2.** `heart.ecg.json` gets the signed numbers; the preview, then Windows, redraw the leads when the artery,
   supply type, flow or slider changes. Change the text in `HeartModeGuide.cs` that says the strip does not change.
3. **Check against the database:** for each recording that exists, the generated ECG of the matching zone and stage
   must agree with it lead by lead in the direction of ST, the presence of Q and the sign of T (STEMI ↔ acute,
   recent ↔ subacute, old ↔ old). This is where the database is used (decision D2).
4. **C3.** Leads V7–V9 and V3R–V6R in the engine and as extra rows of the ECG pane, with their normal shapes and
   their infarct changes signed the same way.

**Checks:** each artery at each stage gives the signed picture; moving the slider changes the trace without a jump;
with the slider at 0 the ECG is the normal one in every lead; the comparison with the database passes.

---

## 8. Part O: the Orchestra mode

### 8.1 What the student does

- **A tap on the heart** starts one impulse at that place: a flash there, the wave runs from it, the heart
  contracts once, the ECG writes that one beat. "Single" and "continuous" are a switch in the bottom bar; in
  continuous the place keeps firing at the set rate (proposed besides: holding the pointer down repeats too).
- The **ECG pane names what was played** ("ventricular extrasystole from the left ventricle"), so the student ties
  the shape to its origin.
- **Ready-made cases** in the bottom bar: flutter, fibrillation, extrasystole, hypertrophy. A case plays by itself
  and can be combined with taps where that makes sense (an extrasystole into sinus rhythm).

### 8.2 The regions and their answers

Draft for step O1. The heart side uses what exists: the surface wave already starts from any set of points
(`EikonalSeed`), and the clip keeps the atria and the ventricles as separate shapes, so they can be moved apart.

| Tapped | The heart shows | The ECG writes |
|---|---|---|
| SA node | the normal path | a normal beat |
| Atrial wall, away from the node | a wave over the atria from that point, then the normal path down | an early P of another shape, a narrow QRS |
| AV node, bundle of His | the impulse goes down the normal path and back up into the atria | a narrow QRS; P missing, or inverted in II, III, aVF |
| One bundle branch, its Purkinje fibres | that ventricle first, the other late through the muscle | a wide QRS shaped like a block of the other branch |
| Ventricular muscle | a slow wave through the muscle from that point | a wide QRS with no P, T opposite to the QRS; the shape depends on the side |
| Coronary artery | the vessel flashes and its zone goes pale for a few beats | ST and T change in that zone's leads, then return (question Q8) |

A coronary artery does not start an impulse, so the last row is a proposal for what "its own impulse" can honestly
mean; the customer may mean something else.

| Case | The heart shows | The ECG writes |
|---|---|---|
| Atrial flutter | a wave circling in the right atrium about 300 times a minute; the ventricles answer every second to fourth turn | saw-tooth waves, regular QRS |
| Atrial fibrillation | many small waves in the atria, which no longer contract; ventricles irregular | no P, a restless baseline, irregular QRS |
| Ventricular fibrillation (if wanted: Q9) | the ventricles quiver, no ejection | chaotic waves, no QRS |
| Extrasystole | an early beat from the chosen place, then a pause | as in the table above, then the compensatory pause |
| Hypertrophy of the left, the right or both ventricles | the normal path in the opened heart; the wall is thicker (the answer to Q10) | tall R in V5–V6, deep S in V1–V2, ST and T against the QRS |

### 8.3 Steps

1. **O1.** Agree the list of regions and cases with the customer; the clinician signs both tables with pictures from
   the engine. Mark the regions on the model: the conduction parts and the arteries are separate meshes already,
   the walls need a region map (the zone atlas is a model for how).
2. **O2a.** Engine: beat events from any region; rhythms as generators of events (flutter, fibrillation, pauses).
3. **O2b.** Preview, then Windows: picking a region, flash, wave from the tapped point, single and continuous, the
   cases, the caption. Measure how long a wave takes to solve on the real model; if a tap cannot answer within a
   tenth of a second, solve the waves for the named regions when the model loads.
4. The mode's description card and a page in each manual.

**Checks:** each region gives the signed beat on the heart and on the ECG; a tap answers at once; single and
continuous work for every region; each case plays, stops and returns to sinus rhythm; a tap during a case does what
the table says or is refused with a reason.

---

## 9. Platforms

| App | What it gets | Note |
|---|---|---|
| Shared runtime and preview | everything, first | the reference, and the page the customer reviews |
| Windows | everything | the frame is WinUI code, the engine is the C# mirror |
| Android | everything, after Windows | the runtime is shared, so the engine comes with it; the page layout is separate work. On a phone held upright the panes go one under the other. Checked in a desktop browser only, not on a device |
| Mac, Web | nothing | no 3D heart there (the platform plan, §9) |

---

## 10. Decisions to make

| # | Question | Recommendation |
|---|---|---|
| D1 | Where is the layout tried first? | In the preview page: a day or two of work, and the customer can open it in a browser before the Windows frame is rebuilt |
| D2 | Infarct ECG: from the database or generated? | **Generated**, as the customer leans. The 3D infarct has an artery, a supply type, a flow and a continuous slider, and no set of recordings covers the combinations; a recording cannot be kept in step with the heart (section 3); and the Orchestra needs generation anyway. The database becomes the check of the generator (7.3) |
| D3 | Where does the engine live? | In the shared runtime with tests, mirrored in C# and held together by one reference file |
| D4 | Rules in a table, or a physical model of the leads? | The table now: a clinician can read and correct it. The physical model as a short trial after E1 |
| D5 | Orchestra: a fifth tab or its own window? | A fifth tab: it uses the same heart, wave and ECG pane |
| D6 | ECG pane: paper sliding under a cursor (today) or a point that writes? | A point that writes: it is what the sketch shows and what "draws the ECG" says |
| D7 | Does a hypertrophied heart look thicker? | ~~Not in the first release~~ **Overruled by the customer on 2026-12-22 (Q10): the wall gets thicker**, of the ventricle the case is about. Done without Blender: a file of shifts, `heart.hypertrophy.json` (section 15) |
| D8 | Order of releases | New window with the infarct ECG first, Orchestra second |
| D9 | Are V7–V9 and V3R–V6R part of the first release? | Right after it (step C3). The first release shows a posterior infarct by its mirror in V1–V3 and says in the description that a right ventricle infarct needs the right-sided leads |

---

## 11. Questions for the customer

| # | Question | По-русски |
|---|---|---|
| Q1 | The sketch has three tabs, the text four. Are the tabs Anatomy, Conduction, Leads, ACS, with the Orchestra as a fifth? | На эскизе три вкладки, в тексте четыре. Вкладки — анатомия, проводимость, отведения, ОКС, а «оркестр» — пятая? |
| Q2 | Which five buttons are at the bottom? Our proposal is in 5.1: start and speed on the left, the mode's settings in the middle, contraction, X-ray, cut and description on the right | Какие пять кнопок внизу? Наш вариант: слева пуск и скорость, в середине настройки режима, справа сокращения, просвечивание, разрез и описание |
| Q3 | ECG pane: one large lead with a choice, all 12, or a switch between the two? Which lead first? | В окне ЭКГ одно крупное отведение с выбором, все 12 или переключатель? Какое отведение показывать первым? |
| Q4 | Where is the point on the heart during the T wave and in the pause between beats? | Где находится точка на сердце во время зубца T и в паузе между сокращениями? |
| Q5 | Does the infarct slider mean time (minutes, hours, days, old scar), so the ECG passes through the stages of 7.2? Who checks the table of ECG changes for us? | Ползунок инфаркта — это время (минуты, часы, дни, рубец), и ЭКГ проходит стадии? Кто из врачей проверит таблицу изменений ЭКГ? |
| Q6 | Should the ECG also follow the TIMI flow and the supply type? | Должна ли ЭКГ меняться также от кровотока по TIMI и типа кровоснабжения? |
| Q7 | The name: a "murmur" is a heart sound. Is the mode about electrical impulses only, or should it also play sounds? Which name is shown, in Russian and in English? | «Murmur» — это шум сердца. Режим только про электрические импульсы или нужен и звук? Какое название показываем по-русски и по-английски? |
| Q8 | What should a tap on a coronary artery do? Our proposal: a short ischaemia of its zone | Что должно происходить при нажатии на коронарную артерию? Наш вариант: кратковременная ишемия её зоны |
| Q9 | Which fibrillation and which extrasystole: atrial, ventricular or both? Which other cases come next (blocks, tachycardias, WPW)? | Какие фибрилляция и экстрасистола: предсердные, желудочковые или обе? Какие случаи следующие (блокады, тахикардии, WPW)? |
| Q10 | Hypertrophy: is a changed ECG with a description enough for now, or must the wall look thicker? Left ventricle only? | Гипертрофия: достаточно изменённой ЭКГ с описанием или стенка должна выглядеть толще? Только левый желудочек? |

Q1–Q6 hold back the first release, Q7–Q10 the second.

### Answers, 2026-12-22

The customer returned the sheet with every row of both parts ticked and no remark in any row
([the sheet with the ticks](../Concept/3D_Heart_Review_Window_ECG_RU%20answers%202026-12-22.pdf)), and answered in the message.
The lines for the name, the date and the signature are empty in both parts, so **a clinician has not signed yet**: the
customer writes that a cardiologist will check the stages. The numbers therefore stay a draft in the app.

| # | Answer (по-русски, as written) | What it means here |
|---|---|---|
| Q1 | «Да, 5 вкладок» | as built |
| Q2 | «Выбираем ваш вариант» | as built |
| Q3 | «Переключатель. Первым показываем 2 отведение» | as built: one lead or twelve, lead II first |
| Q4 | «Да, так» | as built: the point fades during T, waits dimly at the SA node |
| Q5 | «Стадии — хорошо. Проверит врач кардиолог» | the stages of 7.2; the sheet of C1 goes to the cardiologist |
| Q6 | «Да, меняется» | the ECG follows the TIMI flow and the supply type |
| Q7 | «Нужен и шум тоже. Показываем название на русском МурМур, на англ Murmur» | the tab is «МурМур» / "Murmur"; the mode also plays the heart: tones and murmurs |
| Q8 | «Принимается кратковременная ишемия» | a tap on a coronary artery: a short ischaemia of its zone |
| Q9 | «Обе. Случаи от нормы до WPW, не менее 20 вариантов» | atrial and ventricular fibrillation and extrasystole; at least 20 ready-made cases |
| Q10 | «Стенка толще должна выглядеть. Оба желудочка, в зависимости от случая» | D7 is overruled: the wall gets thicker, of the left, the right or both ventricles |
| Part 2 | «все вопросы принимаются на ок» | the normal ECG, the intervals, the six other beats, the pauses and the simplifications are accepted by the customer |

---

## 12. Risks

| Risk | What to do about it |
|---|---|
| A generated ECG looks wrong to a cardiologist | Nothing clinical ships unsigned; the numbers are data; the database comparison of 7.3 runs as a test |
| No clinician is available | C1 and O1 stop. A1, E1, E2 and A2 do not, and the first release can then go out with the new window and the normal ECG only |
| Two implementations of the engine drift apart | The reference file of section 6 |
| The window's frame is rebuilt inside a 4,900-line file | Move it into its own partials first, with no change of behaviour, and check that before changing the layout |
| A tap answers slowly because the wave takes long to solve | Measure first (O2b); solve the named regions when the model loads |
| The Orchestra grows without end (every arrhythmia) | The first release has the regions of 8.2 and four cases; the rest is a list for later |

---

## 13. Not in this plan

- ECG signals for the Nehb leads. The engine is built so they can be added.
- Playing the rhythm chosen in the main window inside the 3D window. The dialog is still given only a heart rate.
- Heart sounds and murmurs, unless Q7 says otherwise.
- A thicker wall for hypertrophy on the model (decision D7).
- Sending Orchestra rhythms to the ECG device.
- The 3D heart in the Mac and Web apps.

## 14. Rules while working

- No branches: commit on `main` here and in `Win`, on `master` in `Android`.
- A rule goes into `shared/3d/runtime` with a test first, then into the apps.
- Clinical numbers go into `heart.ecg.json` only after the sheet that shows them is signed; until then the file is
  marked a draft, as `heart.territories.json` is.
- After each step, set its status at the top of this file and correct section 2.

## 15. Notes from the work

**E1 and A1, 2026-12-21.**

- **Where the engine lives.** `shared/3d/runtime/cardiosim-ecg.js`, a module of its own beside `cardiosim3d.js`. It imports
  from that file, never the other way, because the Android build copies `cardiosim3d.js` alone; step P has to copy
  the new file too. The manifest names `heart.ecg.json` under the key `ecg` (the runtime's `MANIFEST_FILE_KEYS`, the
  build's `manifest.py`, asset-spec §3 and §10); the Windows reader skips keys it does not know.
- **What `heart.ecg.json` holds.** The normal beat per independent lead (I, II, V1–V6) as a table a clinician can read
  and correct, and the places a beat can be born. A place changes only the waves it names, each either per lead or as
  a vector of the heart [left, down, front] projected on the lead axes of the model, so one set of numbers gives all
  twelve leads. Lead II is the old strip's: sinus rhythm draws it within 4·10⁻⁹ mV of `ecgSampleAt`. Every number is
  a draft: the normal 12 leads belong on the sheet of C1, the places on the sheet of O1.
- **Beats born elsewhere** (drafts for O2a): a beat whose ventricles have not started gives them up to the new beat; a
  beat with a P wave of its own resets the SA node; one without (bundle branch, ventricle) leaves it on time and the
  next sinus beat is not conducted if it fires before the new beat's T wave ends, which gives the compensatory pause.
- **The state of the muscle** goes in as changes of the waves (`scale` and `add`, per lead or as a vector), taken by
  the beats that have not started yet, so the trace does not jump. The infarct of C2 and the hypertrophy of O1 are
  such changes; their numbers wait for the sheets.
- **Continuity** is measured: across a change of rate or a beat of another origin, wherever in the beat it comes, the
  trace moves by less than 0.005 mV, which a screen cannot show. A wave starts four widths before its peak, and a
  beat put in at a moment starts there.
- **A fast heart.** At 180 per minute the T wave of a beat runs into the P wave of the next one. The heart then shows
  the new beat's impulse in the atria while the trace finishes the old T wave. That is how such a heart is, and the
  test of the two markers checks it so.
- **Pause and drag.** The heart is shown at the instant of the timeline whenever the cycle has been started, playing or
  not, so pause holds the lit system and the wave too, not only the beat. A drag on the trace pauses and moves both.
- **The point above the pins.** In the conduction mode the numbered pins sit on the nodes, so a point drawn in the 3D
  view went under a pin each time it passed one. The preview draws it as an element over the view and the pins,
  projected from the same position every frame; A2 needs the same.
- **The preview's frame.** The Orchestra tab is a placeholder (its card and its disabled controls), so the customer sees
  where it will be. Below 1100 px of width the ECG goes under the heart and the controls of the mode take a row of
  their own.

**E2, 2026-12-21.**

- **The mirror** is `HeartEcg.cs` (the rules of `heart.ecg.json`, one beat, the point on the heart) and `EcgRhythm.cs`
  (the timeline) in `Win/src/CardioSimulator.Core/Domain`, function by function after `cardiosim-ecg.js`, in doubles
  and with the `Lead` enum. Nothing in the App uses it yet: the 3D window takes it in A2 and C2.
- **One answer.** `HeartEcgTests` reads the runtime's own `shared/3d/runtime/ecg.reference.json`, with the
  `heart.ecg.json` and `heart.conduction.json` beside it, replays every case operation by operation, and compares the
  beats and every sample of all twelve leads within 10⁻⁴ mV. The tests look for `shared/3d` above the Win folder, as
  the App project already does for the pack script, and fail rather than skip without it.
- **The app's copy.** `heart.ecg.json` is now among the open files of `Win/src/CardioSimulator.App/Assets/Models`, and a
  test keeps it and `heart.conduction.json` equal to those of `shared/3d`. The C# manifest knows the key `ecg`
  (`HeartFile.Ecg`), so a pack or a folder with the file hands it to the App.

**A2, 2026-12-21.**

- **Where the frame lives.** `Heart3DDialog.Layout.cs` holds the card: the tabs, the two panes with their divider, the
  bar. `Heart3DDialog.EcgPane.cs` holds the ECG pane, the run group of the bar (play, reset, speed, rate) and the clock:
  one timeline of `EcgRhythm` (E2), advanced by the frame time times the speed and shown on the heart and the trace by
  `ShowInstant`. `WrapRow.cs` is a panel that wraps the bar's controls. The old rail, the ECG band, the corner buttons
  and the old clock left `Heart3DDialog.cs`, which went from 4,917 to about 4,160 lines.
- **Every control of the old rail has a place** (listed from the committed `BuildContent`): the four mode buttons →
  tabs; the lead scheme → the Leads section; the structure group and list → the Anatomy section, the list in a
  "Structures" flyout; the cut presets, the wave and its lines → the Conduction section, the wave's colour scheme and
  orientation in a "Wave" flyout; artery, supply, flow, the infarct's development and its slider, the supply zones and
  the coronary branch → the ACS section, the zone legend now over the heart and the occlusion text in the ECG pane;
  the anatomical cuts and "cut in half" → a "Cuts" flyout on the right; heartbeat, X-ray and description → the view
  group; play and the speed → the run group, with a reset and the rate added.
- **The two points agree.** Read through the test hook at 40, 75 and 180 per minute: at the P wave the heart is in the
  atria and its point visible, at the R peak in the Purkinje fibres, at the end of T collapsed into the wall, except
  at 180, where the next beat's PR has begun (as in E1). Paused, the timeline does not move (checked over 2 s). The
  point is drawn on a canvas above the view and the pins, projected each frame, as in the preview.
- **How the frame follows the window** (differs from A1's fixed 1100 px): the ECG goes under the heart when the panes are
  less than 1.25 times as wide as tall, or narrower than 640 px, so a small landscape window keeps them side by side.
  The bar takes two rows below 1000 px, in ACS, and whenever the controls of the mode would get less than half the
  width they ask for. A narrow card drops the title for the tabs; one under 620 px high drops the paper settings. The
  view lost the 320 px minimum of the old window (a smaller pane clipped it off centre); in a pane taller than wide its
  view angle widens so the heart still fits; the pins follow a resize.
- **Checked on screen** in a Debug build of a scratch copy, through the startup hook and `PrintWindow` in the background:
  English dark and Russian light; 1600×930, 1093×614 (a 1366×768 laptop at 125 %), 1000×720, 800×500 and 800×1000;
  every mode; one lead and twelve; the leads of the LAD zone marked in ACS; the divider at 30 %. **Not checked:** the
  drag on the trace and on the divider with a real mouse, and the App Clicker run `Win/CLAUDE.md` asks for, which
  clicks with the real mouse on the shared screen.
- **Seen once, not explained.** In one of about ten starts, the Conduction mode entered just after the model loaded
  showed the conduction system without the cut heart, though the window's state said the cut skin was on; leaving and
  re-entering the mode did not bring it back. It did not happen again in the later starts, nor in the one start of the
  build before A2 tried the same way, which proves nothing either way. To watch.

**C1, 2026-12-21.**

- **The recordings of the 28 infarcts**, counted in the manifests of the packs: only two of the customer's codes have
  any. `MI_ANT` ("acute anterior myocardial infarction"): 3 in the shipped `Pathologies-500-lectures.pak`, 40 in
  `Pathologies-30000.pak`, of which 14 also have ST elevation and 14 a pathological Q. `MI_LAT` ("myocardial infarction
  in the side wall"): 6 / 86. Besides, 1 / 35 "acute myocardial infarction" without a wall. Septal, anteroseptal,
  anterolateral, inferior and inferoposterior have none, and no recording is labelled STEMI, recent or old.
- **"Side wall" is doubtful.** The source database (the large 12-lead database for arrhythmia study, 45,152 records)
  lists infarction, back wall, lower wall and side wall under one SNOMED code, 164865005. The old full pack
  (`Data/Old packages/Pathologies.All.regrouped`) names exactly the 123 records with that code "side wall" and none
  "lower" or "back" wall, just as it names the 57 with 54329005 "acute anterior" and the 49 with 57054005 "acute". So
  the wall was most likely never read from those ECGs. The pack numbers (`ecgNNNNN`) are not the source's `JSNNNNN`,
  so this was checked by counts, not record by record. Step 3 of §7.3 (agreement with the database) can be done for
  the acute anterior infarct only, until a clinician labels recordings or another source is taken (PTB-XL, for
  example, separates walls and stages; its licence and quality are to be checked).
- **The draft rule** (`heart.ecg.json` `infarct`, `infarctChanges()` in `cardiosim-ecg.js`): each main zone of
  `heart.territories.json` has its ST shift at the acute stage in each independent lead, plus where the lead faces the
  zone and minus where it looks from the other side. Every wave moves in proportion to it by the factors of the stage
  (ST, T, and from the acute stage the Q of dead muscle and less R), so the opposite leads show the mirror image and the
  posterior wall shows in V1–V3 without a lead of its own. The zones of an occlusion add up; a branch area adds nothing
  next to its parent zone and gives half of it alone (`branchShare`). The factors run linearly between the stages of
  §7.2 (25, 60, 85, 100 %), so the trace cannot jump along the slider (checked per 0.1 %). TIMI 1 is TIMI 0; TIMI 2 lowers
  ST and turns T over by its own factors without Q; TIMI 3 changes nothing.
- **The Q of dead muscle is a wave of its own** (`NECROSIS_Q`, `qSigmaMs`): widening the Q of the whole beat, tried
  first, turned the normal q of V5 into a false pathological Q in an inferior infarct. The new wave starts with the QRS,
  is zero in a normal beat, so `ecg.reference.json` and the C# mirror are unchanged. Where a tall R follows it the Q
  stays near 30 ms, the edge of the Fourth Universal Definition; the tests ask what that definition asks, two leads
  of a contiguous group (LAD: V1–V6; RCA: II, III, aVF; LCX: I, aVL).
- **Left main with TIMI 2** gives ST depression in I and V1–V6 and only +0.6 mm in aVR; the textbook picture of a
  subtotal left main needs a rule of its own if the clinician wants it (question 9 of the sheet).
- **For C2:** the C# mirror needs `infarct` in `EcgRules`, the `Qi` wave and `infarctChanges()`, and new cases in
  `ecg.reference.json` with an infarct; the Windows app's copy of `heart.ecg.json` already has the block.

**C2, O2, C3 and P** (2026-12-22):

- **What the Orchestra added to the engine.** `heart.ecg.json` has `beats` (the beats of the cases, made after a place with
  `like`), `cases` (patterns of beats that repeat, waves that never stop, the walls, what a tap may do) and `ischaemia`.
  A case is a generator of the same beat events, so the heart, the waves, the trace and the sound still read one list.
- **Taps.** A place answers with one beat as soon as the muscle is ready. In a fibrillation a tap is refused with the reason
  in the note, as §8.3 asks. The atria and the ventricles are moved apart by the beats each of them has (`heartAt`).
- **The waves** start where the beat is born and run over the welded skin that is up (`OrchestraWaves.cs`, `setWaves()`). What is
  slow is made once, off the UI thread, when the mode opens; a new wave then takes some milliseconds, and the last ones
  are kept.
- **Windows draws the wave** with a second, see-through copy of the skin that shares its vertices. On a section plane the
  copy must not be marked transparent: `CrossSectionMeshNode` has no pass for that and is then not drawn at all.
- **Thicker walls.** `tools/make-heart-hypertrophy.mjs` writes how far each place of the muscle moves, up to 5.0 mm inward and
  2.2 mm outward on the left, 3.3 and 1.6 mm on the right. Where the skin would fold over itself between the trabeculae
  (black specks on the first try) the places around it are evened out: 330 folded triangles became 53 on the cut heart.
- **A short ischaemia is not an infarct:** the zone darkens to 0.4 of an infarct (`ISCHAEMIA_SHOWN`), no more, for at 0.8 it
  looked dead. ST rises as in a full occlusion; whether it should fall instead is a question of the sheet.
- **The sound** is made, not recorded: two tones and five murmurs in `sounds` of `heart.ecg.json`, the same samples in
  `cardiosim-sound.js` and `HeartSound.cs` (`sound.reference.json`). In Windows `WasapiStream.cs` plays it, and
  `MonitorBeeper.cs` now uses the same stream.
- **The extra leads** (C3) are not in the enum `Lead`, which is the twelve of the recordings. Each has a normal beat of its own;
  what differs from it comes from the eight independent leads through the inverse Dower matrix, seen from the lead's place
  around the chest. Pure projection was tried first and gave wrong normal shapes (no r in V3R–V6R, T inverted in V9).
  Only the right ventricle has ST shifts of its own there. An acute RCA occlusion gives +1.0 to +1.2 mm in V8–V9 and
  +1.4 mm in V4R; the PDA alone gives neither.
- **Android shows the preview's page.** The Compose controls of the old dialog and its page are gone; "Edit pathway" moved
  into the page and appears only in the app. `Heart3DPageTest` checks that page, bridge and Gradle's list of modules fit.
- **Two cases were wrong until the sheet was printed.** WPW had its pathway on the left of the heart but a delta wave that
  pointed down in V1, as for one on the right; now the ECG is that of a left lateral pathway. Hypertrophy of both
  ventricles met none of the voltage criteria; now it meets those of each side and Katz-Wachtel. Both have tests.
- **Checked in Windows** in a Debug build of a scratch copy through the startup hook and `PrintWindow`, not with App Clicker:
  every kind of case, taps on walls, vessels and the cut heart, refusals, the section planes, ACS with all three views, the
  card, both languages, both themes, a narrow window, 25–47 frames a second on the PC with Intel UHD graphics (34 in the
  Conduction mode). The sound was only measured, nobody has listened to it.
