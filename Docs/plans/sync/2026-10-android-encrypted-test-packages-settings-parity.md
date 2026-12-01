# Plan: Port Encrypted Test Packages and Settings Import/Export to Android

**Created:** 2026-10-24  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**  

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

Self-assessment tests and question bank items contain proprietary, clinically validated educational materials, answers, and explanations. Previously, tests were stored on the user's machine as human-readable, loose `.json` files in the app storage folder.

To protect this information and maintain parity with the encrypted `.pak` distribution used for ECG pathologies and courses:
1. **Unified Encrypted Package Format (`.pak`)**:
   - Tests and question bank questions (and optional stimulus images) are packaged together inside an AES-256-GCM encrypted ZIP container (`tests.pak` / `Assets/Tests.pak` or `Assets/QuestionBank.pak`).
   - Pack schema:
     - `tests/<testId>.json` (individual authored tests)
     - `bank.json` (question bank array)
     - `themes.json` (optional themes list)
     - `images/<filename>` (stimulus images for image-based questions)
2. **Encrypted Overlay Storage at Rest**:
   - Newly authored, edited, or imported tests on the client are stored in an AES-256-GCM encrypted overlay (`overlay/tests.pak`) via copy-on-write with tombstoning (`deleted_tests.txt`, `deleted_questions.txt`).
   - Loose plaintext `.json` files in local storage are migrated into the encrypted overlay on first launch and purged.
3. **Settings Dialog Controls**:
   - Added a dedicated "Test Data" section in the Settings dialog, matching the existing "ECG Data" and "Course Data" sections:
     - **Change test pack** (`TestChangeZip`): Pick a `.pak` file to replace active tests/questions.
     - **Reset to default** (`TestResetDefault`): Revert to the bundled `Tests.pak` / `QuestionBank.pak`.
     - **Export test pack** (`TestExportZip`): Export active tests, bank questions, and images to a distributable encrypted `tests.pak`.
   - Admin mode support: added `AppBlock.SettingsTestData` to enable hiding/locking the test data section from students on managed installations.

---

### 1.1 Offline Packaging Tool (`TestPacker`)
- Added offline packaging tool `tools/TestPacker` (matching `OskePacker` and `QuestionBankPacker`):
  ```powershell
  dotnet run --project tools/TestPacker -- <sourceDir> <out.pak>
  ```
  Scans and compiles test JSON files, `bank.json` (or `bank/*.json`), `themes.json`, and `images/` into an encrypted `.pak` package with verification.

## 2. Part A: Core Encrypted & Overlay Data Sources

### 2.1 Target Files:
- `app/src/main/java/com/example/cardiosimulator/data/TestData.kt`
- `app/src/main/java/com/example/cardiosimulator/data/crypto/ChunkedPack.kt` (or package reader)

### 2.2 Changes:
1. **`IWritableTestSource` and `IWritableQuestionBankSource` interfaces**:
   - Split reading from writing so encrypted read-only packs can be safely wrapped with writable overlays.
   ```kotlin
   interface IWritableTestSource : ITestSource {
       fun writeTest(test: Test): Boolean
       fun deleteTest(id: String): Boolean
   }

   interface IWritableQuestionBankSource : IQuestionBankSource {
       fun writeQuestion(question: TestQuestion): Boolean
       fun deleteQuestion(id: String): Boolean
       fun deleteAll(): Boolean
   }
   ```

2. **`EncryptedTestSource`**:
   - Implements `ITestSource` and `IQuestionBankSource`.
   - Opens an encrypted pack (`EncryptedArchive` / `ChunkedPack`).
   - Parses entries:
     - `tests/*.json` -> `readTests()`, `readTest(id)`
     - `bank.json` -> `readQuestions()`, `readQuestion(id)`
     - `images/*` -> `readAsset(relativePath)`

3. **`OverlayTestSource` & `OverlayQuestionBankSource`**:
   - Backed by an encrypted overlay file (e.g. `WritableEncryptedOverlay` or encrypted SQLite/SharedPreferences).
   - Reads: checks overlay first, filters out entries recorded in tombstones (`deleted_tests.txt` / `deleted_questions.txt`), then falls back to base.
   - Writes: writes new/modified tests or questions into the encrypted overlay and clears any corresponding tombstone.
   - Deletes: removes from overlay; if present in base, adds ID to tombstones.

4. **Legacy Plaintext Migration**:
   - On startup, scan existing `filesDir/tests/` and `filesDir/tests/bank/` for loose `.json` files.
   - Import them into the encrypted overlay and delete the plaintext files.

---

## 3. Part B: Preferences & App ViewModel Wiring

### 3.1 Target Files:
- `app/src/main/java/com/example/cardiosimulator/data/DataSourcePrefs.kt`
- `app/src/main/java/com/example/cardiosimulator/ui/viewmodels/MainViewModel.kt` (or `AppViewModel.kt`)

### 3.2 Changes:
1. In `DataSourcePrefs.kt`:
   - Add DataStore key for custom test pack URI:
   ```kotlin
   val KEY_TESTS_TREE_URI = stringPreferencesKey("tests_tree_uri")
   ```
2. In ViewModel:
   - Hold `_activeTestPack: EncryptedTestSource?`.
   - Add methods:
     - `setTestsFolder(uri: Uri)`: decrypts and validates pack, configures overlay, and persists URI to DataStore.
     - `resetTestsFolderToDefault()`: clears URI and resets to bundled `Assets/Tests.pak` or `Assets/QuestionBank.pak`.
     - `exportTestsZip(destUri: Uri)`: builds encrypted `.pak` containing `tests/*.json`, `bank.json`, `themes.json`, and referenced image stimuli.
3. In `AdminMode` / `AppBlock`:
   - Add `SettingsTestData` block enum so administrators can toggle visibility of the test data section.

---

## 4. Part C: Settings Dialog UI & Strings

### 4.1 Target Files:
- `app/src/main/java/com/example/cardiosimulator/ui/dialogs/SettingsDialog.kt`
- `app/src/main/res/values/strings.xml` (and `values-ru`, `values-zh`, `values-es`, `values-hi`)

### 4.2 Changes:
1. Add strings to resource files:
   - `test_data_title`: "Test Data" / "Данные тестов"
   - `test_change_zip`: "Change test pack" / "Сменить пакет тестов"
   - `test_reset_default`: "Reset to default" / "Сбросить по умолчанию"
   - `test_export_zip`: "Export test pack" / "Экспорт пакета тестов"
2. In `SettingsDialog.kt`:
   - Add "Test Data" section with a 3-button row:
     - **Change test pack**: invokes file picker for `.pak` files (`SetTestsFolder`).
     - **Reset to default**: calls `ResetTestsFolderToDefault`.
     - **Export test pack**: invokes SAF save picker for `tests.pak` and runs background export.
   - Gate section visibility on student edition vs full edition, and respect `AppBlock.SettingsTestData` admin visibility setting.

---

## 5. Part D: Verification

### 5.1 Manual Verification Flow
1. **Verification of Encrypted Rest State**:
   - Create or edit a test in the Test Constructor.
   - Inspect the app's internal storage (`filesDir/tests`).
   - Verify that **no** `.json` files are created on disk; verify that `overlay/tests.pak` is updated and encrypted.
2. **Export and Import Test Pack**:
   - Open Settings → Test Data.
   - Click "Export test pack", choose a destination file (`exported_tests.pak`).
   - Change or reset tests to verify default state.
   - Click "Change test pack", select `exported_tests.pak`.
   - Verify all authored tests and question bank items load accurately.
3. **Admin Mode Gating**:
   - Enter Administrator mode, uncheck "Test Data" in the visible blocks checklist.
   - Switch back to User mode.
   - Open Settings dialog and verify the "Test Data" section is hidden.
