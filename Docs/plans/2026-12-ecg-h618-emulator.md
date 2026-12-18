# Plan: Emulator and the ECG device's new board

**Created:** 2026-12-18
**Status:** NOT STARTED; optional
**Part:** `Emulator\` (WPF, `EcgEmulator.csproj`, `net8.0-windows`; last changed 2026-09-19)
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the emulator meets an app, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder. Line numbers are those of 2026-12-18. Sizes compare the steps with
each other: S small, M medium, L large.

---

## 1. Why

The emulator stands in for the ECG device on a PC: it listens where the device listens and draws what the app sends.
The plans of this set give the real server two things the apps will show: the state of the ECG output, and the
device's own data. An app developer needs a stand-in that can report them, above all the bad cases, which a healthy
device never shows.

The Robot Server can do that as well (`--sim`, and `--sim-state` after its step R4). The emulator has one advantage:
a switch in a window can be turned while the app is connected. That is all this plan is for, and why it is optional.

## 2. Where things stand

| Topic | Today | Step |
|---|---|---|
| Role | Listens on port 5001 (`Emulator/Network/EmbeddedTcpServer.cs:18`, :60) and draws the rhythm it gets | |
| Messages it knows | `time`, `upload`, `query`, `rhythm`, `start`, `stop` (:136-253) | |
| Its replies | `{"status":"ok"\|"no_data","id":…}` without a `type`; for an upload `{"type":"ack","id":…}` | |
| `probe` | Skipped without a reply, like every type it does not know | E1 |
| `ecg` in replies | None | E2 |
| `start` of a rhythm it does not hold | Answers `ok` (:237-239) and draws nothing. The Robot Server answers `no_data` | E3 |
| Version control | None. The folder lies inside the shared repository, whose `.gitignore` leaves it out | E4 |

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4.

**C1. `ecg` in replies (server to app).** A JSON reply to `query`, `rhythm`, `start` or `probe` may carry `"ecg"`:
`ok`, `silent`, `missing` or `simulated`. The emulator's own value is `simulated`. No field: an older server.

**C2. `probe` (app to server).** Request: `{"type":"probe","id":"<uuid>"}`. Reply:
`{"type":"ack","id":…,"status":"ready","server_version":"…"}`, with optional `ecg`, `board`, `requests_per_s`,
`send_errors`, `playing`, `firmware`, `battery_mv`.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| E4 | A home for the code | S | a decision | the folder has a history |
| E1 | Answer `probe` | S | — | an app that asks gets the reply of C2 |
| E2 | `ecg` in replies, with a switch | S | — | turning the switch changes the app's text while it is connected |
| E3 | The server's verdict for a rhythm it does not hold | S | — | `start` of an unknown rhythm is answered `no_data` |

E4 comes first: without a history a change cannot be reviewed or taken back.

## 5. Steps in detail

### E4. A home for the code

- Two ways: a repository of its own, as the other parts have; or the shared repository tracks the folder, with one
  line in its `.gitignore` beside `Docs`, `Tools` and `shared`. `bin\` and `obj\` stay out either way.
- The first commit is the folder as it is today.

### E1. Answer `probe`

- A case in the `switch` of `EmbeddedTcpServer.cs` (:136):
  `{"type":"ack","id":…,"status":"ready","server_version":"emulator <version>","board":"EcgEmulator","ecg":…}`.

### E2. `ecg` in replies, with a switch

- A drop-down in the main window: "ECG board: simulated, ok, silent, missing". Every reply to `query`, `rhythm`,
  `start` and `probe` carries the chosen value.
- A second field for the battery voltage that `probe` reports, so that the apps' low-battery warning can be seen.
- With "silent" or "missing" chosen the emulator still draws the rhythm; a line in its status bar says what it
  pretends.

### E3. The server's verdict for a rhythm it does not hold

- `start` (:226) answers `no_data` when the rhythm is not in its cache, as `RobotServer/Src/Protocol/Dispatcher.cs`
  does (`Start`), and clears the drawing: better a flat line than another patient's rhythm.
- The Windows app meets this verdict on real devices already, so it changes nothing there. It lets the Android and Mac
  plans test their text "The device does not have this rhythm" (steps A3 and M2).

## 6. Checking

- `Emulator\run_emulator.bat`, then the Windows app connected to `127.0.0.1`, port 5001.
- For `probe` before any app sends it: a few lines of PowerShell with `TcpClient` that write the request and print the
  reply.

## 7. Not in this plan

- Making the emulator a copy of the Robot Server. The server itself runs on a PC with `--sim`; the emulator stays the
  tool with a picture and switches.
- The 12 outputs of the new board, their numbers and levels. The emulator draws leads, not connector pins.

## 8. Rules while working

- No branches, in whichever repository the folder ends up.
- The emulator's messages in its window are Russian today; new ones follow that.
