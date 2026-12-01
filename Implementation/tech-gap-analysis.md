# CardioSimulator Tech Gap Analysis: Android vs Windows

This document summarizes the technical and UX discrepancies between the reference Android (Jetpack Compose) version and the Windows (WinUI 3) port of CardioSimulator.

## 1. Architectural & Platform Gaps

| Feature | Android (Reference) | Windows (Port) | Status |
| :--- | :--- | :--- | :--- |
| **UI Framework** | Jetpack Compose (Material 3) | WinUI 3 (Fluent Design) | Different Look & Feel |
| **Navigation Model** | Side drawers + Overlays | Side drawers + Fixed panels | UX Discrepancy |
| **Animations** | Smooth Compose transitions (`translationX`, `alpha`) | Basic `Visibility` toggles | Major UX Gap |
| **Fixed Drawers** | Supported (`isDrawerFixed` state) | Not explicitly supported (Inconsistent) | Missing Feature |
| **State Retention** | WebView kept in composition for scroll state | WebView kept in tree, visibility toggled | Parity achieved |

## 2. Screen-Specific Discrepancies

### 2.1 Teaching Mode
*   **Drawer Placement**: 
    *   *Android*: Both Rhythm and Lecture drawers are on the **Left** (TopStart), offset from each other.
    *   *Windows*: Rhythm drawer on the **Left**, Course drawer on the **Right**.
*   **Course Selection UX**:
    *   *Android*: Uses two distinct drawers (Courses and Lectures) within the `CourseViewerOverlay`.
    *   *Windows*: Combines Course and Lecture lists into a single `CourseSelectorDrawer`.
*   **Lecture Viewer Transition**:
    *   *Android*: Smooth slide-in overlay triggered by a "School" icon in the top-right.
    *   *Windows*: Instant switch between Monitor and Lecture pane.

### 2.2 Constructor Mode
*   **Undo/Redo**:
    *   *Android*: Explicit `Undo` and `Redo` icons in the toolbar.
    *   *Windows*: Uses `Ctrl+Z` / `Ctrl+Y` shortcuts and a `Revert Lead` button; icons are missing from the toolbar.
*   **Drawer Integration**:
    *   *Android*: Rhythm and Significant Points selectors are in side drawers.
    *   *Windows*: Rhythm is in a drawer; Significant Points panel is fixed on the right.
*   **Image Positioning**:
    *   *Android*: Simple Alpha/Lock panel.
    *   *Windows*: More comprehensive panel with Scale and Rotation sliders.
*   **Auto-Detect**:
    *   *Android*: FAB-like button overlaying the canvas with an icon.
    *   *Windows*: Standard text button in the toolbar.

### 2.3 Course Constructor
*   **View Modes**:
    *   *Android*: `EDITOR`, `PREVIEW`, and `BOTH` (Split view). Uses a dedicated FAB for block addition.
    *   *Windows*: Navigation panel (Fixed) + Editor + Preview. No split-mode toggle equivalent to Android's `BOTH`.
*   **Block Editor**:
    *   *Android*: Modern list-based editor with drag-handle aesthetics.
    *   *Windows*: Card-based list with explicit up/down buttons.
*   **Sync Scrolling**:
    *   *Android*: Synchronized scrolling between editor and preview (`scrollToBlockId`).
    *   *Windows*: Debounced preview update, but no bi-directional scroll synchronization.

## 3. UI/UX Component Gaps

### 3.1 Side Drawers
*   **Handle Design**:
    *   *Android*: Vertical handle with text rotated -90 degrees.
    *   *Windows*: Small square handle with FontIcon chevrons (Glyph 0xE76B/C).
*   **Handle Behavior**:
    *   *Android*: Slides with the content.
    *   *Windows*: Static handle position.

### 3.2 Comparison Mode
*   **Placeholders**:
    *   *Android*: Explicit "Tap to select" placeholders in empty comparison panes.
    *   *Windows*: Placeholders are handled in `MonitorView` but might lack the same visual styling/prompt.
*   **Preset Management**:
    *   *Android*: Uses dedicated dialogs (`ComparisonPresetsDialog`, `SaveComparisonPresetDialog`).
    *   *Windows*: Integrated into a single `ShowCompareManagerAsync` ContentDialog.

## 4. Technical Debt & Implementation Notes
*   **Localization**: Android uses XML string resources; Windows uses a custom `AppStrings` class with a `Changed` event.
*   **Rendering**: Both use custom engines, but WinUI 3 uses `Canvas` while Android uses Compose `DrawScope`. Performance on Windows is generally higher due to native rendering, but visual fidelity (anti-aliasing, grid color matching) needs careful verification.
*   **Keyboard Shortcuts**: Windows version implements a rich set of shortcuts (Space, Ctrl+1-6, Ctrl+Z/Y) not present in the Android touch-first UI.

## 5. Summary of Missing Features in Windows
1.  **Fixed Drawer State**: Toggle to keep side drawers permanently open.
2.  **Visual Undo/Redo Buttons**: Essential for touch users on Windows tablets (Surface).
3.  **Split-View Mode in Course Constructor**: Ability to toggle between full-editor, full-preview, and side-by-side.
4.  **Animated Transitions**: Specifically the slide-in/out for drawers and overlays.
5.  **Bi-directional Scroll Sync**: In the Course Constructor between block editor and WebView preview.
