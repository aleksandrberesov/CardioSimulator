# Plan: Windows app and the ECG device's new board

**Created:** 2026-12-18
**Status:** NOT STARTED
**Part:** `Win\` (repository CardioSimulatorWin, branch `main`)
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the app meets the device, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder; `App/` stands for `Win/src/CardioSimulator.App/` and `Core/` for
`Win/src/CardioSimulator.Core/`. Line numbers are those of 2026-12-18. Sizes compare the steps with each other: S small,
M medium, L large.

---

## 1. Why

The ECG device has a new board: Wi-Fi only, a battery, a button, and the ECG microcontroller on the same board as the
Linux computer. For the user of the app three things follow:

- The device's address comes from a Wi-Fi network and can change. Typing four numbers each time is a poor way to find
  it.
- The app shows "connected" as soon as the Linux computer answers. Whether the rhythm reaches the electrodes it cannot
  tell: the server says `ok` to `start` even when the ECG microcontroller is silent.
- A device on a battery should be able to say that the battery is low.

The Windows app is the one app that already speaks the server's protocol in full, so nothing has to be repaired first.

## 2. Where things stand

| Topic | Today | Step |
|---|---|---|
| Address field | Takes four numbers with dots only: `IpRegex` (`App/Screens/SettingsContent.cs:63`), checked in `OnTcpFieldChanged` (:713). The connect button only trims the text (:1107) | W1 |
| Connecting | `socket.ConnectAsync(ip, port, …)` (`App/ViewModels/AppViewModel.cs:1775`) is given the text as it is; the socket is IPv4 | W1 |
| Default port | 8080 (`Core/Domain/AppState.cs:69`, `AppViewModel.cs:334`). The device listens on 5001 | W2 |
| State of the ECG output | Not known to the app. `HandleReplyLine` (`AppViewModel.cs:1922`) reads `id`, `status` and `type` of a reply | W3 |
| Version, board, battery of the device | Not asked for: the app never sends `probe` | W4 |
| The app's clock | Sent first on every connection (`SendSystemTimeAsync`, `AppViewModel.cs:2050`) | nothing to do |
| Documents | `Win/docs/tcp-protocol.md` §1 names 8080. Neither user manual has a section on connecting the device | W5 |
| Tests | `TcpProtocolTests.cs` and `TcpTrafficLogTests.cs` in `Win/tests/CardioSimulator.Core.Tests`. Nothing tests `HandleReplyLine` or the connection | W1, W3 |

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4. Each is made so that the app can come
before the server or after it.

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
`cardio-ecg-XXXX.local`, XXXX being the last four hex digits of its Wi-Fi address. The app accepts a name wherever it
accepts an address.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| W1 | A name in the address field | S | — | the app connects to `localhost` and to a `.local` name |
| W2 | Default port 5001 | S | decision D1 | a fresh install shows 5001; saved settings are untouched |
| W3 | Show the state of the ECG output | M | — | with a silent ECG board the settings page and the monitor say so |
| W4 | Ask the device who it is: `probe` | M | — | the settings page names the server's version; old servers change nothing |
| W5 | Documents | S | W1 to W4, as far as done | protocol document and both manuals describe what the app does |

No step needs the new board or a new server. Section 6 says how each is checked on the PC.

## 5. Steps in detail

### W1. A name in the address field

- The rule moves into `Core` so that it can be tested: a new static check, "a numeric IPv4 address, or a host name of
  letters, digits, hyphens and dots, at most 253 characters". `SettingsContent.cs` uses it in place of `IpRegex`
  (:63, :718), and the connect button (:1107) uses it too.
- Strings in `App/Localization/AppStrings.cs`, five languages: `settings_tcp_ip` ("IP Address", English at :1795,
  Russian at :3259) becomes "Address"; the text of its error (English at :2859, Russian at :4322) names both forms.
- The stored setting stays `tcp_ip` (`App/Data/DataSourcePrefs.cs`): nothing to convert.
- `ConnectionLoopAsync` (`AppViewModel.cs:1740`): the connect call resolves a name by itself. Check that it does so
  with the IPv4 socket for `localhost` and for a `.local` name. A name that cannot be found gets its own reason in the
  status line and in the traffic view ("name not found"), not the text of a refused connection.
- Windows 10 and 11 resolve `.local` names themselves. This was not tried on the customer's PC: do so.
- Tests: the check, with addresses, names and nonsense.

### W2. Default port 5001 (after decision D1)

- `Core/Domain/AppState.cs:69` and `AppViewModel.cs:334`. A saved port is kept; only a fresh install changes.
- The Android app has the same default in the same place (`AppStateModel.kt:24`); its plan has the same step.
- `Win/docs/tcp-protocol.md` §1 names the default: change it in W5.

### W3. Show the state of the ECG output

- `Core/Network`: a small type for the four values of C1 and "unknown", with a reader from text; anything else is
  "unknown".
- The reading of a reply moves out of `HandleReplyLine` into a function in `Core` that takes the line and returns
  `id`, the verdict, and the `ecg` value. The function is tested; `HandleReplyLine` calls it and then does what it
  does today.
- `AppViewModel` keeps the last value, hands it to the UI thread the way the connection state goes, and clears it when
  the connection closes.
- Where the user sees it:
  - Settings, status line (`SettingsContent.UpdateTcpStatus`, :1136) and the traffic view
    (`App/Controls/ServerTrafficView.xaml.cs`, `UpdateStatus`, :594): an amber dot and a text in place of plain
    "connected".
  - Monitor: when the user starts a rhythm while the value is `silent` or `missing`, one notice, not a dialog; once
    per connection.
- Texts, English and Russian; the other three languages as the project translates its strings:

| Value | English | Russian |
|---|---|---|
| `silent` | Connected. The device's ECG board is not asking for data. | Подключено. Плата ЭКГ прибора не запрашивает данные. |
| `missing` | Connected. The device cannot reach its ECG board. | Подключено. Прибор не видит свою плату ЭКГ. |
| `simulated` | Connected to a server without an ECG board. | Подключено к серверу без платы ЭКГ. |

- Traffic view: `AckSummary` (`Core/Network/TcpTrafficLog.cs:595`) adds `ecg=…` to the line of a reply; a test in
  `TcpTrafficLogTests.cs`.
- A server without the field changes nothing on the screen.

### W4. Ask the device who it is: `probe`

- A new message `probe` in `Core/Network/TcpMessage.cs` and its encoding in `TcpProtocol.cs`, with a test.
- Sent in `ConnectionLoopAsync` right after `SendSystemTimeAsync` (:1803), then every 5 s while connected. The
  repeats keep the value of W3 fresh when the user does nothing, and bring the battery level.
- The reply is found by the `id` the app sent. Today's code already leaves such a line alone: its status is neither
  `ok` nor `no_data`, and `CompleteCacheWaiter` (:1979) does nothing for an `id` that no `query` waits for.
- No waiting and no time limit: a server that does not know `probe` stays silent, and the page then shows nothing.
- A risk to rule out before release: what the server of the first devices, older than the Robot Server of December
  2026, does with a message it does not know has not been checked. If it answered `probe` with a bare `OK`, the app
  would take that line for the verdict of its next `query`. Try the app once against such a device; if it does that,
  send `probe` only after a first reply has shown a server that names its `type`.
- Settings, under the status line: server version, board, firmware version, battery voltage, as far as the reply has
  them. A warning below a voltage that the electronics engineer names (overview, question Q6).
- Traffic view: the repeats are folded into one line, or left out, so that they do not push the rhythm messages off
  the screen.

### W5. Documents

- `Win/docs/tcp-protocol.md`: §1 the default port; §3.2 the `ecg` field; a new section for `probe` beside §3.8; the
  rows in §8; the Russian summary in §9. The server's code points at this file (`Dispatcher.cs`, first comment).
- `Win/docs/CardioSimulator_User_Manual_EN.md` (§10, line 456) and `_RU.md` (§10, line 686): a short section
  "Connecting the ECG device": address or name, port, what the three texts of W3 mean and what to do then.
- One sentence in another repository becomes wrong with W2: `RobotServer/docs/robot-server-setup.md`, step 6, "the
  app's own default is 8080", and its Russian twin.

## 6. Checking without the device

- The Robot Server runs on Windows without hardware: in `RobotServer\`, `dotnet run -- --sim`. Its log shows what the
  app sends. A build there raises `build` in `version.json`; do not commit that change.
- `--sim` reports `simulated` once the server has its step R4, and `--sim --sim-state silent` a silent board. Until
  then the tests of W3 are the check, or a few lines of PowerShell with `TcpListener` that answer every line with a
  fixed reply.
- The Emulator (`Emulator\`) is the other stand-in: it listens on 5001 and does not answer `probe`, which is the case
  "older server" of W4.
- UI changes are checked with App Clicker, as `Win/CLAUDE.md` asks: `.\tools\build.ps1 -Publish`, then a task per
  screen, for example "open Settings, type `cardio-ecg-1a2b.local` as the address, and assert that no error text is
  shown".

## 7. Not in this plan

- Searching the network for devices. Step W4 and the service name of C3 make it possible later.
- The server and the board: their own plans.
- Android, Mac and Web: their own plans. W2 is the one step that the Android app mirrors.

## 8. Rules while working

- No branches: commit on `main` in `Win`.
- Every new text exists in all five languages.
- A UI change is done when App Clicker has seen it.
