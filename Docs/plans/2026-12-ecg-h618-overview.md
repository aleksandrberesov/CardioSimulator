# Plan set: the ECG device's new board (H618)

**Created:** 2026-12-18
**Changed:** 2026-12-21: protection against copying added: steps B12, R12 and F9, question Q10, decision D6.
**Status:** NOT STARTED (eight plans, none begun)
**Sources:** the customer's photo of the board and voice note of 2026-12-18; the electronics engineer's test program
`spi_ecg_h618.c` of 2026-12-17 (not in the repository); the code of every part as it was on 2026-12-18.

Paths are relative to the `CardioSimulator\` folder.

---

## 1. What changed

The customer's voice note, in short: the ECG device now runs on a different processor board from the mother and newborn
manikins, with a different Linux, and the commands and the "ID" in the engineer's file differ as well.

The photo (`Docs/WhatsApp Image 2026-12-18 at 1.28.10 PM.jpeg`) shows the board:

| On the photo | What it means for the software |
|---|---|
| A custom board marked "rev 0 (26/11/30)" with a soldered core module `DS_Hx1x_Core`: Allwinner H618, memory, eMMC | 64-bit Linux that starts from eMMC. It is not a retail Banana Pi, although the test program names the BPI-M4-Zero image |
| The ECG microcontroller on the same board (48-pin package, programming pads J5) | SPI and the request line are traces, not wires |
| Outputs numbered 1-12: J9 has 1-4, J10 has 5-8, J8 has 9-12 | All 12 timer channels reach a connector; the server's map uses 10 of them |
| A Wi-Fi module with a socket for an external antenna; no Ethernet socket | The network is Wi-Fi |
| A USB-C socket, two-pin connectors `USB_V` and `ACC` with fuses, a step-down converter | The device can run from a battery, if `ACC` is one |
| J4 `BUT` with a cable: SW1, SW2, A, C | A button with a light |
| J3: D−, D+, CC2, CC1 | The USB data lines are brought out; where they go cannot be seen |

All of this is read from one photo. Section 5 asks the engineer to confirm it.

## 2. The parts and their plans

Each plan can be carried out and released alone. Where two parts meet, section 4 says what the two agree on and what an
older or absent partner looks like; both sides have to accept that. Each plan repeats the agreements it needs.

| Part | Plan | Where the work is | Steps | Can start today |
|---|---|---|---|---|
| Robot server | [robot-server](2026-12-ecg-h618-robot-server.md) | `RobotServer`, branch `main` | R1-R12 | R1-R6, and the first part of R12 |
| Linux on the board | [board-linux](2026-12-ecg-h618-board-linux.md) | the board; install files in `RobotServer/deploy` | B1-B12 | B3 and B4 on the PC; the rest needs the board |
| Board electronics and firmware | [firmware](2026-12-ecg-h618-firmware.md) | the electronics engineer | F1-F9 | F1-F3 |
| Windows app | [windows-app](2026-12-ecg-h618-windows-app.md) | `Win`, branch `main` | W1-W5 | W1, W3, W4, W5 |
| Android app | [android-app](2026-12-ecg-h618-android-app.md) | `Android`, branch `master` | A1-A6 | A1, A3 |
| Mac app | [mac-app](2026-12-ecg-h618-mac-app.md) | `Mac`, branch `main`; needs a Mac | M1-M5 | M1, M2 |
| Web app | [web-app](2026-12-ecg-h618-web-app.md) | `Web`, branch `main` | Web1-Web5 | after decision D5 |
| Emulator | [emulator](2026-12-ecg-h618-emulator.md) | `Emulator`, not under version control | E1-E4 | E1, E2 |

## 3. How the parts work together today

Read from the code on 2026-12-18. Nothing here was run on the new board.

| Pair | Today |
|---|---|
| Windows app and server | Works as `Win/docs/tcp-protocol.md` describes: `time`, `query`, `rhythm`, `start`, `stop`. The server's tests read its replies with the app's own decoder (`RobotServer/tests/RobotServer.Tests/PcLinkTests.cs`). The user has to type a numeric address and the port: the app's default is 8080, the server listens on 5001 |
| Android app and server | The app connects and sends the whole pathology folder as a zip, which the server reads and drops. Then it sends `start` and a stream of `points`, which the server ignores (`RobotServer/Src/Protocol/Dispatcher.cs`, the default case). The device plays the rhythm only if its `.dat` file lies on the board; otherwise it answers `no_data` and holds the zero line. The app does not read replies |
| Mac app and server | As Android, without the `points`: the zip on connect, then `start` and `stop` |
| Web app and server | The page never opens the connection, its `start` names no rhythm, and its bridge is fixed to `localhost:9000` |
| Server and microcontroller | The blocks are byte for byte those of the previous server (test `Blocks_AreByteForByteThoseOfThePreviousServer`). The SPI and GPIO code has not run on the new board |
| Emulator | Stands in for the device on port 5001 and understands the Windows app. It does not answer `probe` and says `ok` to every `start` |

## 4. Agreements between the parts

**C1. `ecg` in replies (server to app).** A JSON reply of the server to `query`, `rhythm`, `start` or `probe` may carry
`"ecg"`:

| Value | Meaning |
|---|---|
| `ok` | the microcontroller asks for data and gets it |
| `silent` | SPI and the request line are open, and no request came for 2 s or more |
| `missing` | the server cannot open the SPI device or the request line |
| `simulated` | the server runs without a board (`--sim`), or it is the Emulator |

No field: an older server, or the first 2 s after its start. An app shows nothing then, and nothing for a value it does
not know. The app keeps the last value and forgets it when the connection closes.

**C2. `probe` (app to server).** Request: `{"type":"probe","id":"<uuid>"}`. The reply repeats the `id`, and the app finds
it by that. Reply of server 1.0.0.11: `{"type":"ack","id":…,"status":"ready","server_version":"1.0.0.11"}`. Optional
fields to come:

| Field | Content |
|---|---|
| `ecg` | as C1 |
| `board` | the board's name as Linux gives it |
| `requests_per_s` | requests of the microcontroller in the last second; 20 is right |
| `send_errors` | failed SPI transfers since the server started |
| `playing` | id of the rhythm on the electrodes, or `null` |
| `firmware` | version of the microcontroller's firmware, when it reports one (C4) |
| `battery_mv` | battery voltage in mV, when the microcontroller reports it (C4) |

An app may repeat `probe` while it is connected, at most once a second. A server that does not know `probe` sends
nothing, so an app must not wait for the reply. That holds for the Robot Server and the Emulator; what the server of
the first devices does with a message it does not know has not been checked.

**C3. Address of the device.** The server listens on TCP port 5001 (decision D1). On a shared network the device
announces the name `cardio-ecg-XXXX.local` through mDNS, XXXX being the last four hex digits of its Wi-Fi address, and
the service `_cardiosim._tcp` on its port. Apps accept a name wherever they accept an address; a numeric address
always works too.

**C4. Status frame (firmware to server).** During each 1200-byte transfer the microcontroller may send 16 bytes on
MISO, then zeros. Little-endian:

| Bytes | Content |
|---|---|
| 0-3 | `45 43 47 31` ("ECG1") |
| 4 | format of this frame: 1 |
| 5, 6, 7 | firmware version: major, minor, patch |
| 8-9 | blocks that came too late since power-on (wraps at 65535) |
| 10-11 | battery voltage in mV; 0 if not measured |
| 12 | flags: bit 0 on battery, bit 1 the user asked to switch off |
| 13 | 0 |
| 14-15 | CRC-16/CCITT-FALSE of bytes 0-13 |

The server uses the frame only when the first four bytes and the CRC are right, so a firmware without it works as
today. This layout is a proposal: the engineer may change it, and byte 4 tells the layouts apart.

**C5. Block and wiring (server to firmware).** Unchanged from the first devices, except for the pins. On every rising
edge of the request line the server sends one block of 1200 bytes over SPI: TIM2 at byte 0, TIM3 at 400, TIM4 at 800;
in each, 50 samples of channels 1-4, 16 bits, low byte first, 0 to 2047, with 1024 as the zero line. On this board,
after the engineer's program: SPI1 with chip-select 0 (PH5), clock PH6, MOSI PH7, MISO PH8, mode 0, 4 MHz; request on
PH9 with a pull-down; 20 requests a second. The values live in `RobotServer/boards/`, and a change on the board is a
change of that file, not of the program.

**C6. Service unit (server to Linux).** The unit starts the server with `--no-log-file`; SIGTERM means an orderly stop
with a flat output. The server writes to systemd's notify socket only when `NOTIFY_SOCKET` is set. `Type=notify` and
`WatchdogSec` may be in a unit only together with a server that has step R6.

## 5. Questions

Q1-Q7, Q9 and Q10 are for the electronics engineer, the last part of Q10 through him for the maker of the H618
module. Q8 is for the customer.

| # | Question | Steps that wait for it |
|---|---|---|
| Q1 | Which Linux image is on the board (name, version, kernel), which device tree does it load, and how is it written to the module's eMMC? Is rev 0 wired as the test program says (C5)? | B1, B2, B11; R1 records the answer |
| Q2 | Which timer channel and which electrode is behind each of the outputs 1-12? Are outputs 11 and 12 used? | R7, F1 |
| Q3 | Which level should an output without an electrode have: 0 or the zero line (1024)? What do the outputs show before the first block and after the last? | R8, F2 |
| Q4 | Is MISO (PH8) connected to the microcontroller on rev 0, and can the firmware send the status frame (C4)? | R9, F4 |
| Q5 | How long after a request may the block arrive? What does the firmware do with a late block, and with several blocks in a row after a stall? | R11, F3 |
| Q6 | Who handles the button, its light and the battery: the microcontroller or Linux? How does Linux learn that the user wants to switch off, and how long has it got? Is the battery voltage measured? | B9, F5 |
| Q7 | Do the data lines of the USB-C socket reach the H618 module's USB port? | B10 |
| Q8 | How does a device join the network where it is used: as its own Wi-Fi access point, or as a client of the classroom's network? How was the address of the first devices set? The apps' default is 192.168.1.100 | B8, D2 |
| Q9 | Which microcontroller is it, and how will its firmware be updated in devices already delivered? Is its read protection set? | F6, F9 |
| Q10 | The ways into the H618 module: is there a card slot or pads for one; which pin or button brings the processor into its USB boot mode (FEL), and can it be reached in a closed case; where is the debug serial port? Does the module's maker support secure boot: documents, tools, a module that has been through it? | B12; F1 records the answer |

## 6. Decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | The port. The server listens on 5001, every app's default is 8080 | (a) the apps' default becomes 5001; (b) the board starts the server with `--port 8080`; (c) leave it, the user types the port | (a). 5001 has been the ECG device's port (`AppOptions.DefaultPort`), the Emulator uses it, and the Windows manual names 8080 for the app's own HTTP broadcast. Saved settings stay as they are |
| D2 | How the app finds the device | (a) the user types the address, as today; (b) a name through mDNS; (c) a fixed address on the device's own Wi-Fi network | Depends on Q8. Own network: (c) with 192.168.1.100, which the apps already have. Shared network: (b) |
| D3 | Move the server's 64-bit build from .NET 6 to .NET 10 | now; before series production; never | Before series production. .NET 6 has had no security fixes since November 2024 |
| D4 | The board's clock | (a) only log the difference to the app's clock; (b) set the clock from the app | (a) first; (b) if step B7 shows that the board loses its time |
| D5 | Which apps have to drive the ECG device | Windows only; also Android; also Mac; also Web | Windows now. Android next: its first three steps are small. Mac after Android, which it follows. Web only if the customer asks |
| D6 | How far the device is protected against copying and against other software | (a) as today: nothing; (b) the ways in that stand open are shut: level 1 of B12; (c) also nothing readable on the board: the server as native code (R12), the microcontroller's read protection (F9), no rhythm files (level 2 of B12); (d) also secure boot and encrypted storage: level 3 of B12 | (b) for every device that leaves the house. (c) before series production: it takes days, cannot spoil a board, and fits the apps, which keep their rhythms in encrypted packs. (d) only against a named threat and after Q10: it cannot be undone, it hangs on the module's maker, and every update has to be signed from then on. Whom to keep out decides: a curious owner (b); someone who wants the software (c); someone who copies the storage as it is, or puts other software on the board (d). None of the four covers the link: section 8 |

## 7. A sensible order

The plans do not depend on each other; this is the order that brings a working device soonest.

1. **First run on the board:** R1, R2, R3 with B1, B2 and F1. It answers Q1 and Q2 and shows whether the timing holds.
2. **A device that can be handed over:** B3 to B8: installation, service account, power cuts, watchdog, clock, network.
   With them level 1 of B12 and the first part of R12.
3. **The app knows what the device does:** R4 with W1 to W4.
4. **After the engineer's answers:** R7, R8, R9, R11, F2 to F6, B9, B10.
5. **Before series production:** R10, B11. After decision D6 also R12, F9 and level 2 of B12; level 3 only with the
   answer to Q10.
6. **Android, Mac, Web:** after D5.

## 8. Not covered

- The mother and newborn manikins. Their servers stay on the NanoPi NEO Air; nothing here touches them.
- A password or encryption for the link, and a check of which program connects. The device stays on a private
  network. What that leaves open: rhythms cross the link as plain numbers, although the apps keep them in encrypted
  packs, and the server does what any program on the network asks. As long as that is so, level 3 of B12 protects
  the rhythms on the board while the same rhythms pass by on the wire. Closing it would be an agreement of its own
  between the server and every app.
- The rhythms themselves, the lectures, the 3D heart.

## 9. Rules for the whole set

- No branches or worktrees. Commit on the primary branch: `master` in `Android`, `main` in this repository and in
  `Win`, `Mac`, `Web` and `RobotServer`.
- When a step is done, write it into the plan's **Status** line with the date.
- An answer to a question of section 5 goes into this file first, then into the plans that wait for it.
- The set lives here so that it stays together. `Android/docs/plans` and `Win/docs/plans` are those apps' own plan
  folders; if a plan moves there, leave a line here that says where it went.
