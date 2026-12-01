# Plan: Port Top-Right Company Logo Icon Enlarge & Compact Layout to Android

**Created:** 2026-09-20  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

The user requested making the `∞ VLN` logo icon in the top-right corner larger while keeping top bar container margins tight and compact (without expanding bar height).

In the Windows app:
1. **SVG Icon Cropping & ViewBox Optimization:** Cropped the `Assets/main_logo.svg` to strictly include the `∞ VLN` mark paths (`viewBox="0 15 3050 625"`), removing the bottom text lines. This allows the `∞ VLN` emblem to fill **100% of the image frame height**, making the icon **~76% larger visually** inside the top bar without increasing container size or margins.
2. **Compact Bar Height & Margins:** Kept `Height="46"` and tight margins `Margin="2,0,6,0"` in `Controls/TopControlPanel.xaml` so the top strip height stays compact.
3. **Color Contrast:** Maintained high-contrast electric brand blue (`#0066FF`), cyan-blue loop (`#0088FF`), and bright sky accent (`#00B4D8`).

This plan outlines porting these icon-only SVG cropping and compact layout enhancements to the Android version of CardioSimulator.

---

## 2. Part A: Top Control Panel Logo Size & Margins (`TopControlPanel.kt`)

### Android Target File:
`app/src/main/java/com/example/cardiosimulator/ui/panels/TopControlPanel.kt` (or equivalent Compose top bar)

### Instructions:
1. Ensure the logo composable uses a compact height `46.dp` with tight horizontal padding `4.dp`:
   ```kotlin
   Image(
       painter = painterResource(id = R.drawable.main_logo),
       contentDescription = "VLN Logo",
       modifier = Modifier
           .height(46.dp)
           .padding(horizontal = 2.dp),
       contentScale = ContentScale.Fit
   )
   ```

---

## 3. Part B: Logo Asset Cropping & Contrast Parity (`main_logo.xml` / `main_logo.svg`)

### Android Target File:
`app/src/main/res/drawable/main_logo.xml` or `app/src/main/assets/main_logo.svg`

### Instructions:
1. Copy or convert the updated emblem-only `main_logo.svg` (`viewBox="0 15 3050 625"`) from `Win/src/CardioSimulator.App/Assets/main_logo.svg` to Android VectorDrawable format.
2. Ensure vector path fills match the high-contrast palette (`#0066FF`, `#0088FF`, `#00B4D8`).

---

## 4. Part C: Verification

### 4.1 Manual Verification Flow
1. Build and run the Android app on an emulator or physical device.
2. Observe the top-right corner of the top control bar.
3. Verify that the `∞ VLN` icon mark is large, bold, and high-contrast, while the top bar container remains compact with zero extra vertical margins.
