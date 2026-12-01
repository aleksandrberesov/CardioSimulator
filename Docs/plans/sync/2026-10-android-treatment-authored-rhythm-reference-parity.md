# Plan: Port "Authored Rhythm Reference Resolves by Id OR Case Number" (Treatment Protocols) to Android

**Created:** 2026-10-09  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

**Bug report (Windows):** *Precondition: in «Протоколы лечения» add a rule that turns sinus rhythm 100 into the artificial
pacemaker rhythm (ЭКС) 26 on any action, e.g. the Valsalva maneuver. Steps: Teaching → pick rhythm 100 → «Лечение» →
Valsalva. Expected: the monitor switches to rhythm 26. Actual: rhythm **11988** is shown.*

**Root cause.** A rhythm has two identities: its **id** (`ecg00026` — what files, the monitor and the Treatment engine key on)
and its **clinical-case number** (`26` — what the rhythm drawer and the protocol editor *show*, and what an instructor types).
The editor's "Real rhythm" picker stored the **raw text of its search box** as the rule's `targetPathologyId` whenever the
instructor retyped or typed a number and pressed Save without confirming a suggestion — and it left the *previous* pick's
`state` / `acronym` beside it (`Paced` + `APACE`). During treatment the panel looked the id up, found nothing (`"26" ≠
"ecg00026"`), and silently fell back to the **category's representative rhythm** for the acronym (`APACE` → the purest paced
rhythm, #11988) — so the wrong rhythm appeared with no explanation. Two related holes: a rule's *source* id stored as a bare
number never matched the id the panel seeds with (the rule never fired), and a result row whose title box was empty (rhythm
typed, nothing confirmed) was dropped as "empty", taking the whole rule's outcome with it.

**Fix on Windows (3 layers):**
1. `PathologyLookup` (Core) — ONE resolver for every form of reference: exact id (case-insensitive), the case number
   (`26`, `№26`, `#26`, `026`) and the decorated picker line (`№26 ecg00026 — Title`). An id match always beats a number match.
2. Protocol editor — on Save the real-rhythm box is re-resolved exactly like a pick (id, state, acronym, title all refreshed),
   and every result row is committed *before* the "empty row" filter.
3. Engine side — `TreatmentProtocolBridge.BuildTable` canonicalises `FromPathologyId` / `TargetPathologyId` through the loaded
   dataset (heals rules already saved with a bare number), and `TreatmentPanel.ShowRhythm` resolves the target through the same
   lookup. If the authored rhythm is genuinely not in the loaded dataset it still falls back to the category's representative
   rhythm, but now writes a **visible journal warning** instead of substituting silently.

**Goal on Android:** the Treatment protocol editor + panel (the Android Treatment feature may not exist yet — see
`2026-09-android-treatment-dialog-fixes-and-presets-parity.md` and `2026-09-android-treatment-protocols-rhythm-choice-acronym-parity.md`;
if so, fold this into that port) must behave the same: whatever form the instructor types, the rule is stored under the real id
and the sim shows exactly the rhythm the protocol names.

---

## 2. Part A: Shared lookup (`PathologyLookup`)

### Reference Windows files
- `src/CardioSimulator.Core/Domain/PathologyLookup.cs` — `Find`, `CanonicalId`
- Tests: `tests/CardioSimulator.Core.Tests/PathologyLookupTests.cs`

### Kotlin porting steps
Add to the domain package (next to `PathologyEntry`; the entry needs `id: String` and `number: Int?`):

```kotlin
object PathologyLookup {
    private const val TITLE_SEPARATOR = " — "

    /** The entry [reference] points at (id, case number, or the decorated picker line), or null. */
    fun find(pathologies: List<PathologyEntry>?, reference: String?): PathologyEntry? {
        if (pathologies == null || reference.isNullOrBlank()) return null
        var head: String = reference
        val cut = head.indexOf(TITLE_SEPARATOR)
        if (cut >= 0) head = head.substring(0, cut)

        // "№26 ecg00026" is two words, "ecg00026" / "№26" one; anything longer is prose, not a reference.
        val words = head.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty() || words.size > 2) return null
        val candidates = words.map { it.trimStart('№', '#') }.filter { it.isNotEmpty() }
        if (candidates.isEmpty()) return null

        // An id match ALWAYS beats a number match (a dataset whose ids are bare numbers must not be re-read as case numbers).
        for (c in candidates) pathologies.firstOrNull { it.id.equals(c, ignoreCase = true) }?.let { return it }
        for (c in candidates) {
            if (!c.all { it in '0'..'9' }) continue          // toIntOrNull would accept "-26" / "+26"
            val n = c.toIntOrNull() ?: continue                // overflow -> null, never throws
            pathologies.firstOrNull { it.number == n }?.let { return it }
        }
        return null
    }

    /** Canonical id for [reference]; the reference UNCHANGED when it resolves to nothing (synthetic ids such as
     *  "asystole", or ids that belong to another dataset, must survive a normalising pass). */
    fun canonicalId(pathologies: List<PathologyEntry>?, reference: String?): String? =
        if (reference.isNullOrBlank()) reference else (find(pathologies, reference)?.id ?: reference)
}
```

---

## 3. Part B: Protocol editor ("Real rhythm" picker + Save)

### Reference Windows file
- `src/CardioSimulator.App/Screens/TreatmentProtocolsScreen.cs` — `RhythmChoiceControl.ApplyPathologyToken` (now `PathologyLookup.Find`),
  `RhythmChoiceControl.Commit()` (real-rhythm mode), `EditTransitionAsync` (result rows)

### Kotlin porting steps
1. The pick handler (suggestion chosen / Enter) resolves its text with `PathologyLookup.find(allPathologies, text)`; on a hit it sets
   `selectedPathologyId = p.id`, `selectedAcronym = p.acronymList.firstOrNull()`, `derivedState = classify(effectiveAcronyms(...))`,
   the displayed text and the localized title (this part is unchanged from the existing picker).
2. **On Save (`commit()` in real-rhythm mode) run the SAME handler on whatever is currently in the box** — do not copy the raw
   text into `selectedPathologyId`. This is the core of the fix: a typed `26`, a retyped number or a pasted picker line must
   resolve to the real id **and** refresh state/acronym/title together, never leaving the previous pick's state next to a new id.
3. In the transition dialog's save path, call `commit()` on **every result row first**, and only then drop rows that are empty
   (empty = no title text **and** no chosen rhythm). Resolving fills a still-blank title, so a rhythm typed but never confirmed
   no longer vanishes with its whole outcome.
4. Leave the other two modes alone (acronym mode stores `selectedPathologyId = null` by design — it means "the category's
   representative rhythm"; display-only stores nothing).

---

## 4. Part C: Engine table + panel (`BuildTable`, `showRhythm`)

### Reference Windows files
- `src/CardioSimulator.App/Data/TreatmentProtocolBridge.cs` — `BuildTable(set, pathologies)`
- `src/CardioSimulator.App/Screens/TreatmentPanel.cs` — `Initialize` (passes the loaded entries), `ShowRhythm`
- `src/CardioSimulator.App/Localization/AppStrings.cs` — `TreatmentLogTargetMissingFormat` (`tx_log_target_missing`)

### Kotlin porting steps
1. `buildTable(set, pathologies)`: replace `row.fromPathologyId` and each result's `targetPathologyId` with
   `PathologyLookup.canonicalId(pathologies, id)` **before** grouping (rows naming the same rhythm in different forms must merge
   into one rule; the "no change" residual outcome keeps the canonical source id). Callers pass the loaded manifest entries.
2. `showRhythm(state, targetPathologyId, targetAcronym)`: when `targetPathologyId` is set, handle the synthetic ids first
   (`asystole`, `torsades`), then `PathologyLookup.find(manifestEntries, targetPathologyId)` → select `entry.id`.
3. If the lookup finds nothing, **log a warning in the journal** and only then continue with the existing fallbacks
   (acronym representative → state representative → synthesized trace):
   - EN: `Rhythm {0} from the protocol is not in the loaded dataset — showing the category's typical rhythm instead`
   - RU: `Ритм {0} из протокола не найден в загруженном наборе — показан типичный ритм этой категории`
4. Do **not** change the acronym-only path: a result authored as `APACE` (acronym mode) must still show the category's
   representative rhythm — that is the designed meaning of an acronym rule.

---

## 5. Part D: Verification

### 5.1 Unit tests to port (`PathologyLookupTests`)
| reference | dataset | expected |
| --- | --- | --- |
| `ecg00026`, `ECG00026`, `  ecg00026  ` | ids `ecg00026`(#26), `ecg00100`, `ecg11988` | the #26 entry |
| `26`, `№26`, `#26`, `026`, ` 26 ` | same | the #26 entry |
| `№26 ecg00026 — Artificial pacing rhythm`, `ecg00026 — …`, `№26 ecg00026` | same | the #26 entry (title ignored) |
| `ecg00026 — Rhythm 100` | #100 exists, #26's *title* says "Rhythm 100" | #26 (text after ` — ` never matches) |
| `26` | entry A: id `26`/number 7, entry B: id `ecg00099`/number 26 | **A** (id beats number) |
| `5` | two entries both numbered 5 | the first, deterministically |
| `27`, `ecg99999`, `99999999999999999999`, `sinus rhythm 26`, `-26`, `""`, `null`, `№` | same | `null` (no throw) |
| `canonicalId("asystole")`, `canonicalId("ecg77777")` | same | returned unchanged |

### 5.2 Manual Verification Flow
Use a build whose dataset contains a paced rhythm that is **not** the category's representative (on Windows' bundled pack:
`ecg00100` "Sinus Rhythm" → `ecg14026` "Atrial Flutter + Artificial pacing rhythm"; the representative `APACE` rhythm there is
`ecg22790`).
1. **Protocols → Edit → Add transition.** Applies to rhythm: *Real rhythm* → `100` → pick "№100 … Sinus Rhythm". Triggered by:
   *Vagal maneuver*. Results → Add → mode *Real rhythm* → pick "№14026 …", then **overwrite the box text with just `14026`**
   (or type `14026` and press Save without picking). Save.
2. Open the stored protocol JSON: the result must hold `"targetPathologyId": "<real id>"` (`ecg14026`), **not** `"14026"`.
3. **Teaching** → pick rhythm 100 → «Лечение» → *Valsalva maneuver* → *Perform*. Expected: the monitor title becomes
   "Atrial Flutter + Artificial pacing rhythm" (#14026). Before the fix: plain "Artificial pacing rhythm" (the representative).
4. Hand-edit the stored JSON so both ids are bare numbers (`"fromPathologyId": "100"`, `"targetPathologyId": "14026"`) and
   repeat step 3 → still #14026 (saved rules are healed at load).
5. Hand-edit the target to an id that exists nowhere (`ecg77777`) and repeat step 3 → the monitor shows the representative paced
   rhythm **and** the journal says the protocol's rhythm was not found.
