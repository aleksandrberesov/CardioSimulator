# CardioSimulator: Comprehensive Functional Specification & UX Reference

This document provides a definitive reference for the CardioSimulator application, detailing the structure, behavior, and interaction logic of every screen and control, based on the reference Android implementation.

---

## 1. Application Shell (`MainScreen`)

The application follows a persistent 3-section layout designed for high-resolution landscape devices.

### 1.1 Top Control Panel
*   **Mode Selector (Dropdown)**:
    *   **Behavior**: Tapping opens a list of available operating modes (Teaching, Constructor, etc.).
    *   **Interaction**: Selecting a mode triggers a global state update in `AppViewModel`, causing the middle section to recompose to the new screen.
*   **Connection Status Indicator**:
    *   **Visual**: A colored dot (Green=Connected, Yellow=Connecting, Red=Disconnected, Magenta=Error).
    *   **Interaction**: Tapping opens the TCP status overlay/dialog.
*   **Start/Stop Button**:
    *   **Behavior**: Toggles the real-time simulation.
    *   **Interaction**: Sends `START` or `STOP` commands to the linked TCP server/hardware.

### 1.2 Middle Content Area
*   **Behavior**: This is the dynamic routing area. It hosts the active screen (e.g., `TeachingScreen`, `ConstructorScreen`).
*   **Layout**: Takes up ~75% of the vertical space (weight 15 in a 2:15:2 grid).

### 1.3 Bottom Control Panel
*   **Settings Toggle (Gear Icon)**:
    *   **Interaction**: Opens the `SettingsDialog`.
*   **Contextual Controls**:
    *   Changes based on the active mode (e.g., `MonitorControlPanel` in Teaching mode, `ConstructorControlPanel` in Constructor mode).

---

## 2. Teaching Mode (`TeachingScreen`)

### 2.1 Rhythm Drawer (Left)
*   **Control**: A sliding panel with a vertical handle labeled "Rhythms".
*   **Behavior**:
    *   **Collapsed**: Only the 24dp handle is visible.
    *   **Expanded**: Slides out to 300dp.
    *   **Content**: A searchable list of all pathologies in the dataset.
*   **Interaction**: Tapping a rhythm immediately updates the `Monitor` with the new waveform. In "Fixed Drawer" mode, the drawer stays open after selection.

### 2.2 Course Drawer (Left)
*   **Control**: Similar sliding panel, offset from the Rhythm handle.
*   **Content**: List of available courses and their lectures.
*   **Interaction**: Selecting a lecture opens the **Course Viewer Overlay**.

### 2.3 Course Viewer Overlay
*   **Behavior**: A full-screen or large-scale overlay that renders lecture content.
*   **Components**:
    *   **LectureWebView**: High-fidelity rendering of HTML/Markdown content.
    *   **Interactive ECG Links**: Tapping an ECG reference within the text (e.g., "[View AFib]") instantly updates the background `Monitor` without closing the lecture.
*   **Close Interaction**: Tapping the "X" or the background returns the user to the full-screen `Monitor`.

### 2.4 Monitor View (Teaching)
*   **Behavior**: 12-lead grid by default.
*   **Interaction**:
    *   **Pan/Zoom**: Enabled by default (multitouch or scroll wheel).
    *   **Compare Mode**: Tapping "Compare" in the bottom panel transforms leads III-V6 into interactive "Click to choose" slots for side-by-side analysis.

---

## 3. Pathology Constructor (`ConstructorScreen`)

The most complex mode, designed for high-precision waveform creation.

### 3.1 Toolbar (Top)
*   **Mode Switcher**: 
    *   **Select**: Standard sample picking.
    *   **Trace**: Freehand drawing and smoothing.
    *   **Position**: Alignment of reference photos.
*   **Undo/Redo**: Icons to step through the 20-level edit history per lead.
*   **Digitization Tools**:
    *   **Load Photo**: Opens system file picker for ECG reference images.
    *   **Auto-Detect**: Runs luminance-based trace extraction on the loaded photo.
*   **Utility Actions**: Rename, Duplicate, Calculate Derived Leads.

### 3.2 Lead Tab Strip
*   **Behavior**: Scrollable horizontal list of all 12 leads.
*   **Visual Status**: Leads with unsaved changes are highlighted in **Red**.
*   **Interaction**: Tapping a lead switches the editable canvas to that lead's data.

### 3.3 Editable Canvas
*   **Interaction (Select Mode)**:
    *   Tapping a sample selects it (Vertical marker appears).
    *   Dragging vertically "nudges" the sample value using the active smoothing kernel.
*   **Interaction (Trace Mode)**:
    *   Continuous dragging draws a new waveform.
    *   Interpolation ensures no gaps between captured points.
*   **Interaction (Position Mode)**:
    *   Standard transform gestures (move/scale/rotate) to align the reference image with the grid.

### 3.4 Significant Point Panel (Right)
*   **Behavior**: Lists markers (P, Q, R, S, T) for the selected sample.
*   **Interaction**: Tapping a marker type (e.g., "P-Peak") pins that label to the current sample index.
*   **Next/Prev Point**: Buttons to jump between already-marked points (e.g., jump from R-Peak to R-Peak to check intervals).

### 3.5 Preview Pane (Bottom)
*   **Behavior**: A small, horizontally-scrolling monitor that loops the lead currently being edited.
*   **Visual**: Real-time feedback on how the manual edits look in "live" motion.

---

## 4. Course Constructor (`CourseConstructorScreen`)

### 4.1 Content Drawers (Left)
*   **Courses List**: Selection of the course to edit.
*   **Lectures List**: List of lectures within the course. Supports "Add New Lecture" and "Rename".

### 4.2 Block-Based Visual Editor (Middle)
*   **Concept**: Content is built from a list of "Blocks" rather than a single text block.
*   **Block Types**:
    *   **Header**: H1/H2 levels.
    *   **Paragraph**: Rich text/HTML support.
    *   **Math**: KaTeX editor with a symbol-assist toolbar (α, β, Σ, etc.).
    *   **ECG**: A specialized block that opens the `RhythmSelector` to link a pathology.
    *   **Table**: A visual grid for creating quiz tables or data sets.
*   **Interaction**:
    *   **Reorder**: Up/Down arrows on each block move it in the list.
    *   **Delete**: Immediate removal of the block.
    *   **Add**: A Floating Action Button (FAB) or "+" button to insert a new block at the end.

### 4.3 Live Preview (Right)
*   **Behavior**: A `LectureWebView` that re-renders the entire lecture every time a block is edited (debounced 200ms).
*   **Sync Scroll**: Tapping a block in the editor centers the preview on that block.

---

## 5. Settings & Data Management

### 5.1 SettingsDialog
*   **Grid Scheme**: Toggle between Standard (Pink), Millimetric (Blue), Dark, and Blank (for diagnostic modes).
*   **Language**: Switch between English, Russian, Spanish, and Chinese.
*   **TCP Configuration**: Input fields for IP and Port, with a "Connect/Disconnect" toggle.
*   **Data Import/Export**: Buttons to select a new `Pathologies.zip` or `Courses.zip` and to export current data (with edits) to a new file.

### 5.2 DataSourceScreen
*   **Behavior**: First-run splash screen that blocks access until valid data files are provided.
*   **Interaction**: Tapping "Pick Folder" opens the system picker. Shows total count of loaded pathologies/courses as confirmation.

---

## 6. Rendering Logic & Behavior

### 6.1 ECG Rendering Engine
*   **Sweep Line**: A "moving gap" implementation where the trace is erased just ahead of the current time point.
*   **Grid Scaling**:
    *   **Speed**: [12.5, 25, 50, 100] mm/s.
    *   **Scale (Gain)**: [0.25, 0.5, 1.0, 2.0, 4.0] mV/cm.
*   **Calibration Pulse**: Every lead starts with a standard 1mV, 200ms square pulse for calibration.

### 6.2 Comparison Mode Logic
*   **Interactive Slots**: Empty slots (3 through 12) show a grayed-out box with "Tap to select pathology".
*   **Selection Dialog**: Tapping a slot opens a searchable list.
*   **Lead Sync**: All comparison leads move in perfect sync with the primary leads, using a global `timeState` calculated in nanoseconds.

### 6.3 Constructor Smoothing Logic
*   **Kernel radius**: Default 100 samples.
*   **Algorithm**: Multi-algorithm support (Cosine, Spline, Bezier, LOESS, MLS).
*   **Behavior**: When a point is moved, the change is applied as a weighted bell curve across the radius, preventing sharp artifacts and ensuring "medical" look and feel.
