# VLN-Guard Licensing, Key Generation & Demo/Trial Build Guide

This document explains how to run the **`VLN-Guard`** License Server (`VlnLicenseServer.exe` and `vln-lic.exe`), issue Customer-Specific Trial and Commercial keys, build `antiAI ECG Simulator` (`CardioSimulator/Win`) deliverables, and activate workstations online or offline (air-gapped).

---

## 1. Starting the License Server (`VlnLicenseServer.exe`)

Published binaries live in `E:\VLN_Project\LicenseServer\artifacts\publish\`.

### Option A — Run in the Background (Recommended)
```powershell
# Starts VlnLicenseServer.exe hidden in the background and opens the Admin portal
E:\VLN_Project\LicenseServer\tools\start-server-bg.ps1 -OpenBrowser
```
To stop the background server:
```powershell
E:\VLN_Project\LicenseServer\tools\stop-server.ps1
```

### Option B — Run in Console (Foreground)
```powershell
E:\VLN_Project\LicenseServer\artifacts\publish\VlnLicenseServer.exe
```

Endpoints:
- **Admin & Keygen Portal**: `http://localhost:5100/admin` (toggle `EN` / `RU` top-right)
- **Public Air-Gapped Activation Portal**: `http://localhost:5100/activate`
- **Local License Store**: `E:\VLN_Project\LicenseServer\artifacts\publish\App_Data\vln_licenses.json`

---

## 2. Creating License Keys & Customer-Specific Trial Keys

### Method 1 — Via Web Admin Portal (`http://localhost:5100/admin`)
1. Open `http://localhost:5100/admin`.
2. Under **Issue New License Key**, enter:
   - **Organization / Customer** (e.g., `Sechenov Sim Center`).
   - **Product**: `CardioSimulator (antiAI ECG Simulator)`.
   - **Edition**:
     - `instructor_full` — **Full Edition** (includes all 4 constructors and `.pak` import/export).
     - `student_limited` — **Student Limited Edition (Light)** (constructors and export hidden).
   - **Max Seats**: number of workstations allowed to activate with this key.
   - **Trial Days**:
     - **`> 0` (e.g., `10`, `14`, `30`)** — issues a **Customer-Specific Trial Key** (`VLN-CSIM-TRIAL-XXXX-XXXX`). The trial countdown begins **when the customer activates the key**, not when the binary was built.
     - **`0`** — issues a **Perpetual Commercial Key** (`VLN-CSIM-FULL-XXXX-XXXX` or `VLN-CSIM-STUD-XXXX-XXXX`).
3. Click **Issue Key** and copy the generated key.

### Method 2 — Via Command Line (`vln-lic.exe`)
```powershell
cd E:\VLN_Project\LicenseServer\artifacts\publish

# 1. 14-day Customer-Specific Trial Key (Full Instructor Edition, 2 seats)
.\vln-lic.exe keygen --org "Sechenov Sim Center" --product cardio_simulator --edition instructor --trial-days 14 --seats 2

# 2. Perpetual Commercial Key (Full Instructor Edition, 5 seats)
.\vln-lic.exe keygen --org "Moscow Medical Academy" --product cardio_simulator --edition instructor --trial-days 0 --seats 5

# 3. Perpetual Student Classroom Key (Limited Edition, 25 seats)
.\vln-lic.exe keygen --org "ECG Student Lab" --product cardio_simulator --edition student --trial-days 0 --seats 25

# List all issued keys and activations
.\vln-lic.exe list
```

---

## 3. Building Production & Demo Deliverables (`CardioSimulator/Win`)

Run all build commands from `E:\VLN_Project\CardioSimulator\Win`.

### 3.1. Full Production Build (`tools\build-production.ps1`)
`tools\build-production.ps1` builds up to four deliverables under `$OutputRoot` (default `G:\My Drive\CardioSim\windowsVersion`) and copies the Russian licensing instruction document into each target folder:

| Folder | Configuration | Licensing Mode |
| :--- | :--- | :--- |
| **`Full`** | `Release` | Perpetual Full edition (unlocked out of the box) |
| **`Light`** | `Limited` | Perpetual Student Limited edition (unlocked out of the box) |
| **`Demo`** | `Limited` | **VLN-Guard Licensed Limited Demo** (`RequireLicense=true`, prompts for key on first run; fallback `$DemoDays` = 10) |
| **`FullDemo`** | `Release` | **VLN-Guard Licensed Full Demo** (`RequireLicense=true`, prompts for key on first run; fallback `$FullDemoDays` = 30) |

```powershell
cd E:\VLN_Project\CardioSimulator\Win

# Build all 4 deliverables (Full, Light, Demo, FullDemo) and copy instructions to target folders:
.\tools\build-production.ps1

# Build only the Full VLN-Guard licensed demo:
.\tools\build-production.ps1 -Edition FullDemo -FullDemoDays 30

# Build only the Student Limited VLN-Guard licensed demo:
.\tools\build-production.ps1 -Edition Demo -DemoDays 14

# (Optional) Build legacy unkeyed compile-time build-date demo:
.\tools\build-production.ps1 -Edition FullDemo -UnlicensedCompileTimeDemo
```

### 3.2. Single Demo Build to `artifacts\publish` (`tools\build-demo.ps1`)
```powershell
# Build a 30-day VLN-Guard licensed Limited demo into artifacts\publish:
.\tools\build-demo.ps1 -Days 30

# Build a 14-day VLN-Guard licensed Full demo and launch it:
.\tools\build-demo.ps1 -Days 14 -Full -Run
```

---

## 4. Activating a Customer Workstation (Online & Air-Gapped Offline)

The `VLN-Guard` Activation screen appears automatically on first launch of `Demo` / `FullDemo` builds (or when expired), and can also be opened anytime via **Settings $\rightarrow$ About $\rightarrow$ Activate / Upgrade License Key…**.

> **Zero-Reinstall Upgrade**: Entering a perpetual commercial key (`VLN-CSIM-FULL-...`) or loading a commercial `.vlnlic` file into a `Demo` or `FullDemo` installation permanently unlocks the app without reinstalling.

1. **Online Activation (1-Click)**:
   - Enter the key (`VLN-CSIM-TRIAL-...` or `VLN-CSIM-FULL-...`) and Server URL (`http://localhost:5100`), then click **Activate Key Online**.
2. **Offline / Air-Gapped Activation**:
   - Click **Offline / Air-Gapped QR Activation (`.vlnreq`)** on the target PC.
   - Scan the QR code with a phone or copy the `VLN-REQ-...` request code to `http://localhost:5100/activate` (or run `.\vln-lic.exe sign-offline --key <KEY> --req <VLN-REQ-...> --out license.vlnlic`).
   - Load the downloaded `license.vlnlic` file via **Load `.vlnlic` File…** or paste the `VLN1...` token into the response box.
