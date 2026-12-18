# Plan: Android app and the ECG device's new board

**Created:** 2026-12-18
**Status:** NOT STARTED
**Part:** `Android\` (repository CardioSimulatorAndroid, branch `master`)
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the app meets the device, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder; `app/…/` stands for
`Android/app/src/main/java/com/example/cardiosimulator/`. Line numbers are those of 2026-12-18. Sizes compare the steps
with each other: S small, M medium, L large.

---

## 1. Why

The ECG device has a new board: Wi-Fi only, a battery, a button, and the ECG microcontroller on the same board as the
Linux computer. Its server is the Robot Server of December 2026, which follows the protocol of the Windows app.

Reading the Android code against that server shows a larger gap than the new board alone: the Android app still sends
rhythms the old way, and the server does not take them. So this plan has two kinds of steps. A1 to A3 are small and
make the app honest about what the device does. A4 makes the device play what the user selects.

## 2. Where things stand

| Topic | Today | Step |
|---|---|---|
| Address field | Digits and dots only: the filter (`app/…/ui/dialogs/SettingsDialog.kt:267`), the number keyboard (:274), the check (:97) | A1 |
| Connecting | `InetSocketAddress(ip, port)` (`app/…/ui/viewmodels/AppViewModel.kt:555`) would take a name | A1 |
| Default port | 8080 (`app/…/domain/AppStateModel.kt:24`). The device listens on 5001 | A2 |
| Replies of the server | Read and thrown away (`AppViewModel.kt:561`-565) | A3 |
| What the app sends | On connect the whole pathology folder as `Pathologies.zip` (`sendUploadArchive`, :712; not in the limited edition). On start, `start` with the rhythm's id (:591) and then `points` without end (:634, :659). `stop` | A4 |
| What the server does with it | Reads the zip and drops it. Ignores `points`. On `start` it plays the rhythm only if its `.dat` file lies on the board; otherwise it answers `no_data` and holds the zero line | A3, A4 |
| The app's clock | Not sent | A4 |
| Version, board, battery of the device | Not asked for | A5 |
| The typed decoder | `TcpProtocol.decode` refuses the server's replies: for an `ack` it demands `filename` and `bytes` (`app/…/network/TcpProtocol.kt`) | A3 |
| Documents | `Android/docs/tcp-protocol.md` and `tcp-protocol-ru.md` describe `start`, `stop`, `points`, `upload`, `ack` | A6 |
| Earlier plans | `Android/docs/plans/sync/2026-09-09-android-tcp-per-selection-cache-handshake-parity.md` and seven files `Docs/plans/sync/2026-09-android-tcp-*.md`, all NOT STARTED | A4 |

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
`cardio-ecg-XXXX.local` and the service `_cardiosim._tcp`, XXXX being the last four hex digits of its Wi-Fi address.
The app accepts a name wherever it accepts an address.

**The protocol itself** is `Win/docs/tcp-protocol.md`. The server answers every `query`, `rhythm` and `start` with one
line, `{"type":"ack","id":…,"status":"ok"|"no_data"|"bad_data"}`, and sends nothing for `time` and `stop`.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| A1 | A name in the address field | S | — | the app connects to a host name |
| A2 | Default port 5001 | S | decision D1 | a fresh install shows 5001; saved settings are untouched |
| A3 | Read the replies: state of the ECG output, and "the device does not have this rhythm" | M | — | both are shown in Settings and at the start of a rhythm |
| A4 | Send rhythms the way the server takes them | L | decision D5 | a rhythm selected on the phone plays on the device |
| A5 | Ask the device who it is: `probe` | S | A3 | Settings names the server's version |
| A6 | Documents | S | A4 | the protocol documents describe what the app does |

A1, A3 and A5 need no decision and no new server. A3 is worth doing before A4: it tells the user today why the device
shows a flat line.

## 5. Steps in detail

### A1. A name in the address field

- `SettingsDialog.kt`: the filter (:267) lets letters, digits, hyphens and dots through; the keyboard (:274) becomes
  `KeyboardType.Uri`; the check (:97) accepts a numeric address or a host name.
- Strings `settings_tcp_ip` and `settings_tcp_ip_error` in `values`, `values-ru`, `values-zh`, `values-es`,
  `values-hi`: "Address", and an error text that names both forms.
- The stored setting stays `tcp_ip` (`app/…/data/DataSourcePrefs.kt:273`).
- `connectTcp` (`AppViewModel.kt:546`) already runs off the main thread, where a name may be resolved. A name that
  cannot be found gets its own text in the connection status.
- `.local` names: newer Android versions resolve them in the system, older ones do not, and the app supports Android 7
  (`minSdk = 24`). Find the version where it begins. Below it, resolve the device through `NsdManager` and its service
  `_cardiosim._tcp` (C3), or keep the numeric address there.
- Tests: the check, with addresses, names and nonsense.

### A2. Default port 5001 (after decision D1)

- `AppStateModel.kt:23`-24 and `AppViewModel.kt:202`-206. A saved port is kept.
- The Windows app has the same default in the same place; its plan has the same step.

### A3. Read the replies

- The loop that drains the socket (`AppViewModel.kt:561`) hands each line to a small reader. It uses `org.json`
  directly (`optString`) and not `TcpProtocol.decode`, which refuses these lines.
- From any reply: `ecg` (C1), kept in a state flow and cleared when the connection closes.
- From the reply to the app's `start`, found by its `id`: `no_data` means that the device does not hold this rhythm and
  shows a flat line. Until A4 is done this happens for every rhythm that is not stored on the board.
- Where the user sees it: the status row in Settings (`SettingsDialog.kt:334`-346) gets a third colour and text; at
  the start of a rhythm a snackbar, once per connection for `ecg`, each time for `no_data`.
- Texts, English and Russian; the other three languages as the project translates its strings:

| Case | English | Russian |
|---|---|---|
| `silent` | Connected. The device's ECG board is not asking for data. | Подключено. Плата ЭКГ прибора не запрашивает данные. |
| `missing` | Connected. The device cannot reach its ECG board. | Подключено. Прибор не видит свою плату ЭКГ. |
| `simulated` | Connected to a server without an ECG board. | Подключено к серверу без платы ЭКГ. |
| `no_data` | The device does not have this rhythm. | В приборе нет этого ритма. |

- Tests: the reader, with the server's replies as text; a test with a fake socket beside
  `app/src/test/…/ui/viewmodels/AppViewModelTcpStreamingTest.kt`.

### A4. Send rhythms the way the server takes them (after decision D5)

The reference is the Windows app: `Win/docs/tcp-protocol.md` §2 to §7, the messages in
`Win/src/CardioSimulator.Core/Network/TcpMessage.cs` (`QueryCommand` :45, `RhythmMessage` :67, `TimeMessage` :90), and
the conversation in `Win/src/CardioSimulator.App/ViewModels/AppViewModel.cs` from line 1740.

- On every connection, first `time`: the phone's local time with its offset.
- On connect and on every selection: `query` with `pathology`, `revision` and `hash`. The reply is awaited for 1.5 s;
  without one the app carries on as if it were `no_data`.
- On `no_data`: one `rhythm` message with every lead, the whole record, as the integers of the `.dat` file. Today's
  stream takes floats from `repository.leadWaveform`; the raw values have to be reachable.
- `start` on the start button, after the rhythm has reached the server; `stop` as today.
- Gone: the zip on connect (`sendUploadArchive`) and the `points` stream (`startPointsStream`, `pointsLoopAsync`),
  with `AppViewModelTcpStreamingTest.kt`, which tests the stream.
- The hash has to be the very one Windows computes (§6 of the protocol): the server finds a rhythm by id and hash,
  and compares with its own computation (`RobotServer/Src/Ecg/LeadSet.cs`). Test it with one rhythm on both apps.
- The earlier plans named in section 2 describe parts of this. Read them first, and note that the oldest of them
  describes the September form, with `start` as the question and `points` as the data; the present form is the
  Windows document. When A4 is done, set their status.
- Tests: the new messages in `app/src/test/…/network/TcpProtocolTest.kt`; the conversation with a fake socket.

### A5. Ask the device who it is: `probe`

- `{"type":"probe","id":…}` after connecting, and every 5 s while connected. The repeats keep the value of A3 fresh
  and bring the battery level.
- The reply is found by its `id`, read by the reader of A3: `server_version`, `board`, `firmware`, `battery_mv`,
  `ecg`. No waiting: a server that does not know `probe` stays silent.
- Settings, under the status row: what the reply had.

### A6. Documents

- `Android/docs/tcp-protocol.md` and `tcp-protocol-ru.md` describe the old form. After A4 they describe the new one,
  or point to `Win/docs/tcp-protocol.md`.
- This plan's file, or a copy, into `Android/docs/plans` in the form that folder's `README.md` asks for, if the work
  is tracked there.

## 6. Checking without the device

- The Robot Server runs on a PC without hardware: in `RobotServer\`, `dotnet run -- --sim`. The phone connects to the
  PC's address in the same Wi-Fi network, port 5001. The server's log shows every message it gets and what it made of
  it. A build there raises `build` in `version.json`; do not commit that change.
- To see a rhythm accepted before A4, give the server a device file as well: `--sim --config <a copy of
  boards\bpi-m4-zero.json>`, and put the rhythm's `.dat` file into a folder `pathologies` beside that copy. Any other
  rhythm gives `no_data`.
- This PC has no Android emulator. Unit tests run here; the screens are checked on a phone.

## 7. Not in this plan

- Searching the network for devices.
- The server and the board: their own plans.
- The Mac app, which follows this one: its own plan.

## 8. Rules while working

- No branches: commit on `master` in `Android`.
- Every new text exists in all five languages.
