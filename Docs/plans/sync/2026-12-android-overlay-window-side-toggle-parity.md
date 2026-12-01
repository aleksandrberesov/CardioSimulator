# Plan: Port the overlay-window left/right toggle (ЭОС / pQRSt / Подсказки) to Android

**Created:** 2026-12-01  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `D:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `D:\VLN_Project\CardioSimulator\Win\src\`

---

## 1. Background & Goals

On the Teaching monitor three overlay windows sit on top of the ECG: the **ЭОС** (electrical-axis) window, the
**pQRSt** measurements card and the **Подсказки** "Видим:" comments card. Each one always docked to a fixed edge,
so it permanently hid the leads under it (on the 2-column layout: V1–V6 on the right).

Windows now lets the user move each of these windows to the other side and back:

- Every window has a small **arrow button in its header**. The arrow points to where the window will go:
  **←** while it is docked right (tooltip «Переместить влево»), **→** while docked left («Переместить вправо»).
- The side is **per window** (moving ЭОС does not move pQRSt) and **persisted** in prefs, so it survives a mode
  switch and an app restart.
- Default for all three is **right** (where ЭОС, pQRSt and — since the 2026-12 tips-card change — the "Видим:"
  card dock today).
- On the **right** a window keeps clear of the host's right-corner overlays (the top-right sound / info /
  heart-rate strip and the bottom-right grid-scale badge); on the **left** there are none, so it uses the plain
  edge gap.

Goal: the same behaviour on Android.

---

## 2. Part A: Persisted side store

**Windows reference:** `CardioSimulator.App/Services/OverlaySides.cs`

- `enum OverlayPanel { Eos, Pqrst, Tips }`, `enum OverlaySide { Left, Right }`.
- `OverlaySides.Get(panel)` → cached side, read from prefs key `overlay_side_<panel>` (`overlay_side_eos`,
  `overlay_side_pqrst`, `overlay_side_tips`, values `"Left"` / `"Right"`), default `Right`.
- `OverlaySides.Toggle(panel)` flips, caches and writes the key.
- Bound to the app's single prefs instance at start-up (`AppViewModel` ctor: `OverlaySides.Attach(Prefs)`).

**Android:**

1. In `data/DataSourcePrefs.kt` add three `stringPreferencesKey`s with the same names (global, not per mode) and a
   `Flow<OverlaySide>` getter + `suspend fun setOverlaySide(panel, side)` for each (or one parametrised pair).
2. Put the two enums in `domain/` (e.g. `domain/OverlaySide.kt`).
3. Expose the sides from `ui/viewmodels/MonitorViewModel.kt` as `StateFlow<Map<OverlayPanel, OverlaySide>>`
   (or three flows) plus `fun toggleOverlaySide(panel: OverlayPanel)`.

---

## 3. Part B: The arrow button

**Windows reference:** `CardioSimulator.App/Controls/OverlaySideButton.cs`

- White icon on transparent background (sits on the shared translucent-blue overlay style).
- Glyph: ← (Segoe `E72B`) while docked right, → (`E72A`) while docked left.
- Tooltip / accessible name: `monitor_overlay_move_left` / `monitor_overlay_move_right`.

**Android:**

1. New composable, e.g. `ui/components/OverlaySideButton.kt`:
   `@Composable fun OverlaySideButton(side: OverlaySide, onToggle: () -> Unit, modifier: Modifier = Modifier)` —
   an `IconButton` with `Icons.AutoMirrored.Filled.ArrowBack` / `ArrowForward`, tinted white, and
   `contentDescription = stringResource(if (side == Right) R.string.monitor_overlay_move_left else R.string.monitor_overlay_move_right)`.
2. Strings — add to `res/values*/strings.xml` (same keys as Windows `AppStrings`):

   | key | en | ru | zh | es | hi |
   |---|---|---|---|---|---|
   | `monitor_overlay_move_left` | Move to the left | Переместить влево | 移到左侧 | Mover a la izquierda | बाईं ओर ले जाएँ |
   | `monitor_overlay_move_right` | Move to the right | Переместить вправо | 移到右侧 | Mover a la derecha | दाईं ओर ले जाएँ |

---

## 4. Part C: ЭОС window

**Windows reference:** `CardioSimulator.App/Controls/EosWindow.cs` — `DockOffset()` (left: 16 px from the left
edge; right: as before), `OnMoved()` re-docks the open popup; the arrow sits just left of ✕ in a right-aligned
`[arrow][✕]` header strip.

**Android:** `ui/components/MonitorOverlays.kt` → `EosOverlay(...)` and its call site in
`ui/screens/TeachingScreen.kt` (≈ line 528, currently `Modifier.align(Alignment.TopEnd)`):

1. Add `side: OverlaySide` and `onToggleSide: () -> Unit` parameters to `EosOverlay`; put `OverlaySideButton`
   in its header row immediately before the close button.
2. At the call site align by side: `Modifier.align(if (side == OverlaySide.Left) Alignment.TopStart else Alignment.TopEnd)`.

---

## 5. Part D: pQRSt measurements card

**Windows reference:** `CardioSimulator.App/Controls/MonitorView.cs` — `BuildMeasurementsCard()` (title row =
"Измерения" + arrow), `ApplyCardMargin()` (side-aware alignment; `TopInset` / `BottomInset` only on the right).

**Android:** there is no separate values card yet — `ui/display/Lead.kt` only draws the on-trace labels
(`showImpulseLabels`). When the pQRSt values card is ported (see the earlier pQRSt-readout parity plan), give it a
title row with `OverlaySideButton(OverlayPanel.Pqrst)` and align it `TopStart` / `TopEnd` by side; on the right keep
the existing clearance under the top-right buttons and above the grid-scale badge, on the left use the plain gap.

---

## 6. Part E: «Подсказки» ("Видим:") card

**Windows reference:** `CardioSimulator.App/Rendering/EcgRenderer.cs` — `TipCommentsCardFrame(width, height,
onLeft, topInset, bottomInset)` (shared geometry), `DrawTipCommentsCard(..., onLeft)`;
`EcgMonitorControl.TipCardOnLeft`; `MonitorView.BuildTipsMoveButton()` / `PlaceTipsMoveButton()` (the card is drawn
in Win2D, so the arrow is a XAML button laid over the card's header at the renderer's geometry).

**Android:** `ui/screens/TeachingScreen.kt` (≈ line 535) — the card is a Compose `Surface`, so no overlay trick is
needed:

1. Wrap the "Видим:" header `Text` in a `Row` with the header `Modifier.weight(1f)` and an
   `OverlaySideButton(OverlayPanel.Tips)` at the end.
2. Replace `.align(Alignment.TopStart)` with alignment by side. Note Windows also moved this card to the
   **top-right by default** (with insets under the top-right buttons) in the 2026-12 tips-card change — port that
   default together with this toggle.

---

## 7. Verification

1. Teaching → All rhythms, 12 leads / 2 columns. Open ЭОС: it is on the right with ← next to ✕. Tap ← — the
   window jumps to the left edge, arrow becomes →. Tap → — back to the right.
2. Same for pQRSt (needs an ECG with significant-point markup) and Подсказки (needs authored tip comments).
3. Move one window left, restart the app, reopen it — it opens on the left; the other two are still on the right.
4. Change the language — tooltips / content descriptions follow it.
