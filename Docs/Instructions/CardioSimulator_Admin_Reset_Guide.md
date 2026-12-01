# CardioSimulator Administrator Guide: Admin Password Reset & 3D Model Path Points Recovery

This technical manual provides step-by-step procedures for system administrators and instructors running **CardioSimulator (antiAI-ECG-Simulator)** on Windows.

---

## Technical Quick Reference

| Parameter | Value |
| :--- | :--- |
| **Target Data Path (Windows)** | `%LOCALAPPDATA%\antiAI-ECG-Simulator` *(or `%LOCALAPPDATA%\CardioSimulator`)* |
| **Preferences & PIN File** | `prefs.json` |
| **Custom 3D Models Folder** | `models/` |
| **Pathology & Course Overlays** | `overlay/*.pak` |

---

## 1. Resetting the Admin Password (PIN)

In CardioSimulator, instructor privileges are secured via an Admin PIN hashed with SHA-256 and salted inside the local user preferences file (`prefs.json`). If the Admin PIN is forgotten, access can be restored by modifying or removing these preference keys directly.

### Step-by-Step PIN Reset Procedure:

1. **Close Application:** Ensure CardioSimulator is completely shut down.
2. **Open AppData Folder:** Press `Win + R` on your keyboard, type `%LOCALAPPDATA%\antiAI-ECG-Simulator`, and hit **Enter**. *(If not found, open `%LOCALAPPDATA%\CardioSimulator`).*
3. **Edit `prefs.json`:** Open the `prefs.json` file in Notepad, VS Code, or any text editor.
4. **Remove PIN Keys:** Delete the `admin_pin_hash` and `admin_pin_salt` lines from the file.

```json
{
  "app_role": "User",
  // Delete these two lines:
  "admin_pin_hash": "...",
  "admin_pin_salt": "...",
  "language_tag": "en"
}
```

> **Alternative:** You can also safely delete the entire `prefs.json` file. CardioSimulator will recreate it with default settings on next launch.

5. **Launch CardioSimulator & Set New PIN:** Start the application and navigate to **Settings**. The system will detect that no PIN exists (`HasAdminPin = false`). Click **Enter Admin**, then set a new PIN if desired.

---

## 2. Restoring & Recreating 3D Model Path Points & Overlays

Path points, 3D anatomical markers, and ECG lead tip overlays (vertical/horizontal lines, labels, segment ranges) are managed by `HeartModelStore` and the content overlay pipeline. If points were deleted or corrupted while in User mode, you can restore them using one of the methods below without Admin access.

### Option A: Reset 3D Model to Bundled Defaults
1. **Close CardioSimulator** completely.
2. Navigate to `%LOCALAPPDATA%\antiAI-ECG-Simulator\models` in Windows File Explorer.
3. Delete any custom `heart.*` files (e.g., `heart.glb`, `heart.obj`) or delete the `models` folder.
4. **Restart CardioSimulator**. The app's `HeartModelStore` automatically detects the missing user override and loads the official bundled model from `Assets/Models/heart.*`.

### Option B: Restore Erased Pathology & ECG Tip Overlays
1. **Close CardioSimulator**.
2. Navigate to `%LOCALAPPDATA%\antiAI-ECG-Simulator\overlay`.
3. Delete the overlay package files: `pathologies.pak` and `courses.pak` (or any custom `pathologies-*.pak` files).
4. **Restart CardioSimulator**. Deleting these overlay deltas removes all tombstone deletions and custom modifications, reverting all pathology point markers, lead tips, and annotations back to factory defaults.

### Option C: Recreating Path Points Manually in App
1. After resetting the Admin PIN (Section 1), switch to **Admin mode** in Settings.
2. Open any pathology or ECG lead editor screen (e.g., Segment Range Canvas / Editable Lead Control).
3. Use the **Point / Line / Label / Range** tools to click on the 3D canvas or lead waveform. Points are converted to data-space `TipPoint(Sample, Adc)` coordinates and saved into your active pathology overlay.

---

> **Important Data Integrity Note:** Deleting `overlay/*.pak` files will reset all customized pathologies and course edits created on this machine. If you have custom authoring data you wish to preserve, create a backup of the `overlay/` directory prior to deletion.
