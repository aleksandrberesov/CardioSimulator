# CardioSimulator: Granular Tech Gap Analysis (Android vs. Windows)

This document provides a low-level comparison of specific implementation behaviors and mathematical logic found in the reference Android version that are currently missing or simplified in the Windows port.

## 1. Mathematical Logic in Waveform Editing (Constructor)

The Android version uses high-precision physics-based editing to ensure clinical-grade waveform quality.

### 1.1 Smoothing Kernels (`ConstructorViewModel.kt`)
Android implements 5 distinct weighted influence kernels. These ensure that "nudging" a sample moves a range of neighboring samples in a natural, bell-curve fashion.
*   **Cosine**: `0.5 * (1 + cos(PI * d / radius))` - Standard smooth transition.
*   **Spline (Hermite h01)**: `1.0 - (-2.0 * t^3 + 3.0 * t^2)` - Zero slope at both center and edge, extremely smooth.
*   **Bezier (Smooth Bump)**: `(1.0 - t^2)^2` - Preferred for medical curves; zero slope at center (no kink).
*   **LOESS**: `(1.0 - t^3)^3` - Local regression-style weight.
*   **MLS (Truncated Gaussian)**: Re-normalized Gaussian that reaches exactly zero at the radius boundary to prevent "step" artifacts.
    *   *Formula*: `((exp(-t^2 / 2σ^2) - edge) / (1 - edge))` where `σ=0.4`.

### 1.2 Sub-Integer Precision (`floatBuffers`)
*   **Behavior**: Android maintains a `FloatArray` accumulator for every edited lead.
*   **Logic**: When a user "nudges" a point by +1 ADC unit, the weighted change (e.g., +0.1) is added to the `floatBuffer`. The displayed `IntArray` only updates when the accumulated float value crosses a rounding threshold.
*   **Windows Gap**: Windows likely performs integer math per click, causing "stair-stepping" or losing small weighted changes.

---

## 2. Photo-to-ECG Digitization Pipeline

### 2.1 Coordinate Mapping (`TraceExtractor.kt`)
The Android version handles complex image-to-view mapping for accurate tracing.
*   **Luminance Detection**: Uses the weighted formula `(R*0.2126 + G*0.7152 + B*0.0722) / 255`.
*   **Inverse Transform**: Correctly maps view-space coordinates (where the user sees the grid) back to bitmap pixels by inverting:
    1. Pivot-relative translation.
    2. User-applied offset.
    3. User-applied rotation (`cosR`, `sinR`).
    4. User-applied scale.
    5. `ContentScale.Fit` intrinsic centering.
*   **Scan Window**: Scans ±300 view pixels around the baseline to find the darkest pixel (the trace).

### 2.2 Trace Heuristics
*   If no pixel is darker than 0.7 luminance, it holds the previous value (continuity).
*   Automatic vertical range clamping to [0, 2048] ADC range.

---

## 3. Educational Content & Course Constructor

### 3.1 Block-Based Visual Editor (`HtmlBlockEditor.kt`)
The Android version provides a rich "CMS-like" experience for content creators.
*   **KaTeX Integration**: Includes a specialized `AssistChip` row for common medical/math symbols (α, β, γ, Δ, Σ, √, frac, etc.), greatly simplifying formula entry.
*   **Table Management**: An interactive grid of `OutlinedTextField` components with dynamic row/column addition and deletion.
*   **Semantic ECG Blocks**: Direct integration with `ComparisonTargetDialog` to pick pathologies by ID rather than typing file paths.

### 3.2 View Synchronization
*   **Bi-directional Scroll**: `LaunchedEffect(scrollToBlockId)` ensures that clicking a block in the editor centers the `LectureWebView` on the rendered version, and vice versa.

---

## 4. Clinical Measurement & Visualization

### 4.1 Significant Point Overlay (`SignificantPointOverlay.kt`)
Android performs real-time clinical measurement of intervals.
*   **Vertical Layering**: Measurement lines are dynamically placed at specific Y-offsets to prevent overlap:
    *   **QRS**: Positioned above the R-peak.
    *   **P-duration**: Positioned above the P-peak.
    *   **PQ/ST Segments**: Positioned 40px above baseline.
    *   **QT Interval**: Positioned 100px below baseline.
    *   **R-R Interval**: Positioned at the very top of the monitor.
*   **Label Formatting**: Precise duration calculation: `(endIndex - startIndex) / sampleRate`. Labels are formatted as `%s %.3fs` (e.g., "QRS 0.080s").

### 4.2 Monitor Synchronization (`Monitor.kt`)
*   **High-Frequency Sync**: Uses `withFrameNanos` (Android's requestAnimationFrame equivalent) to calculate a global `timeState` in milliseconds.
*   **Global `xOffsetPx`**: A single calculated pixel offset is passed to all `Lead` components, ensuring that every trace in a 12-lead grid moves exactly in sync with the grid lines.

---

## 5. Summary of Detailed Missing Behaviors (Action Items)

1.  **Physics-Based Nudging**: Implement the `FloatArray` accumulator (floatBuffers) and the 5 smoothing kernels in the Windows `ConstructorViewModel`.
2.  **Sophisticated Trace Extraction**: Port the luminance-based pixel scan and inverse coordinate mapping to Windows.
3.  **Visual Block Editor Upgrade**:
    *   Replace raw HTML text box with a list of specialized block editors.
    *   Add the KaTeX symbol assist toolbar.
    *   Implement the interactive table editor.
4.  **Clinical Measurements**: Implement the automated interval measurement and vertical layering logic for P, PR, QRS, ST, and QT intervals.
5.  **Refined Monitor Sync**: Ensure the sweep line animation uses a high-precision timer synchronized across all lead renderers to prevent jitter.
