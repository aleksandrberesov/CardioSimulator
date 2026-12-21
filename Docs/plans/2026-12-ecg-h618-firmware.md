# Plan: the ECG board's electronics and firmware

**Created:** 2026-12-18
**Changed:** 2026-12-21: step F9 added, read protection.
**Status:** NOT STARTED
**Part:** the custom board "rev 0 (26/11/30)" and the firmware of its ECG microcontroller. Both are the electronics
engineer's work, and their sources are not in this project. This plan is what the rest of the system asks of them, with
the reason for each request.
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the board meets the server, the agreement is repeated in section 3.

Sizes compare the steps with each other: S small, M medium, L large. A Russian version for the engineer is not written
yet; the tables of F1 can be sent as they are.

---

## 1. Why

The Robot Server was prepared for this board from the test program `spi_ecg_h618.c` alone. The photo of 2026-12-18
shows more than that program tells: 12 numbered outputs, a button with a light, a battery input, USB data lines, pads
for programming. For each of these the software has to know how it is wired and who is in charge of it.

What the photo shows, and what could not be read:

| Seen | Not known |
|---|---|
| Outputs 1-12 on J9 (1-4), J10 (5-8), J8 (9-12), each with a filter and clamp diodes | which timer channel and which electrode each one is |
| A 48-pin microcontroller with a crystal and programming pads J5 (DIO, GND, CLK) | its type; how its firmware is updated |
| J4 `BUT`: SW1, SW2, A, C, with a cable | whether the button goes to the microcontroller or to the H618 |
| `USB_V` and `ACC` inputs with fuses, a step-down converter | whether `ACC` is a battery; whether its voltage is measured |
| J3: D−, D+, CC2, CC1 | whether the data lines reach the H618 module |
| A free four-pin and a free three-pin header | what they are for; a serial console of Linux would help |

## 2. Where things stand

| Topic | Today | Step |
|---|---|---|
| Wiring | Known from the test program: SPI1 and PH9. The outputs' numbers are known from the photo only | F1 |
| Outputs when no block comes | Not known: before Linux has started, after the server has stopped, on an unused output | F2 |
| The request line | The server assumes one rising edge per block, 20 a second, also when nobody answers | F3 |
| Data from the microcontroller | None. The server only writes | F4 |
| Button, light, battery | Not known who handles them | F5 |
| Firmware version, update | Not known | F6 |
| Acceptance on the bench | The engineer's saw program; the server's `--probe` and `--test-signal` | F7 |
| Reading the firmware out | Not known whether the read protection is set; the programming pads J5 are on the board | F9 |

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4.

**C5. Block and wiring (server to firmware).** Unchanged from the first devices, except for the pins. On every rising
edge of the request line the server sends one block of 1200 bytes over SPI: TIM2 at byte 0, TIM3 at 400, TIM4 at 800;
in each, 50 samples of channels 1-4, 16 bits, low byte first, 0 to 2047, with 1024 as the zero line. On this board,
after the test program: SPI1 with chip-select 0 (PH5), clock PH6, MOSI PH7, MISO PH8, mode 0, 4 MHz, the H618 is the
master; request on PH9 with a pull-down; 20 requests a second. At 4 MHz a block is on the wire for 2.4 ms.

**C4. Status frame (firmware to server), a proposal.** During each 1200-byte transfer the microcontroller may send
16 bytes on MISO, then zeros. Little-endian:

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
today. The engineer may change the layout; byte 4 tells the layouts apart.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| F1 | The wiring sheet | S | — | the three tables of F1 are filled in |
| F2 | Levels when no rhythm comes | S | — | with the server stopped, every used output is on the zero line |
| F3 | The request line and late blocks | S | — | the behaviour is written down, with numbers |
| F4 | Status frame on MISO | M | MISO connected (Q4) | the server's log names the firmware version |
| F5 | Button, light, battery | M | — | a press switches the device off without cutting Linux short |
| F6 | Firmware version and update | M | — | a device in a closed case can get new firmware, or it is decided that it cannot |
| F7 | Acceptance on the bench with the server's tools | S | the server on the board | the checklist of F7 is ticked for a board |
| F8 | Notes for the next board revision | S | — | each note is accepted or declined |
| F9 | Read protection; who may send blocks | S | answer Q9; decision D6 | a programmer on J5 cannot read the firmware out |

F1, F2 and F3 are answers and can come today. Q and D numbers are those of the overview, sections 5 and 6.

## 5. Steps in detail

### F1. The wiring sheet (questions Q1, Q2)

Three tables, filled in by the engineer. The server takes its `channels` setting and its setup guide from them.

Outputs:

| Output | Connector, pin | Timer, channel | Electrode |
|---|---|---|---|
| 1 | J9, | | |
| … | | | |
| 12 | J8, | | |

The server's map today, from the first devices: TIM2 channels 1-4 are LA, RA, LL, RL; TIM3 channels 1-4 are V1-V4;
TIM4 channels 1-2 are V5, V6; TIM4 channels 3-4 carry nothing.

Between the H618 module and the microcontroller:

| Signal | H618 pin | Connected on rev 0? |
|---|---|---|
| SPI clock | PH6 | |
| SPI data to the microcontroller | PH7 | |
| SPI data from the microcontroller | PH8 | |
| SPI chip-select | PH5 | |
| Request for a block | PH9 | |
| Reset of the microcontroller | | |
| Anything else | | |

The rest of the board: where the button's contacts and its light go; what `ACC` is; where D− and D+ of J3 go; what the
free headers are; where the H618 module's card slot, the pin for its USB boot mode and its debug serial port are, as
far as it has them (question Q10).

### F2. Levels when no rhythm comes (question Q3)

There are three moments when the microcontroller gets no block:

- from power-on until Linux has started, which takes tens of seconds;
- while the server is stopped or being updated;
- when a block is late.

Request: in all three the outputs hold the zero line (1024), and an output without an electrode holds it always. A
monitor connected to the device then shows a flat line, never a jump and never the old rhythm again.

The server sends 1024 on every output while nothing plays. While a rhythm plays it sends 0 on the outputs marked
`off`, as the previous server did; the answer to Q3 says whether that stays (server step R8).

### F3. The request line and late blocks (question Q5)

Please describe:

- Is the request a pulse or a level that stays until the block has come? How long is the pulse?
- Does the microcontroller keep asking every 50 ms when no block comes?
- How long after the edge may the block arrive and still be used?
- What happens to a block that comes later than that?
- What happens when two blocks come close together after a pause?

What the server does today (`RobotServer/Src/Hardware/BoardLink.cs`): one block for every rising edge. If the line is
already high when the server opens it, it sends one block at once. If no edge has come for 500 ms and the line is
high, it takes an edge as missed and sends one block. After a stall of Linux the kernel hands over up to 16 stored
edges, and the server answers each of them in a row; whether that is wanted is part of the question (server step
R11).

### F4. Status frame on MISO (question Q4)

- Needs PH8 connected to the microcontroller's SPI output. If rev 0 lacks the trace, this waits for the next
  revision.
- The frame of C4 is loaded before each transfer; it describes the state at the previous block.
- The server reads it once it has step R9. Until then the bytes are clocked out and not read: nothing breaks.

### F5. Button, light, battery (question Q6)

A proposal, to be corrected by the engineer:

- The microcontroller owns the button and the switch of the supply. It runs from the first millisecond; Linux needs
  tens of seconds.
- Short press, device off: power on.
- Long press, device on: the microcontroller reports "the user asked to switch off", by a line to the H618 or by
  bit 1 of the status frame. It keeps the power on until Linux has stopped, which a line from the H618 shows, or for
  a fixed time that the [Linux plan](2026-12-ecg-h618-board-linux.md) measures in step B9. Then it cuts the power.
- Held for ten seconds: power off at once, for a Linux that hangs.
- The light: blinking while no block has been asked for and answered; steady when blocks arrive; a fast blink on a
  low battery. The user then sees that the device is ready without looking at the app.
- The battery: measured, reported in the status frame, protected against deep discharge by the board itself.

### F6. Firmware version and update (question Q9)

- A version number that the firmware reports (C4), so that a fault can be tied to a version.
- An update through the pads J5 needs an open case and a programmer. For devices at the customer's, two ways without
  that, both a matter of the next revision: the programming lines and reset on pins of the H618, so that Linux can
  write the firmware; or the microcontroller's own serial loader on a serial port of the H618.

### F7. Acceptance on the bench with the server's tools

The server's commands, run on the board with the service stopped:

| Command | Shows |
|---|---|
| `./RobotServer --probe` | the board Linux sees, its SPI and GPIO devices, the request rate (20 a second expected) |
| `./RobotServer --test-signal` | a built-in ECG rhythm, 60 beats a minute, on the electrodes |
| `./RobotServer --test-signal saw` | the saw of `spi_ecg_h618.c` on all 12 outputs: 10 blocks, half a second, per period |
| `./RobotServer --test-signal walk` | the saw on one output at a time, named on the console |

The last two exist after step R2 of the [server plan](2026-12-ecg-h618-robot-server.md), and the timing line of
`--probe` after R3. Checklist for a board: the request rate is 20; `walk` reaches each of the 12 connector pins in
the order of the F1 table; the saw has the same shape as with the test program; the answer time printed by `--probe`
stays below the limit of F3.

### F8. Notes for the next board revision

Each is a suggestion, to accept or decline:

1. MISO to the microcontroller, if rev 0 lacks it (F4).
2. Two lines for switching off: "the user asked" to the H618, "Linux has stopped" from it (F5).
3. Programming lines and reset of the microcontroller on H618 pins (F6).
4. The USB-C data lines to the module's USB port, for a cable link to the PC (Linux plan, step B10).
5. A header with Linux's serial console. Without Ethernet it is the only way in when Wi-Fi is not set up. It is a
   way in for others too ([Linux plan](2026-12-ecg-h618-board-linux.md), step B12): inside the case, not a socket
   on the outside.
6. Test points for SPI clock, data, chip-select and the request line.
7. The outputs' numbers and pin 1 marked at J8, J9, J10, as far as rev 0 does not have them.
8. The H618 module's card slot and the pin for its USB boot mode: not reachable without opening the case (Q10).

### F9. Read protection; who may send blocks (question Q9, decision D6)

With a board in hand, its hardware can be copied by looking at it. What a copy still lacks is the firmware, unless
it can be read out through the pads J5.

- Request: the microcontroller's read protection is set on every board that leaves production, and the production
  test checks it. On an STM32 or one of its relatives, which the timer names and the pads DIO and CLK suggest, that
  is level 1: the flash cannot be read through the pads, and taking the protection off erases it. Level 2, where
  the chip has it, closes the pads for good, and with them the update through them (F6).
- Please say which chip it is (Q9), which protection is set, and what that means for the update of F6 and for
  looking into a device that came back with a fault. Relatives of the STM32 differ in how well the protection
  holds.
- The matching questions about the H618 module are Q10; they belong to step B12 of the Linux plan.

**Who may send blocks.** The microcontroller plays whatever arrives on its SPI pins. With other software on the
H618, or another computer wired to those pins, the outputs work as before. To refuse that, the firmware would have
to ask the sender for a proof: data in both directions (MISO, Q4), a changed block (C5) and a secret on both sides,
and the secret on the Linux side is only as safe as Linux is (B12, level 3). Not requested now. If decision D6 asks
for it, it becomes a step and an agreement of its own.

## 6. Not in this plan

- The server's code and the Linux set-up: their own plans.
- The analog side of the outputs: filters, levels at the electrodes, protection. The engineer's alone.
- The mother and newborn manikins' boards.

## 7. Rules while working

- An answer of the engineer goes into the overview, section 5, first; then into the plans that wait for it.
- A change of pins or of the block format is a change of agreement C5: say it before the board is made, not after.
