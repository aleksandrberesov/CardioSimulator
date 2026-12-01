# Plan: Port the Teaching-Monitor Heart-Rate Badge to Android

**Created:** 2026-10-08  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

**Customer request (Windows, 2026-10-08):** *«add on the monitor in the teaching mode a badge with calculated
heart rate in the right top corner».*

On Windows the Teaching monitor now shows a compact plate pinned to the monitor's top-right corner:

```
 [🔇] [🎓] [ ЧСС 72 уд/мин ]      ← top-right strip; the badge takes the corner, the existing buttons sit left of it
```

* The number is the **calculated** rate of the rhythm on screen: `60 / mean R-R`.
* It is a **passive read-out**, Teaching-only. Testing / Exam / OSCE monitors never get it (a rate on screen
  could give a quiz answer away).
* It shows **"—"** when no meaningful rate exists (see §3 rules), and is **hidden in compare mode** and when
  no rhythm is loaded.

### The data fact that shapes the whole design

The bundled dataset (495 rhythms, 10 s, 500 Hz) carries **no authored `R_PEAK` significant-point markup at all**
(only instructor-authored/overlay rhythms can). So the heart rate is almost always **detected from the signal**
(Hamilton QRS detector), and the authored-marker path is the exception. Do not build this as "read the markers
and fall back"; build it as "detection is the main path, markers win when present".

### Measured accuracy (Windows, all 495 bundled rhythms vs. a visually-adjudicated multi-lead reference)

| Estimator | median err | >10 % | >25 % | worst | false rate on VF |
|---|---|---|---|---|---|
| Lead II only, mean R-R (first cut) | 0.02 % | 5 | 2 | 41 % | **yes (157 bpm)** |
| **12-lead median + min-R-R gate (shipped)** | 0.011 % | 1 | 0 | 20 % (one paced rhythm, truth ambiguous) | **no** |

Alternatives tried and **rejected** (do not re-try): median R-R instead of mean R-R, trimmed mean R-R,
`CorrectRPeaks` refinement, combined-lead (RMS / sum-abs) single detection, other segmenters (Christov / Engzee /
SSF / Gamboa / ASI), and an inter-lead-spread guard (it blanked two *correct* values to catch one doubtful one).

---

## 2. Part A: Domain rules — new `domain/HeartRateEstimation.kt`

Windows reference: `src/CardioSimulator.Core/Domain/HeartRateEstimation.cs` and the two helpers added to
`src/CardioSimulator.Core/Domain/EcgMeasurements.cs` (`MeanRrSeconds`, `HeartRateFromRPeaks`).

Android has **no `EcgMeasurements.kt`** yet. The related plan
`2026-08-android-pqrst-readout-intervals-amplitudes-parity.md` proposes creating it. Coordinate:
* if that file exists by the time you start, add `meanRrSeconds` / `heartRateFromRPeaks` to it;
* otherwise create `domain/EcgMeasurements.kt` with just these two functions and let the pQRSt plan extend it.

### A.1 `meanRrSeconds` / `heartRateFromRPeaks` (pure)

```kotlin
/** Mean R-R (seconds) across R-peak sample indices; null with <2 peaks, fs<=0, or non-advancing peaks. */
fun meanRrSeconds(rPeakIndices: Collection<Int>, sampleRateHz: Double): Double? {
    if (sampleRateHz <= 0.0) return null
    val p = rPeakIndices.sorted()
    if (p.size < 2) return null
    var sum = 0.0
    for (i in 0 until p.size - 1) sum += (p[i + 1] - p[i]).toDouble()
    val meanSamples = sum / (p.size - 1)
    return if (meanSamples > 0.0) meanSamples / sampleRateHz else null
}

/** 60 / mean R-R, or null when the mean R-R cannot be derived. */
fun heartRateFromRPeaks(rPeakIndices: Collection<Int>, sampleRateHz: Double): Double? =
    meanRrSeconds(rPeakIndices, sampleRateHz)?.takeIf { it > 0.0 }?.let { 60.0 / it }
```

### A.2 `object HeartRateEstimation` — constants and the three rules (verbatim from Windows)

```kotlin
object HeartRateEstimation {
    const val MIN_BPM = 20.0            // detected (not authored) rates outside 20..300 are not a rhythm
    const val MAX_BPM = 300.0
    const val MIN_RR_SECONDS = 0.18     // a detected R-R shorter than this = double count / fibrillation

    // Rhythms with no meaningful rate regardless of detection: taxonomy codes
    private val RATELESS = setOf("VFIB", "VFL", "ASYSTOLE", "TDP")

    /** False for VFIB / VFL / ASYSTOLE / TDP (case-insensitive, trimmed); true for everything else incl. untagged. */
    fun hasMeaningfulRate(acronyms: List<String>?): Boolean =
        acronyms == null || acronyms.none { it.trim().uppercase() in RATELESS }

    /** Authored R_PEAK markers → rate. Needs >= 2 markers. NO range/chaos gate (authored data is taken at its word). */
    fun fromMarkers(points: List<SignificantPoint>?, sampleRateHz: Double): Double? {
        if (points.isNullOrEmpty() || sampleRateHz <= 0.0) return null
        return heartRateFromRPeaks(points.filter { it.type == EcgPointType.R_PEAK }.map { it.index }, sampleRateHz)
    }

    /**
     * Median of the per-lead mean-R-R rates over the beats a detector found on each lead.
     * A lead is SKIPPED when it has < 2 beats, ANY R-R < MIN_RR_SECONDS, or a rate outside MIN_BPM..MAX_BPM.
     * Returns null when no lead survives (flat line, fibrillation, noise => "—").
     * Median of an even count = mean of the two middle rates.
     */
    fun fromLeadPeaks(peaksPerLead: List<List<Int>>?, sampleRateHz: Double): Double? { /* see rules above */ }
}
```

**Gotchas (each one was a real bug or a measured regression on Windows):**
* **Keep mean R-R**, not median R-R (median R-R is worse on AF / ectopy / irregular rhythms and is not the
  monitor definition).
* The **per-lead chaos gate** (`any R-R < 0.18 s ⇒ drop that lead`) is what rejects VF: its mean R-R is ~187 bpm,
  which a plain 20–300 plausibility check happily accepts.
* The **identity list** (`VFIB/VFL/ASYSTOLE/TDP`) is defence in depth for VF and for authored rhythms; it is checked
  **before** the marker path, so an authored rhythm tagged VFIB also reads "—".
* Do **not** add an inter-lead spread guard.

---

## 3. Part B: Detection — new `domain/HeartRateEstimator.kt` (or `signals/`)

Windows reference: `src/CardioSimulator.App/Analysis/HeartRateEstimator.cs`.

Android already has `signals/biosppy/QrsSegmenters.kt` with `hamiltonSegmenter(signal: DoubleArray, samplingRate: Double): IntArray`.

```kotlin
object HeartRateEstimator {
    private const val MIN_LEAD_SAMPLES = 100   // Hamilton's filters need room to settle

    /** Median-of-leads rate from a Hamilton detection on EVERY loaded lead; null if no lead gives a believable rate. */
    fun fromSignal(waveforms: Map<Lead, Points>?, sampleRateHz: Double): Double? {
        if (waveforms.isNullOrEmpty() || sampleRateHz <= 0.0) return null
        val peaks = ArrayList<List<Int>>(waveforms.size)
        for (pts in waveforms.values) {
            if (pts.values.size < MIN_LEAD_SAMPLES) continue
            val signal = DoubleArray(pts.values.size) { pts.values[it].toDouble() }
            runCatching { QrsSegmenters.hamiltonSegmenter(signal, sampleRateHz).toList() }
                .onSuccess { peaks.add(it) }          // a malformed lead is skipped, the others still vote
        }
        return HeartRateEstimation.fromLeadPeaks(peaks, sampleRateHz)
    }
}
```

* Feed it the **raw** `waveforms` from `RhythmViewModel` — **not** the electrode-fault-remapped or
  artifact/filter-processed trace — so a student adding mains hum or flipping electrodes does not change the
  patient's rate. (Note: Android's SQI effect currently uses the *processed* signal; do not copy that.)
* Cost ≈ 40 ms for twelve 10 s leads → **run on `Dispatchers.Default`**, never on the main thread.
* Sample rate: `mode.calibration.sampleRateHz` (500 Hz default; no rhythm stores its own rate).

---

## 4. Part C: UI — badge composable in `ui/screens/TeachingScreen.kt`

Windows reference: `src/CardioSimulator.App/Controls/HeartRateBadge.cs`, wiring in
`src/CardioSimulator.App/Controls/MonitorViewerOverlay.cs` (`QueueHeartRateRefresh` / `RefreshHeartRate`).

### C.1 State

Next to the other monitor state in the monitor `Box` (the one containing `LeadView`s, `EosOverlay`, tips, and the
graduation-cap `IconButton` at ~L568), derive the rate with a keyed effect:

```kotlin
val heartRate by produceState<Double?>(
    initialValue = null,
    selectedRhythm, waveforms, significantPoints, mode.calibration.sampleRateHz, mode.isCompareMode,
) {
    value = null                                        // never leave the previous rhythm's number next to a new trace
    if (mode.isCompareMode || waveforms.isEmpty()) return@produceState
    if (!HeartRateEstimation.hasMeaningfulRate(selectedRhythm?.acronyms)) return@produceState
    val fs = mode.calibration.sampleRateHz.toDouble()
    HeartRateEstimation.fromMarkers(significantPoints, fs)?.let { value = it; return@produceState }
    value = withContext(Dispatchers.Default) { HeartRateEstimator.fromSignal(waveforms, fs) }
}
val showHeartRateBadge = !mode.isCompareMode && waveforms.isNotEmpty()
```

* Compose cancels/restarts `produceState` when a key changes, which gives the "last result wins" behaviour Windows
  implements with a token.
* `waveforms` here is the **raw** `rhythmViewModel.waveforms` (L247), not `displayPoints`.

### C.2 Placement (top-right corner)

* Add the badge at `Alignment.TopEnd` with `padding(top = 8.dp, end = 8.dp)` **as the right-most item**; move the
  graduation-cap `IconButton` to the **left of it** (put both in a `Row(Modifier.align(Alignment.TopEnd).padding(8.dp), spacedBy(8.dp))`
  so they cannot overlap). Windows order: `[sound][info][badge]` (Android has no sound button yet — when it is
  ported it goes left of the cap).
* The rhythm-info screen is anchored at `padding(top = 56.dp, end = 12.dp)` today, mirroring Windows' y = 56. Keep it
  **below the row**: if the row can be taller than ~44 dp (large font scale), anchor the info screen to the measured
  row height + 13 dp instead of a constant (Windows now does exactly that via a `SizeChanged` handler).
* If Android later gains a pQRSt "values card" at the same corner, it must also start below the row (Windows added
  `MonitorView.TopInset` for this: card top = strip bottom + 8).

### C.3 Look

* Plate: rounded rectangle (`RoundedCornerShape(8.dp)`, **not** a pill — the customer rejected capsule shapes),
  1.5 dp border, fill = the grid scheme's **paper** colour at ~90 % alpha, border = **trace** colour at ~70 % alpha,
  all text = **trace** colour at **full alpha** (dimming the small label/unit failed WCAG AA on the default Yellow
  and BlueGray schemes: 3.3–3.7 : 1; full alpha gives 5.1–5.4 : 1). Reuse whatever the existing cap button uses for
  the same trio so the two match.
* Content on one baseline: **label** (11 sp, SemiBold) + **number** (18 sp, Bold) + **unit** (11 sp, SemiBold),
  separated by thin spaces; `"—"` replaces number+unit when `heartRate == null`.
* **`widthIn(min = 120.dp)`** and centred text. The plate must not change width when a new rhythm lands (otherwise
  the buttons beside it shift ~10–50 dp on every rhythm change). 120 dp covers the widest 3-digit reading
  (ru `ЧСС 105 уд/мин`, hi `हृदय दर 105 bpm`).
* Swallow pointer input (don't let a tap pan/zoom the monitor underneath): `Modifier.pointerInput(Unit) { detectTapGestures { } }`
  or place it in the same non-gesture layer as the cap button.
* Accessibility: `semantics { contentDescription = "<label> <value> <unit>" }`; tooltip text = `monitor_hr_badge_tooltip`.
* Teaching only: this lives in `TeachingScreen`'s monitor, so Testing/Exam/OSCE are untouched by construction.

---

## 5. Part D: Strings (5 locales)

Add to `app/src/main/res/values/strings.xml` and `values-ru`, `-zh`, `-es`, `-hi`
(Windows source: `AppStrings.cs` keys `monitor_hr_label`, `monitor_hr_value_format`, `monitor_hr_badge_tooltip`).
Android uses printf formats, not .NET `{0:0}`.

| key | en | ru | zh | es | hi |
|---|---|---|---|---|---|
| `monitor_hr_label` | HR | ЧСС | 心率 | FC | हृदय दर |
| `monitor_hr_unit` | bpm | уд/мин | 次/分 | lpm | bpm |
| `monitor_hr_badge_tooltip` | Heart rate calculated from the ECG (mean R-R interval) | ЧСС, рассчитанная по ЭКГ (средний интервал R-R) | 根据心电图计算的心率（平均 R-R 间期） | Frecuencia cardíaca calculada a partir del ECG (intervalo R-R medio) | ईसीजी से गणना की गई हृदय दर (औसत R-R अंतराल) |

Windows keeps the number and unit in one format (`"{0:0} уд/мин"`) and splits at the number to size them
differently; on Android keep **number and unit as separate strings** (`monitor_hr_unit`) and format the number with
`"%d".format(Math.round(bpm))` — simpler and not locale-order-fragile. (`monitor_hr_format` = "HR %1$d" already
exists in `values-ru`; it is unused by this feature — do not reuse it, it has no unit.)

Rounding: Windows uses `{0:0}` (half away from zero); Kotlin `Math.round(Double)` is half-up — identical for positive rates.

---

## 6. Part E: Unit tests (JVM, no Android deps)

Port `tests/CardioSimulator.Core.Tests/HeartRateEstimationTests.cs` and the `HeartRateFromRPeaks_*` cases from
`EcgMeasurementsTests.cs` 1:1 (same inputs, same expected values), at 500 Hz. Names to keep:
rateless acronyms (case/whitespace) · ordinary rhythms incl. AFIB/AF/PVT show a rate · untagged shows a rate ·
markers use only R_PEAK · <2 markers null · authored rates are **not** range-gated (30 bpm and 600 bpm both fine) ·
single regular lead = 75 · median outvotes one bad lead (75,75,75,37.5 ⇒ 75) · odd/even median · unsorted peaks ·
too-few-beats leads ignored · **VF-like beats ⇒ null although mean R-R alone is "plausible"** · chaotic lead dropped,
clean leads still vote · **boundary: one R-R of exactly 90 samples (0.18 s) is allowed, 89 discards the lead** ·
15 bpm and 333 bpm ⇒ null · nothing usable / fs ≤ 0 ⇒ null · scales with sample rate.

The VF-like fixture (13 beats, gaps 258,187,176,62,198,157,142,183,178,103,25,261 samples) is the real shape of the
bundled VF record's detections.

---

## 7. Part F: Verification

### 7.1 Manual verification flow (Android emulator/device, Teaching → All rhythms)

Expected values come from the Windows run over the same bundled pak (500 Hz, lead set = all 12):

| Rhythm (id) | Expected badge |
|---|---|
| `ecg00035` Sinus Arrythmia | **HR 35 bpm** (34.8; a short 3-beat teaching strip — this is the data, not a bug) |
| `ecg05762` Sinus Tachycardia + clockwise rotation | **HR 105 bpm** |
| `ecg14044` Atrial Flutter + T-wave change + artificial pacing | **HR 81 bpm** (80.8; lead II alone would wrongly give 48) |
| `ecg45097` Ventricular fibrillation | **HR —** |
| `ecg00010` Asystole aVF PW3 | **HR —** |
| the three 1-beat legacy strips (`ecg00010`, `ecg00013`, `ecg00055`) | **HR —** |
| any pure "Sinus Bradycardia" / "Sinus Tachycardia" | roughly 43–59 bpm / 101–189 bpm (bands from the Windows run; a few bpm of drift is fine) |

Steps:
1. Open Teaching with "All rhythms"; confirm the badge is in the **top-right corner** with the graduation-cap
   button immediately to its left, and nothing overlaps.
2. Select each rhythm above in turn; compare the number. Between selections the badge must show **"—"**, never the
   previous rhythm's number, and the cap button must **not shift** horizontally.
3. Enter **Compare mode** → badge disappears; leave it → badge returns for the selected rhythm.
4. Open the rhythm-info screen (cap button): it opens **below** the badge row, not over it.
5. Switch language to Russian / Hindi: `ЧСС 105 уд/мин` / `हृदय दर 105 bpm` fit on the plate without clipping.
6. Switch the grid scheme (Yellow, BlueGray, Pink, blank-sheet "Bedside"): number, label and unit stay legible.
7. Add mains/muscle artifacts or an electrode fault in the monitor controls: the **rate does not change**
   (raw signal is used).
8. Open Testing and Exam: **no** heart-rate badge anywhere.
9. Pull a lecture ECG pop-over (monitor opened over a course): badge is present there too (same Teaching monitor).

### 7.2 Windows-only follow-ups intentionally NOT ported

* Windows' 3D-heart seeding (`MainScreen.xaml.cs`) still uses markers only, so for unmarked rhythms the 3D heart paces
  at a default rate while the badge shows the detected rate. Consider seeding the 3D heart from the same estimator on
  both platforms in a later change (not part of this request).
* The pQRSt "Measurements" card on Windows shows its own `HR` row computed from the *window-clipped* markers; the badge
  uses all markers/leads, so the two can differ when a detect window is chosen. Android has no card (on-trace
  overlay), so nothing to reconcile there.
