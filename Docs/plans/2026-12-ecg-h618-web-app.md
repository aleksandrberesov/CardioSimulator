# Plan: Web app and the ECG device's new board

**Created:** 2026-12-18
**Status:** NOT STARTED; waits for decision D5
**Part:** `Web\` (React and TypeScript with Vite, branch `main`; last commit 2026-08-21)
**Set:** one of the plans listed in the [overview](2026-12-ecg-h618-overview.md). It can be done without the others: where
the app meets the device, the agreement is repeated in section 3.

Paths are relative to the `CardioSimulator\` folder. Line numbers are those of 2026-12-18. Sizes compare the steps with
each other: S small, M medium, L large.

---

## 1. Why, and whether

The ECG device has a new board, and its server follows the protocol of the Windows app. The question for the web app
is not what the new board changes. It is whether the web app is meant to drive the device at all: reading its code
shows that it never has.

That is decision D5 of the overview. The recommendation there is to leave the web app as it is until the customer asks
for it. This plan is what "yes" would take.

## 2. Where things stand

| Topic | Today |
|---|---|
| Network code of the page | `Web/src/network/NetworkContext.tsx`: `connect`, with `ws://localhost:9001` as its default (:57); `start` and `stop` (:66-72); `upload`. A worker, `networkWorker.ts`, owns the WebSocket |
| Who uses it | No component calls `connect()`. `LeadCell.tsx` and `LeadsGrid.tsx` read the status and the points. So the page never opens a connection |
| What the page sends | `start` and `stop` with no `id` and no rhythm. The Robot Server answers such a `start` with `bad_data` |
| What the page expects | `points` coming from the server, to draw them (`handlePoints`, :22). The Robot Server never sends `points` |
| The bridge | A browser cannot open a TCP connection, so `Web/bridge.js` forwards a WebSocket on port 9001 to TCP `localhost:9000`; both are fixed in the file. It does not start: `node bridge.js` ends with "require is not defined in ES module scope", because `package.json` says `"type": "module"`; and its package `ws` is not among the dependencies |
| Replies through the bridge | The bridge would pass the device's lines on as binary frames. The worker reads text frames only and hands binary ones on unread (`networkWorker.ts:42`-47, :71) |
| Deployment | A static site in Docker (`Dockerfile`, `nginx.conf`). The bridge is not part of it |
| `README.md` | The template's text; nothing about a device |

In short: the web app was made to show a stream of points from some source. It was never connected to the Robot
Server, and as it stands it cannot be.

## 3. Agreements with the other parts

The same texts are in the [overview](2026-12-ecg-h618-overview.md), section 4.

**C1. `ecg` in replies (server to app).** A JSON reply of the server to `query`, `rhythm`, `start` or `probe` may carry
`"ecg"`: `ok` (the microcontroller asks for data and gets it), `silent` (no request for 2 s or more), `missing` (the
server cannot open the SPI device or the request line), `simulated` (a server without a board). No field or an unknown
value: the app shows nothing.

**C3. Address of the device.** The server listens on TCP port 5001. On a shared network the device announces the name
`cardio-ecg-XXXX.local`, XXXX being the last four hex digits of its Wi-Fi address.

**The protocol itself** is `Win/docs/tcp-protocol.md`: lines of JSON over TCP. The server answers every `query`,
`rhythm` and `start` with one line, `{"type":"ack","id":…,"status":"ok"|"no_data"|"bad_data"}`, and sends nothing for
`time` and `stop`.

## 4. Order of work

| Step | What | Size | Needs | Done when |
|---|---|---|---|---|
| Web1 | A bridge that starts and can be pointed at a device | S | — | `npm run bridge` runs; a line typed into a WebSocket client reaches the server and its reply comes back as text |
| Web2 | A place in the page to connect | S | Web1 | the user can connect and disconnect, and sees the state |
| Web3 | Send rhythms the way the server takes them | L | Web2 | a rhythm selected in the page plays on the device |
| Web4 | Show the state of the ECG output and "the device does not have this rhythm" | S | Web2 | both texts appear when the server reports them |
| Web5 | README | S | Web1 | a new developer can start the page, the bridge and a stand-in server from it |

All of it after decision D5. Web1 alone is a repair and harms nothing if done earlier.

## 5. Steps in detail

### Web1. A bridge that starts and can be pointed at a device

- `bridge.js` becomes an ES module (`import`), or is renamed `bridge.cjs`. `ws` goes into `devDependencies`. A script
  `"bridge"` in `package.json`.
- The target comes from the command line or the environment (`ECG_HOST`, `ECG_PORT`), with `127.0.0.1` and 5001 as
  the defaults. A `.local` name works where the PC resolves it.
- The bridge listens on `127.0.0.1` only. Today's call would listen on every network interface of the PC, and then
  anyone in the network could command the device through it.
- From the device to the page: complete lines as text frames. From the page to the device: as today.
- Check: the Robot Server on the same PC (`dotnet run -- --sim` in `RobotServer\`), and any WebSocket client.

### Web2. A place in the page to connect

- A small panel: the bridge's address (default `ws://localhost:9001`), connect and disconnect, the state. The state
  values exist (`TcpConnectionState` in `Web/src/domain/models`).
- The page is served as a static site, also from another computer. The bridge then has to run on the computer with the
  browser, or the address has to name the computer where it runs; say which in the panel's hint.

### Web3. Send rhythms the way the server takes them

- `Web/src/network/Protocol.ts` learns `time`, `query` and `rhythm`, and `start` gets its `params`. Every message gets
  an `id`.
- The conversation of `Win/docs/tcp-protocol.md` §2 to §7: `time` first; `query` on connect and on every selection;
  `rhythm` with every lead on `no_data`; `start` on the start button; `stop`.
- The page needs the rhythm's raw samples, the integers of the `.dat` file, and the hash of §6, the very one Windows
  computes. Find first where the page gets its rhythms today and whether the raw values survive.
- What becomes of the points the page waits for (`handlePoints`) is part of decision D5: the Robot Server sends none.
- Tests: the encoding of the messages, and the hash against one rhythm from the Windows app. The project has no test
  runner yet; adding one is part of this step.

### Web4. Show the state of the ECG output

- The worker already hands every decoded line to the page (`networkWorker.ts:59`). The page reads `ecg` from any
  reply and `no_data` from the reply to its `start`.
- Texts as in the other apps: "Connected. The device's ECG board is not asking for data.", "Connected. The device
  cannot reach its ECG board.", "Connected to a server without an ECG board.", "The device does not have this rhythm."

### Web5. README

- What the page is; `npm run dev`; what the bridge is for and how to start it; how to try it against the Robot Server
  in `--sim` mode.

## 6. Not in this plan

- A WebSocket port in the Robot Server itself. It would make the bridge unnecessary, and it is a change to the
  server; raise it with decision D5 if the web app is to be used with devices in earnest.
- The server and the board: their own plans.

## 7. Rules while working

- No branches: commit on `main` in `Web`.
