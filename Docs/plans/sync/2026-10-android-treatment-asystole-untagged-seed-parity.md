# Plan: Port "Untagged Asystole Recording" Seeding of the Treatment Panel to Android

**Created:** 2026-10-09  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

**Bug report (Windows, build 1.0.1.670):** *Teaching → pick rhythm "10 Асистолия" → press «Лечение» → the panel header reads
"Ритм: Синусовый ритм" instead of "Ритм: Асистолия".*

**Root cause.** The «Лечение» panel seeds its engine state from the rhythm currently on the monitor by classifying the
rhythm's **taxonomy acronyms** (`TreatmentRhythmMap.ClassifyByAcronyms`). The bundled dataset's only asystole recording —
№10, `ecg00010`, "Asystole aVF PW3" (the `.dat` header carries `NameRu` "Асистолия"; the manifest row does not, the app
fills it in from the `.dat`) — has **no acronyms at all**: it is the single untagged rhythm of the 495 in the pak, because the
customer's acronym taxonomy has **no asystole code** to tag it with. Classification returned "no category", the seeding was
skipped, and the engine kept its default state (`Sinus`). Worse, with the panel already open on another rhythm (say VF) and
then picking №10, the panel kept showing the *previous* state.

**Fix on Windows.** `TreatmentRhythmMap.EffectiveAcronyms(acronyms, titleEn, nameRu)` returns the rhythm's own tags and, **only
when those tags do not classify the rhythm** and its English title or Russian name says asystole (whole word `asystol…` /
`асистол…`), appends the app-internal pseudo-acronym `ASYSTOLE`. The panel classifies and seeds the engine with this effective
list, so both the state **and** the acronym-keyed authored rules ("from ASYSTOLE") see the rhythm. The protocol editor's
"real rhythm" choice uses the same helper so a rule bound to №10 resolves to the asystole state instead of to nothing.

**Pitfall that must survive the port:** the substring `асистол` / `asystol` sits inside **`экстрасистолия` / `extrasystole`**
(premature beats — PVC, SVPB, JPT …). A plain substring match would show every extrasystole as cardiac arrest with the
«начните СЛР» banner. The match must be a **whole-word-prefix** match (the Windows regex starts with `\b`).

**Goal on Android:** the Treatment panel (see `2026-09-android-treatment-protocols-rhythm-choice-acronym-parity.md` and
`docs/plans/active/2026-08-treatment-mode-and-monitor-compaction.md` — the Android panel may not exist yet; if so, fold this
into that port) must classify the untagged asystole recording as asystole, and nothing else by name.

---

## 2. Part A: Domain helper (`TreatmentRhythmMap`)

### Reference Windows file
- `src/CardioSimulator.Core/Domain/Treatment/TreatmentRhythmMap.cs` — `AsystoleAcronym`, `EffectiveAcronyms`, `NamesAsystole`
- Tests: `tests/CardioSimulator.Core.Tests/TreatmentEngineTests.cs` (region "Seeding from a real rhythm that carries no usable tag")

### Kotlin porting steps
Add to the Kotlin `TreatmentRhythmMap` (the port of the C# class) and use the constant inside `classifyByAcronyms` too:

```kotlin
const val ASYSTOLE_ACRONYM = "ASYSTOLE"

// Whole-word "asystol-" / "асистол-". Written with an explicit lookbehind instead of \b so the behaviour does not
// depend on how a given regex engine / JDK version defines a "word" character for Cyrillic.
// The lookbehind is what keeps "extrasystole" / "экстрасистолия" out.
private val asystoleName = Regex(
    "(?<![\\p{L}\\p{N}_])(?:asystol|асистол)",
    RegexOption.IGNORE_CASE
)

private fun namesAsystole(name: String?): Boolean =
    !name.isNullOrBlank() && asystoleName.containsMatchIn(name)

/** Own taxonomy tags, plus ASYSTOLE only when those tags classify nothing but the name says asystole. */
fun effectiveAcronyms(acronyms: List<String>?, titleEn: String?, nameRu: String?): List<String> {
    val own = acronyms ?: emptyList()
    if (classifyByAcronyms(own) != null) return own          // explicit tags always win
    if (!namesAsystole(titleEn) && !namesAsystole(nameRu)) return own
    return own + ASYSTOLE_ACRONYM
}
```

Notes:
- `classifyByAcronyms` already tests `ASYSTOLE` first ("specific/dangerous before generic"); keep that order.
- Case-insensitivity must cover Cyrillic (`Асистолия`). Kotlin's `Regex` adds `UNICODE_CASE` whenever `IGNORE_CASE` is set,
  so the snippet above is enough; if the pattern is ever built with `java.util.regex.Pattern` directly, pass
  `CASE_INSENSITIVE or UNICODE_CASE` (the `Асистолия` unit test below catches a miss).

---

## 3. Part B: Seeding the panel (and the editor choice)

### Reference Windows files
- `src/CardioSimulator.App/Screens/TreatmentPanel.cs` — `SeedFromCurrentRhythm`
- `src/CardioSimulator.App/Screens/TreatmentProtocolsScreen.cs` — `RhythmChoiceControl.ApplyPathologyToken` (`DerivedState`)

### Kotlin porting steps
1. Where the panel seeds from the displayed rhythm, compute the effective list once and use it for **both** the
   classification and the engine's `currentAcronyms`:
   ```kotlin
   val acronyms = TreatmentRhythmMap.effectiveAcronyms(entry.acronymList, entry.titleEn, entry.nameRu)
   TreatmentRhythmMap.classifyByAcronyms(acronyms)?.let { state ->
       viewModel.seedState(state, entry.id, title, acronyms)
   }
   ```
   This runs on panel open **and** on every selected-rhythm change while the panel is open (so VF → №10 flips the status).
2. In the protocol editor's real-rhythm picker, set `derivedState = classifyByAcronyms(effectiveAcronyms(p.acronymList, p.titleEn, p.nameRu))`
   (leave `selectedAcronym = p.acronymList.firstOrNull()` untouched).
3. Do **not** change behaviour for rhythms that carry no ACLS category (e.g. atrial flutter): on Windows they still keep the
   previous/default state — that is a separate, undecided product question, not part of this plan.

---

## 4. Part C: Verification

### 4.1 Unit tests to port (same cases as Windows)
| titleEn | nameRu | expected |
| --- | --- | --- |
| `Asystole aVF PW3` | – | asystole (the shipped №10) |
| `Asystole`, `ASYSTOLE`, `Ventricular asystole` | – | asystole |
| – | `Асистолия` | asystole |
| `Ventricular extrasystole` | `Желудочковая экстрасистолия` | **no** category, list unchanged |
| `Junctional extrasystole` | `Узловая экстрасистола` | **no** category |
| `Atrial Flutter`, `Sinus Rhythm`, `null` | – | **no** category |
| tags `[VFIB]`, title `Ventricular fibrillation, then asystole` | – | stays VF (tags win) |
| tags `[SARR]`, title `Asystole` | – | `[SARR, ASYSTOLE]` → asystole |

### 4.2 Manual Verification Flow
1. Launch the app on a build that bundles the same `Pathologies.pak` (rhythm №10 = `ecg00010`, "Asystole aVF PW3" / «Асистолия»).
2. Open **Teaching**, pick **10 Асистолия** in the rhythm list.
3. Press **«Лечение»**. Expected: header **«Ритм: Асистолия»**, red banner «Остановка кровообращения — начните СЛР», the
   event log says «Исходный ритм: Асистолия». (Before the fix: «Ритм: Синусовый ритм».)
4. Keep the panel open and pick **45097 Фибрилляция желудочков** → header becomes «Ритм: Фибрилляция желудочков»; pick **10** again → «Ритм: Асистолия».
5. Pick any extrasystole rhythm (PVC / SVPB) → the header must **not** say «Асистолия» and the CPR banner must not appear.
