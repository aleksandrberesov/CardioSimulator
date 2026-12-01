# Plan: Port Quick Test Launcher Compact Adaptive Layout for Low Resolution Displays to Android

**Created:** 2026-10-23  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

When `QuickTestScreen` is launched on displays with low vertical resolution (such as 1024×768, 1280×720, or tablets / compact Android devices in landscape orientation), the fixed top sections (Header, Theme selector, Student selector, Action choice cards, and list headers) along with persistent bottom buttons occupied almost the entire available height (~640px+).

Consequently, the middle scrollable region (`_itemsScroll`) containing the available test cards or test generator was compressed into a ~15px squished slit ("scroll zone") where items were clipped and unusable.

To fix this:
1. **Dynamic Compact Detection**: Detect when available height is constrained (`Height < 760` DIPs or low display resolution).
2. **Side-by-Side Compact Selectors**: Place Theme and Student / Group selectors side by side in a 2-column grid rather than two stacked full-width rows (saving ~90px).
3. **Compact Action Buttons**: Transform the large vertical action cards (Ready Test / Generate) into sleek horizontal buttons with inline icons and labels (saving ~90px).
4. **Tightened Spacings & Margins**: Reduce container margins, padding, and stack spacings (saving ~60px).
5. **Generous Scroll Zone**: Reclaims ~240px of vertical space, allowing 4–5 full test cards to be visible with smooth vertical scrolling and zero squishing.

This plan details implementing equivalent adaptive compact behavior for Android Jetpack Compose (`QuickTestScreen.kt`).

---

## 2. Part A: Screen Layout Adaptation (`QuickTestScreen.kt`)

- **Target Component:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\ui\screens\QuickTestScreen.kt`
- **Compose Layout Adjustments:**
  1. **Adaptive Height Check**:
     - Inspect `BoxWithConstraints` maxHeight or `LocalConfiguration.current.screenHeightDp`.
     - Define `val isCompact = maxHeight < 760.dp || configuration.screenHeightDp < 760`.
  2. **Compact Theme & Student Selectors**:
     - When `isCompact` is true, wrap the Theme dropdown and Student/Group dropdown inside a single `Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp))` with `Modifier.weight(1f)` per column, rather than two separate full-width `Column` rows.
     - Reduce dropdown field heights (e.g. `minHeight = 40.dp`) and font sizes (14sp instead of 18sp).
  3. **Compact Action Choice (Ready Test / Generate)**:
     - When `isCompact` is true, render the action buttons horizontally with icon + title side by side (`Row(verticalAlignment = Alignment.CenterVertically)`), omitting the secondary description text and reducing padding to `8.dp`.
  4. **Available Tests List / Generator**:
     - Set a minimum height constraint (`Modifier.heightIn(min = 80.dp).weight(1f)`) so the list of test cards never squishes below usable height.
     - In test cards, adjust padding and font sizes slightly in compact mode so 3–5 tests are simultaneously visible.

---

## 3. Part B: Verification

### 3.1 Manual Verification Flow
1. Run the Android app on a compact device or emulator in landscape mode (e.g., 800×480, 1024×600, or standard 720p landscape).
2. Navigate to **Testing** (`Тестирование`) -> **Individual** (`Индивидуальное`).
3. Verify that:
   - Theme and Student selectors appear side by side in one row.
   - Ready Test / Generate action buttons are compact and single-line.
   - The "Available tests" list has ample vertical room and displays multiple readable test cards.
   - No squished or 15px-tall scroll strip appears.
   - Switching to "Generate" cleanly shows test-type chips and parameter inputs without overflow.
