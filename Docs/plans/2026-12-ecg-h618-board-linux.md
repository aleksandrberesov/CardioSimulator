# Plan: Linux on the ECG device's H618 board

**Created:** 2026-12-18
**Changed:** 2026-12-21: step B12 added, protection against copying and against other software.
**Status:** NOT STARTED
**Part:** the Linux system on the board, and the files that put the Robot Server on it: `RobotServer\deploy\` (new),
`RobotServer\docs\robot-server-setup.md` and `_ru.md`. No C# code of the server changes here.
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
Linux meets another part, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder. Sizes compare the steps with each other: S small, M medium, L large.

> **Nobody has run these commands on this board.** They come from general knowledge of Armbian and systemd, and from
> the kernel's description of the H616 family. Every step ends with a check; trust the check, not the command.

---

## 1. Why

The photo of 2026-12-18 shows a board that is used differently from a development board on a bench:

- Linux starts from the eMMC of a soldered H618 module. There is no card to take out and rewrite.
- The network is Wi-Fi with an external antenna. There is no Ethernet socket to fall back on.
- A button and a battery: users will switch the device off whenever they like, also in the middle of a write.
- It is a series product. Whatever is done by hand on one board has to be done again on every board.
- It leaves the house. Whoever holds a device has all the time they want to look inside.

Today the server is installed by hand, step by step from the setup guide, and runs as `root`.

## 2. Where things stand

| Topic | Today | Step |
|---|---|---|
| Linux image | The engineer's test program names "BPI-M4-Zero (H618), Armbian v26.11.x, kernel 6.18-current-sunxi64". Which image is on the custom board, and how it got there, is not written down | B1 |
| SPI and the request pin | SPI1 has to be switched on in the device tree. PH9, the request pin, is also SPI1's second chip-select | B2 |
| Installing the server | By hand: guide steps 2, 3 and 5; the unit file is typed in | B3 |
| Service account | `root`, with a network port that has no password | B4 |
| Power cut | Not looked at. Assume the root file system is writable | B5 |
| A hang | systemd restarts a server that has ended. Nothing covers a server or a Linux that hangs | B6 |
| Clock | Not looked at. A classroom network may have no internet | B7 |
| Network | Not defined. The user types the board's address into the app | B8 |
| Button, light, battery | Not handled by Linux | B9 |
| USB-C | Unknown whether the data lines reach the module | B10 |
| The second board | Everything again by hand | B11 |
| Copying, other software | Nothing set up. The program lies on the eMMC in a readable form, and who may log in is not decided | B12 |

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4.

**C3. Address of the device.** The server listens on TCP port 5001. On a shared network the device announces the name
`cardio-ecg-XXXX.local` through mDNS, XXXX being the last four hex digits of its Wi-Fi address, and the service
`_cardiosim._tcp` on its port. Apps accept a name wherever they accept an address; a numeric address always works too.
Today's apps take only numeric addresses, so the address has to work without the name.

**C5. Wiring.** SPI1 with chip-select 0 (PH5), clock PH6, MOSI PH7, MISO PH8; request on PH9. The server reads these
from `device.json`; Linux has to provide `/dev/spidev1.0` and leave PH9 free.

**C6. Service unit.** The unit starts the server with `--no-log-file`; SIGTERM means an orderly stop with a flat
output. `Type=notify` and `WatchdogSec` may be in the unit only together with a server that has step R6 of the
[server plan](2026-12-ecg-h618-robot-server.md): an older server never reports that it is ready, and systemd would stop
it.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| B1 | Write down the image and the board | S | the board, answer Q1 | a record file is in the repository |
| B2 | SPI1 with chip-select 0 only | S | the board | `/dev/spidev1.0` exists, `--probe` ends with `Result : ok` |
| B3 | Install script and unit file in the build | M | — | one command installs or updates a board |
| B4 | An account of its own for the service | S | B3 | the service runs as `cardio`, a rhythm plays |
| B5 | Power cuts | M | the board | 50 cuts in a row, the device comes back each time |
| B6 | Watchdogs | S | the board | a hung kernel restarts the board by itself |
| B7 | Clock | S | the board | it is known whether the board keeps its time, and what to do |
| B8 | Network, name and port | M | answer Q8, decision D2 | the app connects with no address typed, or with the name |
| B9 | Button, light, battery | M | answer Q6 | the button switches the device off cleanly |
| B10 | Cable link over USB-C | M | answer Q7 | the app connects over the cable with Wi-Fi off |
| B11 | One script from a fresh image to a device | L | B1 to B8 | a second board is made without typing a setting |
| B12 | Protection against copying and against other software | S for level 1, M for level 2, L for level 3 | the board; decision D6; answer Q10 for level 3 | each way in that B12 lists has been tried on a finished device, and the result is written down |

B3 and B4 can be written and reviewed on the PC today; everything else needs the board. Q and D numbers are those of
the overview, sections 5 and 6.

## 5. Steps in detail

### B1. Write down the image and the board

- Run on the board and keep the whole output:

```bash
cat /proc/device-tree/model; echo
uname -a
cat /etc/armbian-release
cat /boot/armbianEnv.txt
ls /boot/dtb/allwinner/overlay | grep -i spi
lsblk -o NAME,SIZE,TYPE,MOUNTPOINT
ldd --version | head -1
ip -br addr
systemctl is-active NetworkManager systemd-networkd
```

- New file `RobotServer/docs/board-ecg-h618-rev0.md`: the output, the image's file name and where it was downloaded,
  how it is written to the eMMC (question Q1), and the photo's reading of the board.
- The image is made for a Banana Pi, and this is another board around the same processor. List what the device tree
  describes wrongly here, as far as it shows: Wi-Fi chip, LEDs, USB mode, the button.
- Keep the kernel, the device tree and U-Boot from changing under a working device: `apt-mark hold` on their packages
  (`dpkg -l | grep -e linux-image -e linux-dtb -e linux-u-boot` names them). An update of these is a new B1.

### B2. SPI1 with chip-select 0 only

- `/boot/armbianEnv.txt`, line `overlays=`: add the image's overlay that enables SPI1 with `spidev` on chip-select 0.
  The names are in `/boot/dtb/allwinner/overlay`, written without the prefix that `overlay_prefix=` gives. A forum post
  names `bananapi-m4-spi1-cs0-spidev`; take the name from the board.
- An overlay that also enables chip-select 1 hands PH9 to SPI. The request line cannot work then.
- If the image has no overlay for chip-select 0 alone: copy the source of its SPI1 overlay, leave only the first
  chip-select in the pin list and one `spidev` node, and install it with `armbian-add-overlay`.
- Check after a restart:

```bash
ls /dev/spidev*                      # /dev/spidev1.0 and no /dev/spidev1.1
cd /opt/cardiosimulator-server && sudo ./RobotServer --probe --no-log-file
```

### B3. Install script and unit file in the build

- New folder `RobotServer/deploy/`:
  - `RobotServer.service`: the unit of the guide's step 5, as a file.
  - `install.sh`, run as `sudo sh deploy/install.sh [--board ecg-h618-rev0]` from the copied build folder. It:
    1. refuses a build for the other processor (`uname -m` against the binary);
    2. stops the service if it runs;
    3. copies the folder to `/opt/cardiosimulator-server`, keeping `device.json` and `pathologies/` that are there;
    4. sets the execute bit, which a copy from Windows loses;
    5. with `--board`, and only if there is no `device.json`, copies that file from `boards/`;
    6. runs `RobotServer --probe` and prints the result, while the request line is still free;
    7. installs the unit, enables and starts it, and shows the last lines of its log.
  - Running it again is the update: the same script, the same result.
- The build takes the folder along the way `boards/` gets there: one line in `RobotServer.csproj` beside
  `<None Update="boards\*.json" …/>` (line 26). `tools/publish.ps1` needs no change.
- New `RobotServer/.gitattributes`: `deploy/* text eol=lf`. A script with Windows line ends does not start on Linux.
- Guides (`docs/robot-server-setup.md`, `_ru.md`): steps 2, 3, 5 and "Update" become the one command; the manual way
  stays below it for a board without the script.
- Check on the PC: the published folder contains `deploy/` with LF line ends. On the board: a fresh board and a board
  with an older build both end in a running service.

### B4. An account of its own for the service

- The server answers on the network without a password. As `root`, a flaw in it gives away the whole board.
- `install.sh` creates the system account `cardio` (no login, no home) and, if the devices are not readable for it, a
  udev rule file. First look at what the image gives: `ls -l /dev/spidev1.0 /dev/gpiochip*`.

```
SUBSYSTEM=="spidev", KERNEL=="spidev1.0", GROUP="cardio", MODE="0660"
SUBSYSTEM=="gpio", KERNEL=="gpiochip*", GROUP="cardio", MODE="0660"
```

- Unit: `User=cardio`, `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=yes`. With
  `--no-log-file` the server writes nothing to disk. If it does not start, the journal names the path it wanted.
- Rights the server may need later, each only with its step: setting the clock (server step R5, decision D4)
  needs `AmbientCapabilities=CAP_SYS_TIME`; a higher priority is `Nice=-10` in the unit, which needs no right.
- Check: `systemctl show RobotServer -p User`; a rhythm from the app plays; `--probe` run as `cardio` ends with `ok`.

### B5. Power cuts

1. See what is written while the device works: `findmnt -o TARGET,SOURCE,FSTYPE,OPTIONS /`, and whether Armbian's
   log-in-memory services run (`systemctl status armbian-ramlog armbian-zram-config`).
2. Stop the writes that can be stopped: the server already logs to the journal only; journald with
   `Storage=volatile` and `RuntimeMaxUse=16M` (`/etc/systemd/journald.conf.d/`); no swap file on the eMMC.
3. Make the root file system read-only with a layer in memory above it (`overlayroot`; Armbian's configuration tool
   has offered it as a switch: see whether this image has it). Write down how to switch it off for an update, and put
   that into `install.sh`.
4. Test: a rhythm plays, the power is cut, 50 times, at different moments. After each the device must play again
   without a hand on it. Keep the count in the record file of B1.

With a read-only root nothing on the board remembers anything between two starts. That is the point; it also decides
B7.

### B6. Watchdogs

- The processor's own watchdog, fed by systemd: `/etc/systemd/system.conf.d/10-watchdog.conf` with

```ini
[Manager]
RuntimeWatchdogSec=10s
RebootWatchdogSec=2min
```

  `ls /dev/watchdog*` and `wdctl` show whether the kernel offers it and the longest time it takes; on Allwinner
  processors that has been 16 s.
- `kernel.panic=10` in `/etc/sysctl.d/`, so that a kernel that has given up restarts too.
- The server's own watchdog (`Type=notify`, `WatchdogSec=10`) goes into the unit only with a server that has step R6
  (C6). Until then `Restart=always` covers a server that has ended, and nothing covers one that hangs.
- Check: `echo c | sudo tee /proc/sysrq-trigger` stops the kernel on purpose; the board must come back by itself.

### B7. Clock

- Only the log needs the time; nothing else on the board depends on it.
- Find out whether the board keeps its time: set it, switch off for ten minutes, switch on without a network, read
  `timedatectl`. Whether the module's clock has power while the device is off depends on the battery wiring (Q6).
- If it keeps time: nothing to do.
- If it does not, the choice is decision D4. The usual tool, `fake-hwclock`, stores the time in a file and cannot do
  that on the read-only root of B5. The clean way is then the app's clock: every app connection begins with the PC's
  time, and the server sets the board's clock from it (server step R5).

### B8. Network, name and port

Which of the two set-ups is used is question Q8.

**The device makes its own Wi-Fi network.** With NetworkManager:

```bash
nmcli device wifi hotspot ifname wlan0 ssid "CardioECG-XXXX" password "<from the device's label>"
nmcli connection modify Hotspot ipv4.method shared ipv4.addresses 192.168.1.100/24 connection.autoconnect yes
```

192.168.1.100 is the address every app has as its default, so the user types nothing. An image that uses
systemd-networkd needs `hostapd` and a DHCP server for the same result. The price of this set-up: a PC or phone that
has joined the device's network has no internet over Wi-Fi meanwhile.

**The device joins the classroom's network.** Its address then comes from that network and may change:

- host name `cardio-ecg-XXXX` (`hostnamectl set-hostname`), XXXX from the Wi-Fi address;
- `avahi-daemon` announces `cardio-ecg-XXXX.local`, and with `/etc/avahi/services/cardiosimulator.service` the
  service `_cardiosim._tcp` on port 5001 (C3);
- the user types the name once, in an app that accepts names (the app plans); until then the address from the
  router's list.

In both set-ups:

- port 5001, the server's default (decision D1);
- Wi-Fi power saving off, or the first message after a pause is slow: `wifi.powersave = 2` in
  `/etc/NetworkManager/conf.d/`;
- the Wi-Fi country code set; signal read with `iw dev wlan0 link` at the place and with the antenna of the device.

Check: from a PC in the same network, `ping` by address and by name; the app connects and plays a rhythm.

### B9. Button, light, battery (after Q6)

The device has to stop Linux before the power goes; B5 only makes a missed stop harmless.

- If the button reaches a pin of the H618: a `gpio-keys` overlay that reports it as the power key; systemd-logind then
  powers off (`HandlePowerKey=poweroff`, its default).
- If the microcontroller owns the button: it tells Linux, by a line that `gpio-keys` reads in the same way, or by the
  flag in its status frame (overview C4), which the server acts on (server step R9). In both cases it waits before
  it cuts the power ([firmware plan](2026-12-ecg-h618-firmware.md), step F5).
- Measure how long `systemctl poweroff` takes on this board, and give the number to the engineer.
- The light and the battery level are the microcontroller's. Linux shows the voltage only if the status frame brings
  it.

Check: press the button while a rhythm plays; the journal of the next start shows an orderly stop before it.

### B10. Cable link over USB-C (after Q7)

- Only if the socket's data lines reach the module's USB port, and that port can be a device: `ls /sys/class/udc`
  lists a controller then.
- A USB network gadget with a fixed address on the board and a small DHCP server for the PC. The app connects to that
  address; the server needs no change, it listens on every interface.
- Use: setting up Wi-Fi on a new device, service, and teaching rooms where Wi-Fi is not allowed.
- Open point for the engineer: the same socket charges the device. A PC port gives less current than a charger.

### B11. One script from a fresh image to a device

- `RobotServer/deploy/provision.sh` does everything above on a freshly written image: the overlay line (B2), the
  packages, `install.sh` (B3, B4), journald and the read-only root (B5), the watchdog (B6), the network set-up (B8),
  and level 1 of B12. The script is then also the description of a device.
- Different on every board, made at the first start: the name's XXXX, the SSH host keys, the machine id.
- Access: no password that is the same on two devices and none that the image came with. Decide with the customer who
  may log in to a delivered device, and how.
- Writing the image to the eMMC of a new board: as question Q1 answers.
- A file `/etc/cardiosimulator-release` names the image, the script's version and the date; the server's `--probe`
  can show it later.
- Check: a second board, made with the image and the script alone, passes the checks of B2 to B8.

### B12. Protection against copying and against other software (decision D6)

A delivered device is in other hands for years, and nobody watches what is done to it. Three things are to be kept
from being taken or turned to another use: the program, the data and the board. Nothing of that is set up today.

What there is, and where it lies:

| What | On the board today | Readable as |
|---|---|---|
| The server program | `/opt/cardiosimulator-server`: among its files `RobotServer.dll` and `RobotServer.pdb` | C# close to the source: a decompiler reads the `.dll`, and the `.pdb` adds local names and source paths |
| Rhythms | in the server's memory; as files only if someone has put `.dat` files into `pathologies/` | plain files; what is in memory is gone at power-off |
| The classroom's Wi-Fi password | on the eMMC, if the device joins that network (B8) | plain text for `root` |
| The board | — | any Linux can be written to the eMMC and started |

The ways in, easiest first:

1. A login over SSH or on a console, with a password that is known, guessed or the image's own.
2. The debug serial port: a login prompt, and before it U-Boot's prompt, from which Linux can be started with a root
   shell and no password.
3. Another system started on the board. From a card, if the board has a slot: this processor family tries a card
   before the eMMC. Or over USB in the processor's boot mode (FEL): there, as U-Boot's documentation describes it,
   a PC can read and write the processor's memory and start code in it. Either way reaches the whole eMMC. Where
   the slot, the pin for that mode and the serial port are on this module is question Q10.
4. The eMMC chip, taken off the module.

Three levels answer them. Which one is wanted is decision D6.

**Level 1: shut what stands open.** Small. For every device that leaves the house; the commands go into
`provision.sh` (B11).

- Accounts: none with a usable password. `sudo awk -F: '$2 !~ /^[!*]/ {print $1}' /etc/shadow` must print nothing.
- SSH: switched off, or with a key only (`PasswordAuthentication no`), the key kept by the company. Which of the
  two is the decision B11 names. `sudo sshd -T | grep -i -e passwordauth -e permitroot` shows what is in force.
- Consoles: `systemctl list-units 'serial-getty@*' 'getty@*'` lists the logins the image opens. Mask those on the
  serial port and on the USB socket (`ttyGS0`, if the image has one).
- Open ports: `sudo ss -tulpn` shows the server's port and what B8 set up, and nothing else.
- U-Boot's prompt stays open: closing it needs a U-Boot built to start without waiting for a key
  (`CONFIG_BOOTDELAY=-2`), and that means an image built with Armbian's build tools. Until then way 2 is there for
  whoever opens the case with a serial adapter.

Level 1 keeps out whoever tries passwords, over the network or on a console. U-Boot's prompt and ways 3 and 4 stay
open.

**Level 2: nothing on the board that is worth reading.** Medium, and most of it is in other plans.

- The server as one native program file without debug information:
  [server plan](2026-12-ecg-h618-robot-server.md), step R12. Its first part, no `.pdb` on the board, can be done
  today.
- The microcontroller's read protection: [firmware plan](2026-12-ecg-h618-firmware.md), step F9.
- No rhythm files. The Windows app sends each rhythm when it is needed and the server keeps it in memory, so
  `pathologies/` stays empty. Files there are a help for apps that cannot send rhythms yet; a device delivered with
  them hands them out as plain files.
- No password of the customer's network, where that can be had: with the device's own Wi-Fi network (B8) the only
  password on the board is the one printed on its label. Say so when Q8 is answered.
- The read-only root of B5 belongs here as well: nothing that passes through the device stays on it.

After level 2, ways 3 and 4 still give a copy of the eMMC, and the copy still runs on a second board of the same
kind. What it no longer gives is the program in a readable form, and the firmware that the second board would need.

**Level 3: the board starts only our system, and the eMMC cannot be read outside it.** Large, and only after
decision D6 and answer Q10.

- What it is: the processor checks the first boot stage against a key whose hash is burned into the chip; each
  stage checks the next (U-Boot the kernel, the kernel a read-only root, which fits B5); what has to be stored is
  encrypted with a key that only the checked system gets.
- What is known: U-Boot's tools build the signed first stage for Allwinner processors (`tools/sunxi_toc0.c`: RSA
  with 2048 bits, the chip holds a SHA-256 of the root key), and U-Boot builds an H618 board with its H616
  settings.
- What is not known: whether the module's maker supports it, whether anyone has done it on an H618, what the USB
  boot mode still allows afterwards, and where a key for the storage could lie so that only our system reaches it.
- What it costs: burning cannot be undone, and a board with a wrong hash is lost. From then on the image is built
  and signed by us, and every update too; a lost signing key ends all updates, a leaked one ends the protection.
  Armbian's build switches offer disk encryption and not this chain, as far as their documentation shows.
- Encryption alone is not level 3. Armbian can build an image whose encrypted root opens by itself
  (`CRYPTROOT_ENABLE=yes` with `CRYPTROOT_AUTOUNLOCK=yes`); the key file then has to lie on the same eMMC, outside
  the encrypted part. That stops a look at a copied root partition and nothing more.
- Order: the maker's documents (Q10), then one board that may be lost, then the decision with real numbers.

What no level stops, and where it belongs:

- The link. Rhythms cross it as plain numbers, although the apps keep them in encrypted packs
  (`Win/src/CardioSimulator.Core/Data/ContentCrypto.cs`), and the server does what any program on the network asks.
  Recording a rhythm needs no access to the device at all. Not in this set: overview, section 8.
- The Android and Mac apps send a zip of their pathology folder to whatever answers at the address, until steps A4
  and M3 of their plans.
- The microcontroller plays whatever arrives on its SPI pins: firmware plan, step F9.

Check, on a finished device and by someone who did not set it up: each way in is tried, and the result goes into
the record file of B1. For level 1: the image's standard passwords over SSH and on the serial port. For level 2: a
copy of the eMMC, taken on a test device, then `strings` and a decompiler on the server's file, and a search for
`.dat` files and for the Wi-Fi password.

## 6. Not in this plan

- The server's code: [server plan](2026-12-ecg-h618-robot-server.md).
- What the microcontroller does with the button and the battery: [firmware plan](2026-12-ecg-h618-firmware.md).
- The apps' address field and search: the app plans.
- A password or encryption for the link. B12 says what that leaves open.
- The NanoPi NEO Air of the first devices and of the manikins. Nothing here is installed on them.

## 7. Rules while working

- No branches: commit on `main` in `RobotServer`.
- Every command that changes a board goes into `deploy/` or the guide. A setting that exists only on one board is lost
  with it.
- The English and the Russian setup guide change together.
- A step is done when its check has been run on the board and the result is in the record file of B1.
