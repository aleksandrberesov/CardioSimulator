# Plan: Port VLN-Guard Licensed Demo Builds & Fail-Closed Evaluation to Android

**Created:** 2026-10-23  
**Status:** NOT STARTED  
**Direction:** **Windows → Android**

**Target (Android) source root:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\`  
**Reference (Windows) source root:** `E:\VLN_Project\CardioSimulator\Win\src\`  

---

## 1. Background & Goals

In the Windows repository (`CardioSimulator\Win`), the production and demo build pipelines (`tools/build-production.ps1` and `tools/build-demo.ps1`) and the runtime license/demo gate (`src/CardioSimulator.App/DemoGuard.cs`) were updated so that `Demo` and `FullDemo` deliverables are built as **VLN-Guard licensed demos** (`-p:RequireLicense=true` alongside `-p:DemoTrialDays=N`) by default:

1. **VLN-Guard Licensed Demo Builds by Default**:
   - `Demo` (Limited configuration) and `FullDemo` (Release configuration) now stamp `BuildInfo.RequireLicense = true` and `BuildInfo.DemoTrialDays = N` (10 days for `Demo`, 30 days for `FullDemo`), requiring a signed `.vlnlic` certificate or Customer-Specific Trial Key (`VLN-CSIM-TRIAL-...` / `VLN-CSIM-FULL-...`) at launch.
   - Perpetual editions (`Full` and `Light`) explicitly pass `-p:RequireLicense=false -p:DemoTrialDays=0` so shared build artifacts and generated `BuildInfo` metadata reset cleanly.
   - An optional `-UnlicensedCompileTimeDemo` switch remains available if a legacy unkeyed build-date-only demo is ever explicitly requested.
2. **Fail-Closed Exception Handling When `RequireLicense` Is `true`**:
   - In `DemoGuard.Evaluate()`, if `BuildInfo.RequireLicense` is `true` and `EvaluateVlnCertificate()` throws an unexpected exception, the `catch` block now fails **closed** (`IsDemo: true, IsExpired: true, Lock: DemoLockReason.Unlicensed`) rather than falling through to compile-time `TrialDays` evaluation (which could otherwise unlock the app if `DemoTrialDays == 0`).

On Android (`E:\VLN_Project\CardioSimulator\Android`), the goal is to mirror this build configuration and runtime fail-closed behavior so Android `Demo` / `FullDemo` APK/AAB deliverables are similarly gated by VLN-Guard (`BuildConfig.REQUIRE_LICENSE = true` and `BuildConfig.DEMO_TRIAL_DAYS = N`) and fail closed on unexpected evaluation errors.

---

## 2. Part A: Gradle Build Configuration (`Android/app/build.gradle.kts`)

### 2.1 Expose `REQUIRE_LICENSE` and `DEMO_TRIAL_DAYS` in `BuildConfig`
- **Target File:** `E:\VLN_Project\CardioSimulator\Android\app\build.gradle.kts`
- Read Gradle project properties (`-PrequireLicense` and `-PdemoTrialDays`) so CLI/distribution scripts can stamp VLN-Guard demo requirements into `BuildConfig`:
  ```kotlin
  val requireLicense: Boolean = (project.findProperty("requireLicense")?.toString()?.toBooleanStrictOrNull()) ?: false
  val demoTrialDays: Int = (project.findProperty("demoTrialDays")?.toString()?.toIntOrNull())?.coerceIn(0, 3650) ?: 0
  ```
- In `defaultConfig`, add the corresponding `buildConfigField` entries:
  ```kotlin
  buildConfigField("boolean", "REQUIRE_LICENSE", requireLicense.toString())
  buildConfigField("int", "DEMO_TRIAL_DAYS", demoTrialDays.toString())
  ```
- In any Android distribution/demo build scripts (e.g., assembling `Demo` and `FullDemo` APKs alongside perpetual `Full` and `Limited` APKs):
  - Pass `-PrequireLicense=true -PdemoTrialDays=10` for `Demo` (`assembleLimitedRelease`) and `-PrequireLicense=true -PdemoTrialDays=30` for `FullDemo` (`assembleFullRelease`), unless an `-UnlicensedCompileTimeDemo` flag is explicitly specified.
  - Explicitly pass `-PrequireLicense=false -PdemoTrialDays=0` when building the perpetual `Full` and `Limited` deliverables so `BuildConfig` resets cleanly.

---

## 3. Part B: Runtime Fail-Closed Gate (`DemoGuard.kt`)

### 3.1 Fail Closed in `DemoGuard.evaluate()` When `BuildConfig.REQUIRE_LICENSE` Is `true`
- **Target File:** `E:\VLN_Project\CardioSimulator\Android\app\src\main\java\com\example\cardiosimulator\licensing\DemoGuard.kt` (or equivalent license/demo gate component)
- **Reference Windows File:** `E:\VLN_Project\CardioSimulator\Win\src\CardioSimulator.App\DemoGuard.cs` (lines 169–205)
- Ensure that when `hasInstalledCertificate || BuildConfig.REQUIRE_LICENSE` is evaluated inside `try { ... } catch (e: Throwable) { ... }`, any unexpected exception caught when `BuildConfig.REQUIRE_LICENSE == true` immediately returns a locked `DemoStatus` (`isDemo = true`, `isExpired = true`, `lock = DemoLockReason.Unlicensed`) instead of falling through to the compile-time `DEMO_TRIAL_DAYS` check:
  ```kotlin
  try {
      if (hasInstalledCertificate || BuildConfig.REQUIRE_LICENSE) {
          val status = evaluateVlnCertificate()
          lastStatus = status
          return status
      }
  } catch (_: Throwable) {
      if (BuildConfig.REQUIRE_LICENSE) {
          currentGrantsFullEdition = true
          val today = LocalDate.now()
          val failClosed = DemoStatus(
              isDemo = true,
              isExpired = true,
              daysRemaining = -1,
              buildDate = today,
              expiryDate = today,
              trialDays = trialDays,
              lock = DemoLockReason.Unlicensed,
              today = today,
              latestKnownDate = today,
              hasCertificate = false,
              hardwareMatchScore = 0
          )
          lastStatus = failClosed
          return failClosed
      }
      // Fall through to compile-time evaluation only if RequireLicense is false
  }
  ```

---

## 4. Part C: Verification

### 4.1 Automated & Build Verification
1. Build the Android `limitedRelease` demo variant with `-PrequireLicense=true -PdemoTrialDays=10`:
   ```powershell
   ./gradlew assembleLimitedRelease -PrequireLicense=true -PdemoTrialDays=10
   ```
   Verify that generated `BuildConfig.java` contains `public static final boolean REQUIRE_LICENSE = true;` and `public static final int DEMO_TRIAL_DAYS = 10;`.
2. Build the perpetual `limitedRelease` variant with `-PrequireLicense=false -PdemoTrialDays=0`:
   ```powershell
   ./gradlew assembleLimitedRelease -PrequireLicense=false -PdemoTrialDays=0
   ```
   Verify that `BuildConfig.java` resets to `REQUIRE_LICENSE = false` and `DEMO_TRIAL_DAYS = 0`.

### 4.2 Manual Verification Flow
1. Install the VLN-Guard licensed demo APK (`REQUIRE_LICENSE = true`) on an Android device/emulator with no `.vlnlic` certificate present.
2. Launch the app and verify it immediately displays the **VLN-Guard Activation Card** (`DemoLockReason.Unlicensed`) rather than starting an unkeyed build-date countdown.
3. Activate with a `VLN-CSIM-TRIAL-...` key (or offline `.vlnreq` QR response) and confirm the trial countdown begins from the activation date.
4. Activate with a `VLN-CSIM-FULL-...` commercial key and confirm the demo upgrades in-place to an unlocked perpetual edition without reinstalling.
