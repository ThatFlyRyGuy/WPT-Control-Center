# WPT Record Monitor: review and recommended work

For Kyle, and for the Claude instance working in `tlalabs/tla-record-monitor`.
Reviewed: v3.0.0, commit `fae9aec` (2026-12-19). Reviewed by reading every line of `server.js` and the
three pages, and by running demo mode and the mock devices. Nothing here was tested on the real kit.

## How to use this file

Kyle: drop this file into the repo next to `NEXT_VERSION.md` and tell Claude
"work through `KYLE_RECOMMENDATIONS.md` in order, one item at a time".

Claude: this is a work plan in the same form as `NEXT_VERSION.md`.

- `CLAUDE.md` still rules. Every safety rule there applies to every item here: no commands to real
  devices, the switcher side stays read-only, Format keeps every one of its checks, `config.json` is
  written only through `writeConfig()`, EDL files only through `LogFile`, nothing that can throw in
  the cut path, no npm dependencies beyond `atem-connection`, Windows command-prompt instructions.
- One item at a time, in the order given. Each item says why, what to change, where, and when it
  is done. After each: `node --check server.js`, demo mode, the mocks, look at the pages.
- Where an item says **real-kit check**, add that check to `REAL_KIT_CHECKS.md`. Do not mark the
  item done on mock evidence alone.
- If an item conflicts with something the user has asked for since, the user wins. Ask.

Line numbers refer to `server.js` at `fae9aec`.

## What is already good (keep it)

- The Format chain: PIN, typed FORMAT, second confirm, live recheck on the deck, load check with
  acknowledged warnings, `allowFormat`, names read back from the deck. Do not loosen any of it.
- `LogFile` and the cut path: a failed write waits in memory and never throws.
- `writeConfig()`: atomic write, backup, outside-edit detection, retry.
- Settings merge with conflict detection between two screens.
- The HyperDeck FIFO that never drops a user command.
- Names are refused when they do not fit, never cut short.
- Mocks, demo mode, `check-edl.js` and `replay-tally.js`. This is why the review could be done at all.

---

## Part 1. Protect the control endpoints

These are small changes with the highest value. Do them first.

### 1.1 Refuse POSTs that do not come from the monitor's own pages

**Why.** No POST checks where it came from. `readBody()` parses any body whatever its content type,
and the pages send plain `fetch(url, { method: 'POST', body })`. So any web page open in a browser
on the show network can send `{"action":"stop","targets":[{"id":"hd01"}, …]}` to
`http://<engineering-pc>:3000/api/cmd` without the user seeing anything. Device IDs are guessable
(`hd01` … `hd16`). The PIN cookie is `SameSite=Strict`, so Settings and Format are covered when a PIN
is set, but Record, Stop, Arm, Bypass, Rename, Label, Map, Show and EDL start/stop are not.

**Change.**
- In the `http.createServer` handler, before `readBody()`: for every POST, if an `Origin` header is
  present and its host is not the request's `Host`, answer 403. If `Sec-Fetch-Site` is present and is
  `cross-site`, answer 403.
- Require `Content-Type: application/json` on POSTs (415 otherwise). Update the `post()` helper in
  all three pages, and every bare `fetch(…, { method: 'POST' … })` in them, to send it.
  A cross-site page then needs a preflight, which the server never answers.
- Add `X-Content-Type-Options: nosniff` and `Content-Security-Policy: frame-ancestors 'none'` to
  `page()`.

**Done when.** `curl -X POST -H "Origin: http://example.com" …/api/cmd` gets 403; a POST with no
content type gets 415; every button on all three pages still works in demo mode and against the
mocks; `tools/replay-tally.js` and the mocks are unaffected (they do not POST to the monitor).

### 1.2 An action log on disk, with who did it

**Why.** `log()` (line 151) only prints to the console window. After a show there is no record of
who pressed Stop, when a deck dropped offline, or when a drive was formatted. The Control page's
command log lives in one browser and is gone on reload.

**Change.**
- Write every `log()` line to `logs/monitor_<yyyy-mm-dd>.log` next to the config as well. Use the
  same never-throw pattern as `LogFile` (queue in memory, retry, never in the cut path). Not in
  demo mode.
- For `/api/cmd`, `/api/arm`, `/api/bypass`, `/api/edl`, format and settings saves, include the
  caller's address (`req.socket.remoteAddress`).
- Log alarm transitions: when a device's level becomes `alarm` or `warn`, and when it clears, with
  the issue text. Today a deck that drops for six seconds leaves no trace unless someone was looking.
- `GET /api/log?n=200` returns the last lines; the Control page's log panel reads from it so every
  screen shows the same history.

**Done when.** After a mock session with a record, a `deck 1 drop`, a stop and a format, the log
file tells the whole story with times and addresses, and a second browser shows the same lines.

### 1.3 Make Stop harder to hit by accident during a show

**Why.** Stop on sixteen recording decks is one click plus one native `confirm()` whose default
button is OK. It sits 8 px from Record.

**Change.** While the show is Armed, Stop and Stop + EDL open an in-page dialog (same style as
`#dFormat`) that lists what stops and what keeps recording (the wording in `$('bEnd').onclick` is
already right), with the confirm button disabled for one second. Add a Settings switch
`pinForStop` (default off): when on, Stop on a recording device needs the PIN like Format does.
Record never needs anything.

**Done when.** Enter on the keyboard cannot stop a show; with `pinForStop` on, `/api/cmd` with
`action: "stop"` answers `{ pin: true }` without an unlocked session.

### 1.4 Nudge for a PIN

**Why.** With no PIN, anyone who can open the pages can change settings, read the TASCAM password
and format media. The page says so, but only in the PIN section at the bottom of Settings.

**Change.** When `allowFormat` is on and no PIN is set, show a one-line notice on the Control and
Settings pages with a "Set a PIN" link. Dismissing it is remembered in `runtime-state.json`.

---

## Part 2. See more of what can go wrong with a recording

The monitor knows whether each deck says REC and how much room is left. It does not yet know
whether the deck is recording a picture, in the right format, with timecode that agrees.

### 2.1 Video input present, and its format

**Why.** The monitor does not read whether a deck has a valid input. Before rolling, a deck with no
picture looks exactly like one with a picture. What a HyperDeck Studio HD Plus does when the input
is missing or drops mid-record (refuse, stop, or carry on) should be known and shown, not assumed.

**Change.** `transport info` (already polled 4 times a second, line 636) reports `video format` and,
on current firmware, `input video format`. Keep both in the device state. Add an issue `NO VIDEO
INPUT` (alarm level while recording, warn while stopped) when the deck reports no input, and show
the format on the tile. Warn when the decks do not all report the same format.

**Real-kit check.** Take a `--debug` style capture of `transport info` from one HyperDeck Studio HD
Plus with and without an SDI input, to settle the exact field names and values before relying on
them. Update the mock deck to match.

### 2.2 Deck configuration check

**Why.** Sixteen decks must all record the same codec with the same audio and timecode source. One
deck left on H.264 or on internal timecode is not visible anywhere today.

**Change.** Query `configuration` at connect and on the slow poll. Keep `file format`, `audio
input`, `timecode input` and `record prefix`. In Settings, a "House setting" line per field (blank =
no check). Flag any deck that differs from the house setting, or from the majority when none is set.
Read-only: never write a configuration other than the record prefix the user asked for.

Showing the record prefix read from the deck also fixes a quiet problem: the Clip name column shows
what the monitor last sent (`runtime.prefix`), not what the deck has. A deck renamed from its front
panel, or swapped for a spare, shows the wrong thing.

### 2.3 Timecode agreement

**Why.** Every deck's timecode is already read. Nothing compares them. A deck free-running on its
own clock is a multicam sync problem found in the edit.

**Change.** In `snapshot()`, compare each recording deck's timecode (`tcAt()`) with the line TC
deck's. Issue `TC OFF BY n FRAMES` (warn) past a threshold in Settings (default 2 frames, to allow
for poll timing). Skip decks that are offline or counting on.

### 2.4 Proof of recording: a record report per day

**Why.** At wrap, the person who offloads needs to know what should be on each drive. Today that is
memory and the deck front panels.

**Change.** At Stop (and at shutdown), query each HyperDeck's clip list and write
`reports/<show>_<date>.csv` and `.json` next to the config: device, drive ID, volume name, load,
clip names, first start TC, last end TC, total duration, room left at stop, alarms during the
recording (from 1.2). Add a "Record report" download next to the EDL files on the Control page.
This file is also what an Airtable push would send (Part 6).

**Real-kit check.** The clip list command and reply on the Studio HD Plus (`clips get` on current
firmware), with a drive holding more than 100 clips.

### 2.5 Elapsed time, and when the media runs out

**Change.** On each tile: time recorded since Record, and a thin bar for room left. In the banner
when all is well: `ALL 16 RECORDING · least room HD 12, 2h 41m (until 23:40)`. The clock time matters
more than the duration when planning a drive change.

### 2.6 Alarms that reach someone who is not looking at the page

**Why.** The alarm is a colour and a browser beep. If the page is not on a screen someone is
watching, nothing happens.

**Change.**
- `GET /api/health`: a small, stable summary (`armed`, `recording`, `total`, `alarms[]`, `warns[]`,
  `edl.active`, `leastRemainingSec`). Companion, a Stream Deck button or any uptime checker can poll
  it. `/api/state` stays as it is; it is too large and too changeable to be a contract.
- Optional `alarmWebhook` URL in Settings: one POST when an alarm starts and one when it clears,
  with a timeout, never awaited by device code, failures logged once. This is the hook for Slack, an
  Airtable automation or a tally light.

---

## Part 3. Workflow

### 3.1 A pre-roll check

**Why.** Before Rec + EDL the operator checks a dozen things by eye across two pages.

**Change.** A "Ready to roll" strip at the top of the Control page, green when all of these hold,
otherwise a short list of what does not:
every device online and stopped · drives all from one load · room left above a threshold · clip
names applied and matching the show name · video input present (2.1) · configuration agrees (2.2) ·
timecode agrees (2.3) · switcher online and every ISO deck mapped · armed.
Rec + EDL with open items shows the list and asks once. It never blocks.

### 3.2 Loads: match the number of drive sets the show carries

**Why.** The Format dialog offers "the next load" as `lastLoad % 9 + 1` (`$('bFormat').onclick` in
`control.html`). WPT carries two sets of drives, Load 1 and Load 2, and alternates. After formatting
Load 2 the dialog proposes Load 3, which does not exist, and the operator must remember to step it
back to 1.

**Change.** A `drives.loads` setting (1 to 9, default 9, WPT sets 2). The next load wraps at that
number, the + and − buttons wrap at it, and `validate()` checks templates at the highest load in
use rather than always Load 9.

### 3.3 A record day

**Why.** The show name is one text field used for clip names and EDL file names. There is no day.
Clip names from day 3 and day 4 differ only by the deck's own clip counter.

**Change.** Add a day label next to the show name (free text, for example `D11`). New tokens `{day}`
and `{label}` (the deck's source label) and `{load}` in the clip name template, and `{day}` in EDL
file names. Remember the clip name template in `config.json`: today it is typed into `#nameTpl`
each time and resets to `{show}_{deck}` on reload. A "New day" button sets the day, re-applies clip
names, and clears the per-day report. Part 6 fills these from Airtable when that is set up.

### 3.4 Bypass that cannot be forgotten

**Why.** A bypassed deck stays bypassed across days with no note. The count of bypassed devices
shows in the banner only in the all-OK state (`render()` in `index.html`); in the warn and alarm
states it is hidden.

**Change.** Show the bypassed count in every banner state. Let a bypass carry a short note shown on
the tile ("spare, no drive"). At "New day" (3.3), list bypassed devices and ask whether to keep them.

### 3.5 Bulk edits in Settings

**Change.** "+ HyperDecks…" adds N decks from a first address and a first drive ID. "Change
addresses…" rewrites a selected group from a new first address. The example config uses
`192.168.10.x`; the WPT production network is `172.16.20.x`, so every deck is retyped by hand today,
and decks 17 to 22 will be too.

---

## Part 4. Layout

Screenshots of v3.0 and of the WPT-themed build are in `docs/screenshots/` of the WPT repo.

### 4.1 Monitor: update in place, do not rebuild

**Why.** `render()` in `index.html` sets `$('main').innerHTML` on every message, four times a
second. The Bypass button is replaced under the pointer, hover flickers, text cannot be selected,
and a click that lands between two rebuilds is lost. `control.html` already does this properly.

**Change.** Build the tiles once per device list (key = the device IDs and groups), then patch text
and classes, as `buildRows()` / `updateRows()` do.

### 4.2 Monitor: the device name must never be cut

**Why.** On a narrow screen a stopped deck's tile shows `HD…` next to a `STOPPED` badge: the name is
ellipsised exactly when the deck is in alarm (see the phone screenshot). `.name .nt` has
`text-overflow: ellipsis` and the badge does not shrink.

**Change.** Let the badge wrap under the name below about 190 px of tile width, or shorten the badge
text (`STOP`, `OFF`). The name gets `flex: none`.

### 4.3 Monitor: put what the operator needs on the tile

**Why.** Each tile spends a line on the deck's IP address. Nobody needs that during a show.

**Change.** That line becomes: clip name (record prefix) and load. The IP moves to the tile's
tooltip and stays in Settings. Give the source label more weight (it is what tells you which camera
is in trouble).

### 4.4 Monitor: a wall mode

**Why.** At 1920×1080 the sixteen tiles use the top half of the screen and the bottom half is
empty. On the 50 inch wall the text is small from across the room.

**Change.** `/?wall`: tiles scale to fill the screen (grid rows in `fr`, type sized with `clamp()`
and viewport units), the header shows only title, clock and summary, and Sound / Armed / the tabs
are hidden so a stray click on the wall PC cannot disarm the show.

### 4.5 Monitor: Bypass on touch screens

**Why.** `.bypass-btn` is shown only on `:hover`. On a tablet it cannot be reached. (The WPT theme
shows it when the device has no hover; that is a patch, not the fix.)

**Change.** A small menu button on each tile (Bypass / Restore, later the note from 3.4).

### 4.6 Control: separate running the show from setting it up

**Why.** The devices table mixes live operation (state, timecode, room left) with setup (rename
pencil, source label, switcher mapping). Ten rows show the placeholder `e.g. PGM DIRTY`, which reads
as data. A mapping dropdown changed by accident mid-show changes the EDL.

**Change.** A Setup toggle in the Devices header, off by default once every ISO deck is mapped.
Off: label and mapping show as plain text and the pencil is hidden. On: as today. Show the
placeholder only in a focused field. While the EDL is logging, changing a mapping asks first (a
rename already does).

### 4.7 Control: the transport buttons

**Why.** Four transport buttons in a row look alike: Rec + EDL, Stop + EDL, Record, Stop. With
nothing selected they are grey with no hint why.

**Change.** Rec + EDL and Stop + EDL become the primary pair (larger, left). Record and Stop go in a
quieter "Selected only" group. Disabled buttons get a title: "Select devices first". Add keyboard
shortcuts for select all / none only, never for transport.

### 4.8 Format dialog: show the warning, hide the noise

**Why.** With all devices selected during a show, the dialog lists thirteen rows of "recording —
skipped" under a summary box that already names them, and the load check box (`#fmtCheck`, with the
tick box that must be ticked) is pushed below the fold of the dialog. The operator has to scroll to
find out why Format is grey.

**Change.** Do not list skipped devices one per row; the `#fmtBlock` summary is enough. Move
`#fmtCheck` above `#fmtRows`. Next to the Format button show the count: "Erases 3 drives". When the
button is disabled, say why in one line beside it.

### 4.9 Replace native `confirm()` and `alert()`

**Why.** There are 15 `confirm()` calls and one `alert()` across the pages. A native dialog blocks
the page's script, so the live status behind it freezes while it is open: the operator confirms a
Stop against a picture that may be seconds old. They also cannot be styled, and Enter accepts.

**Change.** One shared in-page `ask()` built on `<dialog>` (the pages already have `askPin()` as a
model), returning a promise. Live updates keep running behind it.

### 4.10 Settings: find things faster

**Change.** A row of section links under the header (Devices, Show, Switcher, Drive names, Alarms,
Advanced, PIN, Profiles). Collapse the Devices table to its first rows with "Show all 18" once there
are more than eight. Keep the save bar.

### 4.11 Tell program tally and record apart

**Why.** REC is red and the program mark on a tile is red. On a wall of sixteen red badges the one
tile that is on program differs by a 4 px line and a small chip.

**Change.** Give the program tile a filled `PGM` chip beside the name and a full border, and keep
red for REC only on the badge.

---

## Part 5. Code health

### 5.1 Tests that run with one command

**Why.** There is no automated test. Every change is checked by hand against mocks, and the app's
whole value is not failing on show day.

**Change.** `npm test` with Node's built-in `node:test` (no dependency):
- unit tests for the pure parts: `tcToFrames` / `framesToTc` (drop and non-drop, across midnight),
  `nameProblem`, `tplPattern` / `loadOf`, `validate`, `flatSettings` / `mergeSettings`, `formatPlan`,
  `clipName`;
- one end-to-end script that starts `tools/mock-devices.js` and the server on 127.0.0.1 with a
  scratch config, then records, drops a deck, stops, formats with a load-check warning, runs 3,000
  fast cuts and checks the result with `tools/check-edl.js`.

To make the pure parts importable, move them to `lib/` (see 5.2) or export them when
`require.main !== module`.

### 5.2 Split `server.js` along the lines it already has

**Why.** One file of 2,979 lines with one-letter names (`T`, `b`, `c`, `s`, `f`) is hard to review
and hard to test. The header comments in `CLAUDE.md` already describe the modules.

**Change.** Plain CommonJS files, no build step, same `node server.js`:
`lib/timecode.js`, `lib/names.js`, `lib/settings.js`, `lib/logfile.js`, `lib/edl.js`,
`devices/hyperdeck.js`, `devices/tascam.js`, `devices/reaper.js`, `switchers/*.js`, `lib/http.js`.
Start with the pure ones that 5.1 needs. Move code without changing it, one module per commit, and
run 5.1 after each.

### 5.3 CI, including Windows

**Why.** The `.lnk` writer and the start-up path are "not yet tried on Windows" (`CLAUDE.md`). A
Windows runner can try them on every push.

**Change.** A GitHub Actions workflow on `windows-latest` and `ubuntu-latest`: `node --check
server.js`, `npm test`, and on Windows `node server.js --shortcut` into a temp profile followed by a
PowerShell step that opens the `.lnk` with `WScript.Shell` and checks its target and arguments.
That closes one open real-kit item without the kit.

### 5.4 Shared front-end files

**Why.** The three pages each carry their own copy of the colour variables, the header, the tabs,
`esc()`, `post()`, `$`, `fmtRem()` and the PIN dialog. A change to any of them is made three times.

**Change.** Serve a small static folder (the WPT build adds `asset()` and `public/assets/` for its
theme; take that route as is) and move the shared CSS and helpers there. A theme then is one file.

### 5.5 Say so when a request is wrong

- `readBody()` answers `{}` for invalid JSON and for a body over the size limit. Answer 400 / 413
  so a broken client is visible.
- `runCommand()` drops targets it cannot find (`.filter(x => x.d)`). Report them in `results` as
  `ok: false, msg: 'no such device'`.
- `/api/arm`, `/api/bypass` and `/api/show` answer `{}` whatever happens. Return the new state.

### 5.6 Releases

**Change.** A `tools/release.js` that sets the version in the three places, checks the working tree
is clean, runs the tests and builds the zip with `node_modules`. A `CHANGELOG.md`. Show the build
date and commit under Settings → Advanced → Version, so "which build is on the Engineering PC" has
an answer.

### 5.7 Smaller notes

- HyperDeck media is polled every `max(2000, poll × 8)` ms (line 637) and ignores the Slow poll
  setting, which the page describes as TASCAM and REAPER only. Either say so on the page or use the
  setting.
- `HyperDeck.do('record')` sets the state to REC as soon as the deck answers 200. The next poll
  corrects it, but the result line says "recording" before the deck has confirmed it. Wait for the
  next `transport info` (as Format already does) before answering.
- The HyperDeck protocol can push transport and slot changes (`notify:`), which would catch a pulled
  drive or a front-panel Stop faster than a poll. Worth a look after 2.1, with a real-kit capture.
- The pages are plain HTTP, so the PIN crosses the network in clear. Acceptable on a closed show
  network; say so in the README rather than leave it implied.

---

## Part 6. Hooks for Airtable

WPT keeps its record days, tape loads and offload status in Airtable (Engineering base). The plan
for joining the two is in `AIRTABLE_INTEGRATION.md` in the WPT repo. What it needs from the monitor:

1. **Stay optional and stay out of the way.** Everything in one module (`lib/airtable.js`), off
   unless configured, every call with a timeout, never awaited by device or EDL code, every failure
   logged once and shown as a small "Airtable: not reachable" note. The monitor must run a whole
   show with no internet.
2. **The token is not a setting.** A personal access token read from a file next to the config
   (`airtable-token.txt`, git-ignored) or an environment variable. Never in `config.json`, never in
   profiles or exported settings, never sent to the pages.
3. **Read: today's record day.** Show, day, record plan, tape load and offload status for today,
   and the tape list for the plan. Used for the show name and day (3.3), the source labels, and the
   expected load (3.2).
4. **Read: the offload interlock.** In `formatPlan()`, one more warning of the same kind as the
   others: "Airtable: Load 2 was recorded on Day 11 and is not marked Offloaded". It must be
   acknowledged like the others; it never blocks. If Airtable cannot be reached, the warning says
   that instead.
5. **Write: status.** A heartbeat row (state, last update, problem) and the day's record report
   (2.4). The monitor never sets a record day to `Ready to offload` on its own: that status emails
   the DIT. If it is ever offered, it is a button with its own confirm that says so.
6. **A mock.** `tools/mock-devices.js` gains a mock Airtable on 127.0.0.1 that serves the three
   tables and records writes. Tests never touch the real base.

Items 2.4, 3.2, 3.3 and 2.6 are worth doing with or without Airtable, and are what make it easy.

---

## Part 7. The WPT theme

The WPT repo has a themed build of v3.0.0. The whole change is:

- `public/assets/wpt.css`: colours, fonts and header, loaded after each page's own styles;
- `public/assets/`: the WPT logo (SVG) and bundled Poppins and JetBrains Mono (OFL, so the pages
  look the same with no internet);
- three small edits per page: the stylesheet link, the logo in the header, and class names in place
  of inline button colours on the Control page;
- `asset()` in `server.js`: a read-only route for that one folder, by file type.

Nothing in behaviour changed. To carry it upstream, take `asset()` and the folder as they are, and
add `theme` to Settings (`default` | `wpt`), which decides whether the pages link `wpt.css`. Then
there is one codebase and the WPT copy is a setting, not a fork. Item 5.4 builds on the same route.

One thing learned doing it: Poppins' digit 1 reads like a capital I, so `HD 11` and `DCK11_LOAD1`
are easy to misread. The theme uses Poppins for the title, tabs, headings and buttons only, and a
plain face for device names, drive names, addresses and help text.

---

## Suggested order

| Release | Items | What the user gets |
|---|---|---|
| 3.1 | 1.1, 1.2, 1.3, 1.4, 4.2, 4.8, 3.2, 5.5 | Safer controls, a log of what happened, the Format dialog fixed, loads that match the drive sets |
| 3.2 | 2.1, 2.2, 2.3, 2.5, 3.1, 4.1, 4.3, 4.9 | The monitor sees input, format and timecode problems; pre-roll check; calmer monitor page |
| 3.3 | 5.1, 5.2 (pure modules), 5.3, 5.4, Part 7 | Tests and CI; the WPT theme as a setting |
| 3.4 | 2.4, 2.6, 3.3, 3.4, 4.4, 4.6, 4.7 | Record report, health endpoint and alarm hook, record day, wall mode |
| 4.0 | Part 6, 3.5, 4.5, 4.10, 4.11, 5.6 | Airtable, and the rest |

The real-kit checks already open in `REAL_KIT_CHECKS.md` come before any of this on the calendar:
everything in v3 is still proven only against mocks.
