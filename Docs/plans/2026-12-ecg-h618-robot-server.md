# Plan: Robot Server for the ECG device's H618 board

**Created:** 2026-12-18
**Changed:** 2026-12-21: step R12 added, a build that does not give the source away.
**Status:** NOT STARTED
**Part:** `RobotServer\` (repository CardioSimulator-RobotServer, branch `main`), build 1.0.0.11 today
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the server meets another part, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder. Sizes compare the steps with each other: S small, M medium, L large.

---

## 1. Why

The customer's photo and voice note of 2026-12-18 show the board the ECG device is built on now:

- a custom board marked "rev 0 (26/11/30)" with a soldered Allwinner H618 core module (`DS_Hx1x_Core`, 64-bit), not the
  NanoPi NEO Air (H3, 32-bit) of the first devices and of the mother and newborn manikins;
- the ECG microcontroller on the same board, so SPI and the request line are copper traces;
- 12 analog outputs numbered 1-12 on the board (J9: 1-4, J10: 5-8, J8: 9-12);
- a battery input, a power button with a light, Wi-Fi with an external antenna, no Ethernet socket.

The server was prepared for this processor on 2026-12-17 from the electronics engineer's test program
`spi_ecg_h618.c`. It has not run on the board yet, and it knows nothing about what is new around the processor.

## 2. Where things stand

| Feature | Today (1.0.0.11) | Step |
|---|---|---|
| 64-bit build | the default, `linux-arm64` | — |
| Wiring of the H618 board | `boards/bpi-m4-zero.json`, values from the engineer's program; the file and the guide name the board after the Linux image he runs, a Banana Pi BPI-M4-Zero | R1 |
| First run on the board | not done (setup guide, "Status") | R1 |
| Test signals | `--test-signal` plays one ECG rhythm; an output marked `off` never moves | R2 |
| Timing | not measured: each request event is read and its time stamp dropped (`GpioRequestLine.WaitEdge`) | R3 |
| What the app learns about the electrodes | nothing: `start` answers `ok` whether or not the microcontroller asks for data (`Dispatcher.Start`) | R4 |
| Asking a running service how it is | impossible: `--probe` needs the request line, which the service holds | R4 |
| Clock | the app's `time` message is logged and nothing else (`Dispatcher`, case `time`) | R5 |
| Hung server | nothing restarts it | R6 |
| Outputs by their printed number | `channels` names them by timer (`TIM2`-`TIM4`) | R7 |
| Level of an unused output | 0 while a rhythm plays, 1024 while nothing plays (`EcgRhythm.FillBlock`, `FillFlat`) | R8 |
| Data from the microcontroller | none: SPI is written only (`SpiDevPort.Write`) | R9 |
| .NET | `net6.0`, out of support since November 2024 | R10 |
| Requests that queued up during a stall | each is answered at once, one block after another | R11 |
| What a build gives away | `RobotServer.dll` holds the program in a form a decompiler turns back into C#; `RobotServer.pdb` is shipped with it | R12 |

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4. Each is made so that either side can
come first.

**C1. `ecg` in replies (server to app).** A JSON reply to `query`, `rhythm`, `start` or `probe` may carry `"ecg"`:

| Value | Meaning |
|---|---|
| `ok` | the microcontroller asks for data and gets it |
| `silent` | SPI and the request line are open, and no request came for 2 s or more |
| `missing` | the server cannot open the SPI device or the request line |
| `simulated` | the server runs with `--sim` |

No field: an older server, or the first 2 s after its start. An app shows nothing then, and nothing for a value it does
not know. Today's Windows app reads `id`, `status` and `type` of a reply and skips the rest
(`Win/src/CardioSimulator.App/ViewModels/AppViewModel.cs`, `HandleReplyLine`), so the field does not disturb it.

**C2. `probe` (app to server).** Request: `{"type":"probe","id":"<uuid>"}`. The reply repeats the `id`, and the app finds
it by that. Reply today: `{"type":"ack","id":…,"status":"ready","server_version":"1.0.0.11"}`. New optional fields: `ecg`
(C1), `board` (text), `requests_per_s` (number), `send_errors` (whole number since the start), `playing` (rhythm id or
`null`), and, when the microcontroller reports them (C4), `firmware` (text) and `battery_mv` (whole number). An app may
repeat `probe` while it is connected, at most once a second. A server that does not know `probe` sends nothing.

**C3. Address.** The server keeps 5001 as its port. The device's name on the network and what the apps accept as an
address belong to the board plan and the app plans.

**C4. Status frame from the microcontroller (firmware to server).** During each 1200-byte transfer the microcontroller
may send 16 bytes on MISO, then zeros. Little-endian:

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

The server uses the frame only when the first four bytes and the CRC are right, so a firmware without it works as today.
The engineer may change the layout; byte 4 tells the layouts apart.

**C5. Block and wiring (server to firmware).** Unchanged. On every rising edge of the request line the server sends one
block of 1200 bytes over SPI: TIM2 at byte 0, TIM3 at 400, TIM4 at 800; in each, 50 samples of channels 1-4, 16 bits,
low byte first, 0 to 2047, with 1024 as the zero line. On this board: SPI1 with chip-select 0, mode 0, 4 MHz; request on
PH9 with a pull-down; 20 requests a second. The values are in the board's file in `boards/`, and a change on the board
is a change of that file.

**C6. Service unit.** The unit starts the server with `--no-log-file`, and SIGTERM means an orderly stop with a flat
output. The server writes to systemd's notify socket only when `NOTIFY_SOCKET` is set. `Type=notify` and `WatchdogSec`
may be in a unit only together with a server that has step R6.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| R1 | Name the board; first run on it | S | the board, for the run | tests pass; on the board `--probe` ends with `Result : ok` |
| R2 | Test signals for the bench: the engineer's saw, one output at a time | M | — | tests pass; on the board the saw matches his program on the oscilloscope |
| R3 | Measure the timing | M | — | `--probe` prints gap and delay; the service logs the worst delay |
| R4 | Tell the app, and `--status`, how the ECG output is | M | — | tests pass, among them the Windows decoder's (`PcLinkTests`) |
| R5 | Use the app's clock | S | decision D4 | the log names the difference between the two clocks |
| R6 | Feed systemd's watchdog | S | — | a stopped server process is restarted within `WatchdogSec` |
| R7 | Outputs by their printed number | S | answer Q2 | guide and `--probe` show output, pin, timer channel, electrode |
| R8 | Level of unused outputs | S | answer Q3 | the level is the one the engineer named, in every state |
| R9 | Read the microcontroller's status frame | M | answer Q4 and a firmware that sends it | the log names the firmware version |
| R10 | .NET 10 for the 64-bit build | M | decision D3 | both builds publish; the 64-bit one runs on the board |
| R11 | Requests that queued up | S | answer Q5 | behaviour agreed with the engineer, covered by a test |
| R12 | A build that does not give the source away | S, then M | first part: nothing; second part: R10, a Linux to build on, decision D6 | no `.pdb` in the published folder; then the board runs one native file in which a decompiler finds no C# |

R1 to R6 and the first part of R12 need no answers. R1, R2 and R3 belong together: they make the first run on the
board conclusive. Q and D
numbers are those of the overview, sections 5 and 6.

## 5. Steps in detail

### R1. Name the board; first run on it

- Add `boards/ecg-h618-rev0.json` with the values of `boards/bpi-m4-zero.json`. Its comment: the custom board "rev 0
  (26/11/30)", H618 core module, values from `spi_ecg_h618.c`; PH9 is also SPI1's second chip-select.
- Keep `bpi-m4-zero.json` for a bench set-up on a real Banana Pi and say so in its comment.
- `tests/RobotServer.Tests/DeviceConfigTests.cs`: a test beside `BpiM4Zero_IsWiredAsTheDesignersProgram` that the new file
  loads with the same values.
- `README.md`, `docs/robot-server-setup.md` and `docs/robot-server-setup_ru.md`: what the board is, the row of the new
  file in the table of step 3, and in step 4:
  - SPI1 has to be switched on with an overlay for chip-select 0 only. A forum post names it
    `bananapi-m4-spi1-cs0-spidev` for the BPI-M4-Zero image; take the real name from the board
    (`ls /boot/dtb/allwinner/overlay | grep -i spi`).
  - With an overlay that also enables chip-select 1, PH9 belongs to SPI and the request line cannot work.
- `--probe` (`Src/Hardware/Bench.cs`) says more when the line cannot be had:
  - who holds it, from the kernel's line information (the consumer name: `cardio-ecg-request` means our own service
    is running). Take the structure and the request number from `linux/gpio.h` of the board's kernel and add them to
    `KernelStructures_HaveTheKernelsLayout`;
  - the kernel's own line about the pin from `/sys/kernel/debug/pinctrl/*/pinmux-pins`, when that file can be read.
- **On the board** (the engineer, or over SSH): `./RobotServer --version`, then steps 3 and 4 of the guide. Keep the
  whole `--probe` output: its `Board` line is what the Linux image calls the board (question Q1).

### R2. Test signals for the bench

`--test-signal` gets an optional word and `--output N`:

| Command | Signal |
|---|---|
| `--test-signal` | the ECG rhythm, as today |
| `--test-signal saw` | the engineer's saw on all 12 outputs, whatever `channels` says |
| `--test-signal saw --output 7` | the saw on output 7; the others on 1024 |
| `--test-signal walk` | the saw on one output at a time, 3 s each, round and round; the console names the output |

- The saw is that of `spi_ecg_h618.c`: one value for a whole block, changed by 500 at each request. From power-on the
  blocks hold 500, 1000, 1500, 2000, 2047, 1547, 1047, 547, 47, 0, 500 and so on: one saw takes ten blocks, half a
  second. A test fixes these numbers.
- Outputs are counted as the block holds them: 1-4 are TIM2 CH1-CH4, 5-8 TIM3, 9-12 TIM4. `walk` prints both, for
  example `output 5 (TIM3 CH1)`. Whether the numbers printed on the board follow the same order is question Q2, and
  `walk` is the tool that answers it.
- Code: `Src/Common/AppOptions.cs` (the word, `--output`, usage text), `Src/Hardware/Bench.cs`,
  `Src/Ecg/EcgPlayer.cs` (it takes a source of blocks in place of a rhythm; only the bench uses that), new
  `Src/Ecg/TestPatterns.cs`.
- Tests: the saw's numbers; every one of the 600 values of a block equal; with `--output`, only that output's 50
  values move; the options in `AppOptionsTests`.
- Guide, step 4: stop the service first (`sudo systemctl stop RobotServer`), then the three commands and what to see.

### R3. Measure the timing

- `IRequestLine.WaitEdge` also gives the kernel's time of the edge. Version 2 event (48 bytes): `timestamp_ns` in bytes
  0-7, `line_seqno` in bytes 20-23. Version 1 event (16 bytes): time in bytes 0-7. A jump of `line_seqno` by more than
  one means the kernel dropped events.
- The time is on the kernel's monotonic clock. Compare it with the same clock (`Stopwatch.GetTimestamp()` on Linux, or
  `clock_gettime` through libc). **Check on the board** that the difference is small and positive; if it is not, or the
  kernel is older than 5.7 with version 1, measure from the moment `poll` returned and say so in the report.
- `Src/Ecg/EcgPlayer.cs` keeps, for the requests that came as an edge: the gap between two requests and the delay
  from the request to the end of the SPI transfer; lowest, average, highest, and the number of answers later than
  25 ms (half a period; a named constant).
- `--probe` adds one line, for example `Timing : gap 49.8 / 50.0 / 50.3 ms, answer 0.4 / 0.6 / 3.1 ms, late 0`, and
  names the GPIO interface version used.
- The service writes one line every 10 minutes with the same numbers, and a warning, at most one in 10 s, when an
  answer was late.
- `SimulatedEcgLink` gives its own times, so `--probe --sim` shows the line on a PC.
- Tests: a line double in `HardwareTests.cs` that hands out times; the numbers in `PlayerTests.cs`.
- If the highest delay on the board comes near 25 ms: `Nice=-10` in the unit first, a real-time class for the ECG
  thread only if that is not enough. Decide from the numbers.

### R4. Tell the app, and `--status`, how the ECG output is

- `EcgPlayer` gets the state of C1 (it already tracks all three cases: `link.Problem`, `boardAsks`, the 2 s of
  silence) and the request rate of the last second.
- `Src/Protocol/Dispatcher.cs`: `Reply` adds `ecg` when the state is known; `probe` adds the fields of C2. The board
  name comes from `/proc/device-tree/model`, as in `Bench.BoardModel`.
- `--status`: connects to `127.0.0.1` on the server's port, sends a `probe`, prints the answer in words. Exit code 0
  when `ecg` is `ok` or `simulated`, 1 otherwise, 2 when no server answers. New `Src/Server/StatusClient.cs`;
  options in `AppOptions.cs`, the call in `Program.cs`.
- Nothing is sent unasked: the app gives a reply without an `id` to its oldest waiting request (protocol, §4).
- For the app plans, which have to see each state on a PC: `--sim-state silent|missing` beside `--sim` makes the
  simulated board stop asking, or fail to open. Without it `--sim` reports `simulated`.
- The protocol document is the Windows repository's `docs/tcp-protocol.md`. The
  [Windows plan](2026-12-ecg-h618-windows-app.md) adds the new fields there (step W5); until then section 3 here is the
  reference.
- Tests: `ServerTests.cs` (the field in each state; `--status` against a test server); `PcLinkTests.cs` still passes
  with the Windows decoder, and checks that the decoder reads a reply with the new fields.
- Guide: `--status` in step 5 and in the table of step 4 ("busy").

### R5. Use the app's clock

- `Dispatcher`, case `time`: read `datetime` (ISO 8601 with offset) and log the difference to the board's clock, for
  example `the PC's clock: 2026-12-18T13:35:12+03:00; the board is 3 h 12 min behind`.
- Decision D4, to set the clock as well. If yes: optional `"clock": "set"` in `device.json` (default `"log"`); the
  server sets the clock when the difference is over 5 s and the kernel says its clock is not synchronised
  (`adjtimex`), through `clock_settime` in `Src/Hardware/Linux`. The two fields of `timespec` have the size of a
  pointer on both board types. Log every setting.
- Tests: reading of the text and the difference; a refused value costs only the log line.

### R6. Feed systemd's watchdog

- New `Src/Common/ServiceNotify.cs`: when `NOTIFY_SOCKET` is set, send `READY=1` after the start, `WATCHDOG=1` at most
  once a second from the loop of `EcgPlayer.Run`, `STOPPING=1` on the way out. A datagram to a Unix socket; a name
  that begins with `@` is an abstract one.
- A missing ECG board is not a reason to restart: the loop keeps running then, and so do the notifications.
- Unit text (guide, step 5, and `deploy/RobotServer.service` if step B3 of the
  [board plan](2026-12-ecg-h618-board-linux.md) has made it): `Type=notify`, `NotifyAccess=main`, `WatchdogSec=10`.
  Only together with this build (C6): an older server never sends `READY=1`, and systemd would stop it after the
  start timeout.
- Tests on the PC: without the variable nothing is sent; the texts. On the board: `systemctl status` shows the
  service as active; `sudo kill -STOP <pid>` leads to a restart after 10 s.

### R7. Outputs by their printed number (after Q2)

- Write the engineer's table into the comment of `boards/ecg-h618-rev0.json` and into the guide: output, connector
  and pin, timer channel, electrode.
- `--probe` and the start of the log print the map in that order.
- A new way to write `channels` is needed only if the printed numbers do not follow the order of the block. Then
  `ChannelMap` takes the order from the preset.

### R8. Level of unused outputs (after Q3)

- Today an output marked `off` gets 0 while a rhythm plays and 1024 while nothing plays, so it steps at every start
  and stop. On the first devices these outputs went nowhere; here all 12 reach a connector.
- If the engineer wants the zero line: a new word, `zero`, for an output that always gets 1024. `off` stays as it
  is, so the blocks for the NanoPi stay byte for byte those of the previous server
  (`Blocks_AreByteForByteThoseOfThePreviousServer`).
- Code: `Src/Ecg/ChannelMap.cs`, `Src/Ecg/EcgRhythm.cs` (`FillBlock`), the allowed words in
  `Src/Config/DeviceConfig.cs`; then the preset and the guide.

### R9. Read the microcontroller's status frame (after Q4)

- `ISpiPort` exchanges instead of only writing: `SpiDevPort` gives the kernel a receive buffer too (`rx_buf`, bytes
  8-15 of the transfer structure).
- New `Src/Hardware/FirmwareStatus.cs` reads the frame of C4 and refuses anything with a wrong start or CRC.
- Use: the firmware version in the log once; a warning when the count of late blocks grows; `firmware` and
  `battery_mv` in the `probe` reply (C2); a warning below a voltage the engineer names.
- Bit 1 of the flags, "the user asked to switch off": the server logs it and, when `device.json` has
  `"power_off": true`, runs `systemctl poweroff`. This is needed only if the board has no line of its own for that
  ([board plan](2026-12-ecg-h618-board-linux.md), step B9).
- Tests with an SPI double that answers with a frame, with zeros, with noise.

### R10. .NET 10 for the 64-bit build (after D3)

- .NET 6 ended in November 2024 and .NET 8 on 10 November 2026; .NET 10 is supported to November 2028. This PC has
  only SDK 8.0.428, so the step starts with installing SDK 10.
- The 32-bit build may have to stay on .NET 6: find the C library of the NanoPi's Linux (`ldd --version`) and compare
  it with what .NET 10 asks of 32-bit Arm. If it is too old, the project targets both, and `tools/publish.ps1` picks
  `net6.0` for `linux-arm` and `net10.0` for `linux-arm64`.
- Files: `RobotServer.csproj`, `tests/RobotServer.Tests/RobotServer.Tests.csproj`, `tools/publish.ps1`, `README.md`.
- Done when the tests pass for each target and the 64-bit folder passes `--version` and `--probe` on the board.

### R11. Requests that queued up (after Q5)

- Today, as in the engineer's program, every queued request gets a block at once. The kernel keeps up to 16.
- If the firmware wants only one block after a stall: `WaitEdge` empties the queue, the server answers once and
  counts the rest as skipped in the timing line of R3.

### R12. A build that does not give the source away (decision D6)

Today's build (`tools/publish.ps1`: self-contained, ReadyToRun) puts about 190 files on the board. `RobotServer.dll`
holds the program as .NET code beside the machine code, and a decompiler turns that back into C# with every name.
`RobotServer.pdb`, shipped with it, adds the names of local variables and the paths of the source files. Whoever
gets at the board's storage has the source ([board plan](2026-12-ecg-h618-board-linux.md), step B12).

**First part, needs nothing: no `.pdb` on the board.** `publish.ps1` moves `RobotServer.pdb` out of the published
folder into a folder beside it, named with the version. The price: an error in the log names the method, not the
line.

**Second part, after R10: native code.** .NET's native build (`PublishAot`) compiles the program, and what it uses
of .NET, into one program file with no .NET code in it. A reader is left with machine code, as with a C program: it
can still be taken apart, with far more work. From Microsoft's documentation, read on 2026-12-21:

- Linux on 64-bit Arm with .NET 8 and later, on 32-bit Arm from .NET 9. So this follows R10, and the NanoPi build
  stays as it is.
- A build for Linux cannot be made on Windows: it needs a Linux. This PC has no WSL installed; a virtual machine or
  a Linux PC does as well. For an x64 Linux the documentation lists cross tools for Arm64 (`clang`,
  `binutils-aarch64-linux-gnu`, `gcc-aarch64-linux-gnu`, `zlib1g-dev:arm64`), with the remark that Ubuntu does not
  guarantee this way.
- The file runs on the Linux it was built on or a newer one. Build on a distribution whose C library is not newer
  than the board's (`ldd --version`, in step B1 of the board plan).
- No code loaded or generated at run time, and the build removes what it finds unused.
- The debug information comes as a file of its own (`RobotServer.dbg`). It stays off the board and is kept with the
  version.

What to do:

- The code should pass as it is, as far as a search shows: JSON is read with `JsonDocument` (`Dispatcher.cs`,
  `DeviceConfig.cs`), Linux is called through `DllImport` (`Src/Hardware/Linux/LinuxNative.cs`), and there is no
  reflection, no serializer and no package besides .NET. The build's warnings decide: none about trimming or AOT
  may remain.
- New `tools/publish-native.sh` for the Linux: `dotnet publish -c Release -r linux-arm64 -p:PublishAot=true`, the
  check of the file's processor type as in `publish.ps1`, and `boards/` beside the file. `publish.ps1` stays for
  the builds that need no Linux.
- Look at what the file still tells: `strings RobotServer | grep -i -e dispatcher -e rhythm`. Names of types and
  methods can remain for error reports; switch off what the build allows, and keep the texts of the log.
- The tests stay: they run the same source on the normal runtime. On the board the native file has to pass
  `--version` and `--probe` and play a rhythm from the app, with the timing of R3 no worse than before.

What the step does not do: a copy of the file still runs on a second board of the same kind, and the rhythms still
cross the link as plain numbers (section 7).

## 6. Decisions to make

| # | Question | Recommendation |
|---|---|---|
| D3 | Move the 64-bit build to .NET 10? | Yes, before series production; the 32-bit build only if its Linux allows |
| D4 | Set the board's clock from the app, or only log the difference? | Log now; set only if the board turns out to lose its time ([board plan](2026-12-ecg-h618-board-linux.md), step B7) |
| D6 | How far is the device protected against copying? | The first part of R12 now; the native build before series production, together with R10 |

## 7. Not in this plan

- Installing on the board, the Linux image, the name on the network: [board plan](2026-12-ecg-h618-board-linux.md).
- What the apps show: the app plans. The firmware itself: [firmware plan](2026-12-ecg-h618-firmware.md).
- A password or encryption for the link, and a check of which program connects. The server stays for a private
  network; decision D6 of the overview says what that leaves open.
- Storing rhythms from the network on the board's disk.

## 8. Rules while working

- No branches: commit on `main` in `RobotServer`.
- Every build raises `build` in `version.json`, a test run too (`Version.targets`). Keep the change only with a build
  that goes to the customer.
- The English and the Russian setup guide change together.
- The tests need no hardware. What can only be seen on the board is listed under "On the board" and is not done until
  someone has run it there.
