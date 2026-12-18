# Plan: Mac app and the ECG device's new board

**Created:** 2026-12-18
**Status:** NOT STARTED
**Part:** `Mac\` (a Swift package, branch `main`; last commit 2026-10-29)
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the app meets the device, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder; `Src/` stands for `Mac/Sources/CardioSimulatorMac/`. Line numbers
are those of 2026-12-18. Sizes compare the steps with each other: S small, M medium, L large.

> **Needs a Mac.** Nothing of this plan can be built or run on the Windows PC where it was written. The code was read,
> not run.

---

## 1. Why

The ECG device has a new board: Wi-Fi only, a battery, a button, and the ECG microcontroller on the same board as the
Linux computer. Its server is the Robot Server of December 2026, which follows the protocol of the Windows app.

The Mac app, like the Android app it was ported from, still talks the earlier way. It connects to the server, but the
device plays only rhythms that are already stored on its board. So this plan has two kinds of steps: M1 and M2 are
small and make the app safe and honest; M3 makes the device play what the user selects.

## 2. Where things stand

| Topic | Today | Step |
|---|---|---|
| Address field | Free text (`Src/UI/Screens/SettingsView.swift:37`). `NWEndpoint.Host(ip)` (`Src/ViewModels/AppViewModel.swift:250`) takes a name, and macOS resolves `.local` names itself. Only the label says "IP Address" | M1 |
| Port | Default 8080 (`AppViewModel.swift:19`-20, placeholder `SettingsView.swift:44`); the device listens on 5001. A port above 65535 typed into Settings stops the app at the next connect: `applyTcpSettings` (`SettingsView.swift:106`) checks no range, and `UInt16(port)` with a forced unwrap follows (`AppViewModel.swift:251`) | M1 |
| Replies of the server | Thrown away (`drainIncoming`, `AppViewModel.swift:290`) | M2 |
| What the app sends | On connect the whole pathology folder as `Pathologies.zip` (`sendUploadArchive`, :305). `start` with the rhythm's id and name (:129), `stop` (:137), `Courses.zip` on a button (:142). Never the rhythm's samples, never `time` or `query` | M3 |
| What the server does with it | Reads the zips and drops them. On `start` it plays the rhythm only if its `.dat` file lies on the board; otherwise it answers `no_data` and holds the zero line | M2, M3 |
| Failed sends | Every send is `try?`: nobody sees a failure | M3 |
| Tests | None for the network: `Mac/Tests/CardioSimulatorMacTests.swift` has three lines | every step |
| Documents | `Mac/docs/tcp-protocol.md` describes `start`, `stop`, `points`, `upload`, `ack` | M5 |
| Languages | English, Spanish, Russian, Chinese (`Src/Resources/*.lproj/Localizable.strings`) | |

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4.

**C1. `ecg` in replies (server to app).** A JSON reply of the server to `query`, `rhythm`, `start` or `probe` may carry
`"ecg"`:

| Value | Meaning |
|---|---|
| `ok` | the microcontroller asks for data and gets it |
| `silent` | SPI and the request line are open, and no request came for 2 s or more |
| `missing` | the server cannot open the SPI device or the request line |
| `simulated` | the server runs without a board (`--sim`), or it is the Emulator |

No field: an older server, or the first 2 s after its start. The app shows nothing then, and nothing for a value it
does not know. It keeps the last value and forgets it when the connection closes.

**C2. `probe` (app to server).** Request: `{"type":"probe","id":"<uuid>"}`. The reply repeats the `id`:
`{"type":"ack","id":…,"status":"ready","server_version":"1.0.0.11"}`. Optional fields to come: `ecg` (C1), `board`
(text), `requests_per_s` (number), `send_errors` (whole number), `playing` (rhythm id or `null`), `firmware` (text),
`battery_mv` (whole number). The app may repeat `probe` while it is connected, at most once a second. A server that
does not know `probe` sends nothing, so the app must not wait for the reply.

**C3. Address of the device.** The server listens on TCP port 5001. On a shared network the device announces the name
`cardio-ecg-XXXX.local`, XXXX being the last four hex digits of its Wi-Fi address.

**The protocol itself** is `Win/docs/tcp-protocol.md`. The server answers every `query`, `rhythm` and `start` with one
line, `{"type":"ack","id":…,"status":"ok"|"no_data"|"bad_data"}`, and sends nothing for `time` and `stop`.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| M1 | Port check, default port, label of the address | S | decision D1 for the default | no typed port can stop the app; a fresh install shows 5001 |
| M2 | Read the replies: state of the ECG output, and "the device does not have this rhythm" | M | — | both are shown in Settings and at the start of a rhythm |
| M3 | Send rhythms the way the server takes them | L | decision D5 | a rhythm selected on the Mac plays on the device |
| M4 | Ask the device who it is: `probe` | S | M2 | Settings names the server's version |
| M5 | Documents | S | M3 | the protocol document describes what the app does |

## 5. Steps in detail

### M1. Port check, default port, label of the address

- `applyTcpSettings` (`SettingsView.swift:106`) keeps a port only from 1 to 65535 and shows the field as wrong
  otherwise. `connectTcp` (`AppViewModel.swift:249`) builds the port without a forced unwrap and reports an error
  state when it cannot.
- Default 5001 after decision D1: `AppViewModel.swift:19`-20 and the placeholder in `SettingsView.swift:44`. A saved
  port is kept (`Src/Data/Preferences.swift:27`).
- The key `ip_address` gets the text "Address" in the four languages; the placeholder may show a name.
- macOS 15 and later ask the user once whether the app may reach devices on the local network. See that the question
  appears with a sensible text, and that the app says so when the user has refused.
- Tests: the port check.

### M2. Read the replies

- `drainIncoming` (`AppViewModel.swift:290`) collects the received bytes into lines and hands each to a small reader
  built on `JSONSerialization`. `TcpProtocol.decode` is not the tool: for an `ack` it demands a `filename`.
- From any reply: `ecg` (C1), kept in the view model and cleared when the connection closes.
- From the reply to the app's `start`, found by its `id`: `no_data` means that the device does not hold this rhythm.
  Until M3 is done this happens for every rhythm that is not stored on the board.
- Where the user sees it: beside the coloured circle in Settings (`SettingsView.swift:54`), and as a notice at the
  start of a rhythm.
- Texts, English and Russian; Spanish and Chinese as the project translates its strings:

| Case | English | Russian |
|---|---|---|
| `silent` | Connected. The device's ECG board is not asking for data. | Подключено. Плата ЭКГ прибора не запрашивает данные. |
| `missing` | Connected. The device cannot reach its ECG board. | Подключено. Прибор не видит свою плату ЭКГ. |
| `simulated` | Connected to a server without an ECG board. | Подключено к серверу без платы ЭКГ. |
| `no_data` | The device does not have this rhythm. | В приборе нет этого ритма. |

- Tests: the reader, with the server's replies as text. These are the first network tests of the app.

### M3. Send rhythms the way the server takes them (after decision D5)

- The description is `Win/docs/tcp-protocol.md` §2 to §7. `Mac/CLAUDE.md` names the Android app as the reference for
  protocol behaviour, and the Android app has the same step
  ([Android plan](2026-12-ecg-h618-android-app.md), A4). If that is done first, port from it; if not, port from the
  Windows code (`Win/src/CardioSimulator.App/ViewModels/AppViewModel.cs` from line 1740).
- On every connection, first `time`. On connect and on every selection `query`; on `no_data` one `rhythm` message
  with every lead as the integers of the `.dat` file. `start` on the start button, `stop` as today.
- Gone: `Pathologies.zip` on connect. The `Courses.zip` button: the server drops that file too; ask the customer
  whether another server ever used it, and remove the button if not.
- The hash has to be the very one Windows computes (§6 of the protocol). Test it with one rhythm on both apps.
- A failed send is no longer swallowed: it ends the connection, and the loop connects again.
- Tests: the messages' encoding; the conversation against a stand-in connection.

### M4. Ask the device who it is: `probe`

- `{"type":"probe","id":…}` after connecting, and every 5 s while connected. The reply is found by its `id` and read
  by the reader of M2. No waiting: a server that does not know `probe` stays silent.
- Settings: server version, board, firmware version and battery voltage, as far as the reply has them.

### M5. Documents

- `Mac/docs/tcp-protocol.md` describes the earlier form. After M3 it describes the new one, or points to the Windows
  document. `Mac/CLAUDE.md` lists it as "unchanged": correct the line.

## 6. Checking

- `swift build` and `swift test` on a Mac.
- The Robot Server runs on a PC without hardware: in `RobotServer\`, `dotnet run -- --sim`. The Mac connects to the
  PC's address, port 5001; the server's log shows every message it gets. A build there raises `build` in
  `version.json`; do not commit that change.
- By name: the device's `.local` name, or the PC's own, typed into the address field.

## 7. Not in this plan

- Searching the network for devices.
- The server and the board: their own plans.

## 8. Rules while working

- No branches: commit on `main` in `Mac`.
- `Mac/CLAUDE.md` holds the project's Swift rules: `@Observable` view models, Swift Concurrency, every visible text as
  a `LocalizedStringKey`.
