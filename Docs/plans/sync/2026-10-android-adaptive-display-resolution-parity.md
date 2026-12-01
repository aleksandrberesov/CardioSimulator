# Plan: Port Adaptive Display Resolution and Low-Resolution Screen Support to Android

**Created:** 2026-10-23  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**  

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

When running on older hardware or devices with low display resolutions (such as 1024×768, 1280×720, or 1366×768 laptop displays, or compact tablet screens with non-standard density):
1. Fixed-size windows or unconstrained panels could extend beyond the screen bounds, clipping essential navigation elements (such as the bottom toolbar with Settings/Fullscreen, or action buttons at the bottom of the Welcome overlay and Data Source screen).
2. Users needed an explicit way to adjust the window resolution or choose adaptive display sizing from the Settings dialog.
3. Bottom toolbar controls previously required scrolling horizontally when narrow. To prevent scrolling, the bottom panel adapts into **two rows** when the buttons do not fit in a single row (width < 1250px), ensuring every button is immediately visible, clickable, and spacious.
4. The Fullscreen and Settings action buttons adapt from horizontal to a vertical 2-row stack on the right edge, aligning with the 2 rows of buttons while preserving maximum width for the toolbar options.

On Windows:
- Added a `window_resolution` preference in `DataSourcePrefs` and `AppViewModel`.
- Added a "Screen Resolution / Window Size" selector item in `SettingsContent` offering:
  - Auto (Fit display)
  - 1024 × 768 (4:3)
  - 1280 × 720 (HD 16:9)
  - 1366 × 768 (Laptop 16:9)
  - 1440 × 900 (Default 16:10)
  - 1600 × 900 (HD+ 16:9)
  - 1920 × 1080 (Full HD 16:9)
  - Maximized
  - Fullscreen
- In `MainWindow`, dynamic detection of `DisplayArea.WorkArea` automatically clamps the window size on low-resolution displays in "Auto" mode so that 1440×900 is never forced off-screen on a 1366×768 or 1024×768 monitor.
- Wrapped `DataSourceScreen` and `WelcomeOverlay` content in vertical `ScrollViewer`s so buttons at the bottom remain accessible regardless of small window height.
- In `MonitorControlPanel`: partitioned into `Row0Panel` (signal/display parameters) and `Row1Panel` (tools/diagnostics/playback). When available width is < 1220px, dynamically switches from a single row to a 2-row layout without reparenting child controls.
- In `BottomControlPanel`: removed horizontal scrollbar. When width is < 1250px, `RightTabsPanel` switches from horizontal to vertical orientation (FullScreen on top, Settings on bottom), aligning with the 2 rows of monitor buttons.
- Capped top bar selector tabs with `MaxWidth = 240` and tooltips to avoid pushing the header logo off-screen.

On Android (tablets, Chromebooks, desktop mode / Samsung DeX):
- Android tablets, external monitors, and foldable / freeform windowing devices (DeX, ChromeOS) require similar adaptive handling for window resizing, density differences, and 2-row toolbar layout.

---

## 2. Part A: User Preferences and Settings Dialog

### 2.1 Target Files:
- `app/src/main/java/com/example/cardiosimulator/data/DataSourcePrefs.kt`
- `app/src/main/java/com/example/cardiosimulator/ui/dialogs/SettingsDialog.kt`
- `app/src/main/res/values/strings.xml` (and localized variants `values-ru`, etc.)

### 2.2 Changes:
1. In `DataSourcePrefs.kt`, add a DataStore key for window resolution preference:
   ```kotlin
   val KEY_WINDOW_RESOLUTION = stringPreferencesKey("window_resolution")
   ```
2. In `SettingsDialog.kt` (or Compose SettingsContent):
   - Add a dropdown/picker section for display resolution / scale mode.
   - For freeform/desktop/DeX environments, allow selecting preset aspect ratios/sizes (or UI scaling factors).
   - Localize strings:
     - `settings_resolution` -> "Screen Resolution / Window Size" / "Разрешение экрана / Размер окна"
     - `resolution_auto` -> "Auto (Fit Display)" / "Авто (по экрану)"
     - `resolution_maximized` -> "Maximized" / "Развернуть на весь экран"
     - `resolution_fullscreen` -> "Fullscreen" / "Полноэкранный режим"

---

## 3. Part B: Adaptive Screens and 2-Row Bottom Toolbar

### 3.1 Target Files:
- `app/src/main/java/com/example/cardiosimulator/ui/screens/WelcomeScreen.kt` (or WelcomeOverlay)
- `app/src/main/java/com/example/cardiosimulator/ui/screens/DataSourceScreen.kt`
- `app/src/main/java/com/example/cardiosimulator/ui/controls/BottomControlPanel.kt`
- `app/src/main/java/com/example/cardiosimulator/ui/controls/MonitorControlPanel.kt`

### 3.2 Changes:
1. **Welcome Screen & Data Source Screen**:
   - Ensure the root containers use `Modifier.verticalScroll(rememberScrollState())` so that on smaller screens (e.g. 7" tablets or split-screen/multi-window mode) the action buttons at the bottom are never clipped and can always be scrolled into view.
2. **Bottom Control Panel & Monitor Toolbar (Two-Row Adaptive Layout)**:
   - To prevent horizontal scrolling, detect screen/box width:
     - When width >= 1200dp: layout monitor controls in a single horizontal row with Fullscreen & Settings buttons side-by-side on the right.
     - When width < 1200dp: layout monitor controls in **two rows**:
       - Row 0: Leads count, scheme, sweep speed, gain, scale, artifacts, filters, electrodes, 3D heart.
       - Row 1: pQRSt, EOS, Treatment, Tips, Ruler, Compare, Start/Stop.
       - Right-side action buttons: stack FullScreen and Settings vertically in a 2-row column, matching the height of the 2 toolbar rows.
3. **Top Control Panel**:
   - Apply `maxLines = 1` and `TextOverflow.Ellipsis` with a max width on course/topic/lecture chips so header items do not push the logo out of screen bounds.

---

## 4. Part C: Verification

### 4.1 Manual Verification Flow:
1. Launch the app in Android Emulator with low-resolution / small screen configuration (e.g., 800×480, 1024×600, or multi-window split-screen 50/50).
2. Verify that the Welcome screen displays completely and can be scrolled vertically to tap "Get Started".
3. Open the Settings dialog from the bottom bar gear icon.
4. Verify the new Resolution / Display item is present and selectable.
5. In Teaching mode, check the bottom monitor panel:
   - Verify that on screens < 1200dp wide, all monitor controls are displayed in **two rows**.
   - Verify that there is **no horizontal scrolling**.
   - Verify that the Fullscreen and Settings buttons are stacked vertically on the right.
   - Expand or resize the window/display >= 1200dp and verify it smoothly transitions to a single row.
