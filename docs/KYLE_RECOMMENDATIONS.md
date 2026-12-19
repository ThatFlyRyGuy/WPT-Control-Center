# Record Monitor: review and recommended work

For Kyle, and for the Claude instance working in `tlalabs/tla-record-monitor`.

Reviewed: v3.0.0 at commit `3693b07` (2026-12-19, "v3 item 6": ISO decks at a cut, and the timecode
check). An earlier pass covered `fae9aec`; everything below was checked again against `3693b07`.

How it was reviewed: every line of `server.js` and the three pages read; demo mode and the mock
devices run; the pages driven in a headless browser. Findings marked **Measured** were reproduced on
the unmodified `3693b07` and say how. Nothing here was tested on real hardware.

Nothing in this file is specific to one show. Examples use made-up names and addresses.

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

Line numbers refer to `server.js` at `3693b07`.

Items marked **(reference)** have a working version in a fork kept by one production: the
`record-monitor/` folder of `github.com/ThatFlyRyGuy/WPT-Control-Center`, which is `3693b07` plus
these changes and a theme. It was tested in demo mode and against the mocks only. Read it for ideas;
do not merge it blind.

## What is already good (keep it)

- The Format chain: PIN, typed FORMAT, second confirm, live recheck on the deck, load check with
  acknowledged warnings, `allowFormat`, names read back from the deck. Do not loosen any of it.
- `LogFile` and the cut path: a failed write waits in memory and never throws.
- `writeConfig()`: atomic write, backup, outside-edit detection, retry.
- Settings merge with conflict detection between two screens.
- The HyperDeck FIFO that never drops a user command.
- Names are refused when they do not fit, never cut short.
- Item 6: a deck that is stopped or off the network at a cut is now a named gap in the .edl, never
  a reel with the wrong timecode; counting on is marked in both files and checked when the deck is
  back; logging waits for decks still connecting. This is the right behaviour and it is well marked.
- Mocks, demo mode, `check-edl.js` and `replay-tally.js`. This is why the review could be done at all.

---

## Part 1. Item 6: the timecode check and the ISO deck states

The newest code, so reviewed first. 1.1 is a bug. The rest are gaps.

### 1.1 The timecode check logs "matches again" when it has only stopped checking

**Measured.** Mocks, `tools/mock-config.json`, line TC from HD 01, both decks recording, logging on.
`MOCKTC 12:00:00:00` to HD 02's port: the tile shows `TC +00:59:54:10 vs HD 01` and the log gets the
`-- TC CHECK` line. Correct. Then, with HD 02 still an hour out:

- Stop HD 02 → `HD 02's timecode matches HD 01 (line TC) again.`
- Record HD 02 again (flagged again, correct), then stop HD 01, the line TC deck →
  `HD 02's timecode matches HD 01 (line TC) again.`

Neither is true. The deck never matched. By the same code path (read, not run), the line is also
written when the flagged deck drops off the network and when the check is switched off in Settings.

**Why.** In `tcCheck.run()` (from line 1983), `off == null` means two different things: "compared, and
within the margin" and "not compared this time" (`on` false, deck not `live()`, frame modes differ).
Both go through the branch that clears `_tcOff` and writes "matches again".

**Why it matters.** The .txt is what the edit reads afterwards. A false all-clear is worse than no
line: the assistant editor stops looking at a deck whose clips will not line up.

**Change.** Keep three outcomes apart: *matches*, *out*, *not checked*. Only a real comparison
within the margin writes "matches again". When a flagged deck stops being comparable, write what
happened: `HD 02 stopped recording while 00:59:54:10 ahead of HD 01: not checked since`, or
`HD 01 (line TC) stopped: the timecode check is off until it records again; HD 02 was 00:59:54:10
ahead when last compared`. Clear the tile issue in those cases, but keep the last known offset to
write at Stop ("still out when last compared").

**Done when.** The steps above produce no "matches again" line unless `MOCKTC` puts HD 02 back on
HD 01's timecode. `tools/check-edl.js` passes on the log.

### 1.2 The check does nothing, silently, with no line TC deck chosen

**Why.** `tcCheck.run()` needs `runtime.edlRef`. With "Line TC from: Computer time of day" (the default on a
fresh install) nothing is compared and no page says so; `tcCheck.info()` still answers `on: true`.
A user who never uses the EDL never gets the check.

**Change.** With no deck chosen, compare every recording deck with the majority reading instead.
Show the state of the check on the Control page in one line: `Timecode check: 15 decks agree` /
`off (Settings)` / `waiting: HD 01 not recording`.

### 1.3 When the reference deck is the odd one out, fifteen decks are blamed

**Why.** Every deck is compared with the line TC deck only. If that deck is the one on internal
timecode, every other tile turns amber and each says it is off against HD 01. The message points
at the wrong decks.

**Change.** When more than half of the compared decks are out by the same amount (within the
margin), flag the reference: `HD 01 (line TC) differs from the other 15 decks by …`. One tile, one
log line. This also covers 1.2.

### 1.4 The audio recorder is not in the check

**Why.** Line 1994 compares `type === 'hyperdeck'` only. The TASCAM reports timecode too (`noteTc`,
line 905), and picture against multitrack audio is the sync error that costs most in the edit.

**Change.** Include the TASCAM when it reports timecode, with its own margin if its reading lags
(measure it). Leave REAPER out unless its position is real timecode, and say so on the page.

**Real-kit check.** How far a DA-6400's reported timecode sits from the decks' on one generator.

### 1.5 Decks in different frame modes are skipped without a word

**Why.** `isDf(d._tc) === isDf(ref._tc)` must hold or the deck is not compared. One deck in drop
frame among non-drop decks is itself the fault, and today it is silently left out.

**Change.** An issue of its own: `TC DROP FRAME (HD 01 is non-drop)`, warn level, with a
`-- TC CHECK` line.

### 1.6 The margins are constants

`TC_CHECK_FRAMES = 10` (line 1983) and the 2 frames in `isoCheck()` are fixed, and
`NEXT_VERSION.md` already says the 10 is to be confirmed. Until the real-kit number is in, show the
largest difference seen during a recording on the Control page ("timecode spread: 3 frames") so the
right margin can be read off a real show, then make it a setting only if one value does not fit.

### 1.7 Two builds, one version number

**Why.** `fae9aec` and `3693b07` both say 3.0.0 on the pages, in the window title and in every .txt
header, and they write different EDL lines for the same show. On a show PC there is no way to tell
which is running, and an EDL cannot be traced to the code that wrote it.

**Change.** Bump the version for any change to what is written to the EDL files. Show a build id
(commit and date, written into a small file by the release step in 6.6) beside the version in
Settings → Advanced and in the .txt header.

---

## Part 2. Protect the control endpoints

Small changes with the highest value.

### 2.1 Refuse POSTs that do not come from the monitor's own pages (reference)

**Why.** No POST checks where it came from. `readBody()` (line 2817) parses any body whatever its
content type, and the pages send plain `fetch(url, { method: 'POST', body })`. So any web page open
in a browser on the show network can send `{"action":"stop","targets":[{"id":"hd01"}, …]}` to
`http://<monitor-pc>:3000/api/cmd` without the user seeing anything. Device IDs are guessable
(`hd01` … `hd16`). The PIN cookie is `SameSite=Strict`, so Settings and Format are covered when a PIN
is set, but Record, Stop, Arm, Bypass, Rename, Label, Map, Show and EDL start/stop are not.

**Change.**
- In the `http.createServer` handler, before `readBody()`: for every POST, if an `Origin` header is
  present and its host is not the request's `Host`, answer 403. If `Sec-Fetch-Site` is present and
  is neither `same-origin` nor `none`, answer 403. Log the refusal.
- Require `Content-Type: application/json` on POSTs (415 otherwise). Update the `post()` helper in
  all three pages, and every bare `fetch(…, { method: 'POST' … })` in them, to send it. A plain HTML
  form on another site cannot send that type.
- `page()` (line 2823): add `X-Content-Type-Options: nosniff`, and for Control and Settings
  `Content-Security-Policy: frame-ancestors 'self'`, so they cannot be drawn inside another page
  with something painted over the buttons. Leave the Monitor page frameable: people put it in
  dashboards.
- Scripts (curl, Companion, a helper) send neither header and keep working, as long as they send
  JSON. Say so in the README.

**Done when.** `curl -X POST -H "Content-Type: application/json" -H "Origin: http://example.com"
…/api/cmd` gets 403; a POST with no content type gets 415; every button on all three pages still
works in demo mode and against the mocks.

### 2.2 A log on disk, with who did it (reference)

**Why.** `log()` (line 151) only prints to the console window. After a show there is no record of
who pressed Stop, when a deck dropped offline, or when a drive was formatted. The Control page's
command log lives in one browser and is gone on reload. A bypass is not logged at all, and no line
says which screen a command came from.

**Change.**
- Write every `log()` line to `logs/monitor_<yyyy-mm-dd>.log` next to the config as well. Background
  appends, one at a time, and it must never throw: `log()` is called from the cut path. Not in demo
  mode. Check that no line can carry the TASCAM password, `--debug` traffic included.
- For commands, arm, bypass, EDL start and stop, format, renames, mapping and settings saves,
  include the caller's address (`req.socket.remoteAddress`; "this PC" for loopback).
- Log alarm changes: once a second, each device's level and issues against what they were. Group
  devices that change the same way in the same second into one line, and skip the first seconds
  after start. Today a deck that drops for six seconds leaves no trace unless someone was looking.
- `GET /api/log?n=100` returns the recent actions and alarm changes; the Control page shows them, so
  every screen sees the same history.

**Done when.** After a mock session with a record, a `deck 1 drop`, a stop and a format, the log
file tells the whole story with times and addresses, and a second browser shows the same lines.

### 2.3 Make Stop harder to hit by accident during a show

**Why.** Stop on sixteen recording decks is one click plus one native `confirm()` whose default
button is OK. It sits 8 px from Record.

**Change.** While the show is Armed, Stop and Stop + EDL open an in-page dialog (same style as
`#dFormat`) that lists what stops and what keeps recording (the wording in `$('bEnd').onclick` is
already right), with the confirm button disabled for one second. Add a Settings switch
`pinForStop` (default off): when on, Stop on a recording device needs the PIN like Format does.
Record never needs anything.

**Done when.** Enter on the keyboard cannot stop a show; with `pinForStop` on, `/api/cmd` with
`action: "stop"` answers `{ pin: true }` without an unlocked session.

### 2.4 Nudge for a PIN

**Why.** With no PIN, anyone who can open the pages can change settings, read the TASCAM password
and format media. The page says so, but only in the PIN section at the bottom of Settings.

**Change.** When `allowFormat` is on and no PIN is set, show a one-line notice on the Control and
Settings pages with a "Set a PIN" link. Dismissing it is remembered in `runtime-state.json`.

### 2.5 Survive a crash, and say so

**Why.** There is no `uncaughtException` or `unhandledRejection` handler, and nothing restarts the
process. The cut path is carefully wrapped, but one throw anywhere else (a timer, a socket handler
of a device type added later) ends the monitor mid-show. The decks keep recording, which is right,
but the alarms go quiet, the EDL stops, and `edl.rescue()` only runs on a clean shutdown. On restart
the EDL does not carry on: the user must notice and press Start, and gets a second pair of files.

**Change.**
- Handlers for both events that write the error and stack to the log file (2.2), run `edl.rescue()`
  and `logFile` flush synchronously, and exit with code 1. Never try to carry on in an unknown state.
- The shortcut (`--shortcut`) runs the server in a loop that restarts it after a non-zero exit, with
  a two-second pause and a visible line saying it restarted and why.
- Keep "EDL logging is on, to these files" in `runtime-state.json`. On start, if it was on less than
  a few minutes ago, carry on in the same files with a `-- RESTART` line giving the gap, as line TC
  dropouts are already marked. If it is older, ask on the Control page.
- README: what a dead monitor does and does not mean (recordings are unaffected), and what to do.

**Done when.** `taskkill /f` on the server mid-log, in the mock setup, leaves a log that continues
after the restart with the gap marked, and `check-edl.js` passes on it.

---

## Part 3. See more of what can go wrong with a recording

The monitor knows whether each deck says REC, how much room is left, and now whether the timecodes
agree. It does not yet know whether the deck is recording a picture, in the right format.

### 3.1 Video input present, and its format

**Why.** The monitor does not read whether a deck has a valid input. Before rolling, a deck with no
picture looks exactly like one with a picture. What a deck does when the input is missing or drops
mid-record (refuse, stop, or carry on) should be known and shown, not assumed.

**Change.** `transport info` (already polled 4 times a second) reports `video format` and, on
current firmware, `input video format`. Keep both in the device state. Add an issue `NO VIDEO
INPUT` (alarm level while recording, warn while stopped) when the deck reports no input, and show
the format on the tile. Warn when the decks do not all report the same format.

**Real-kit check.** A `--debug` capture of `transport info` from one deck with and without an SDI
input, to settle the exact field names and values before relying on them. Update the mock to match.

### 3.2 Deck configuration check

**Why.** Every deck must record the same codec with the same audio and timecode source. One deck
left on another codec or on internal timecode is not visible anywhere today. (The timecode check
catches the second only once the decks are rolling.)

**Change.** Query `configuration` at connect and on the slow poll. Keep `file format`, `audio
input`, `timecode input` and `record prefix`. In Settings, a "House setting" line per field (blank =
no check). Flag any deck that differs from the house setting, or from the majority when none is set.
Read-only: never write a configuration other than the record prefix the user asked for.

Showing the record prefix read from the deck also fixes a quiet problem: the Clip name column shows
what the monitor last sent (`runtime.prefix`), not what the deck has. A deck renamed from its front
panel, or swapped for a spare, shows the wrong thing.

### 3.3 Proof of recording: a record report per day

**Why.** At wrap, the person who offloads needs to know what should be on each drive. Today that is
memory and the deck front panels.

**Change.** At Stop (and at shutdown), query each deck's clip list and write
`reports/<show>_<date>.csv` and `.json` next to the config: device, drive ID, volume name, load,
clip names, first start TC, last end TC, total duration, room left at stop, alarms during the
recording (from 2.2), and from item 6 the gaps, counted-on cuts and timecode check lines per deck.
Add a "Record report" download next to the EDL files on the Control page.

**Real-kit check.** The clip list command and reply on the decks in use (`clips get` on current
firmware), with a drive holding more than 100 clips.

### 3.4 Elapsed time, and when the media runs out

**Change.** On each tile: time recorded since Record, and a thin bar for room left. In the banner
when all is well: `ALL 16 RECORDING · least room HD 12, 2h 41m (until 23:40)`. The clock time matters
more than the duration when planning a drive change.

### 3.5 Alarms that reach someone who is not looking at the page

**Why.** The alarm is a colour and a browser beep. If the page is not on a screen someone is
watching, nothing happens.

**Change.**
- `GET /api/health`: a small, stable summary (`armed`, `recording`, `total`, `alarms[]`, `warns[]`,
  `edl.active`, `leastRemainingSec`). Companion, a Stream Deck button or any uptime checker can poll
  it. `/api/state` stays as it is; it is too large and too changeable to be a contract.
- Optional `alarmWebhook` URL in Settings: one POST when an alarm starts and one when it clears,
  with a timeout, never awaited by device code, failures logged once. This is the hook for a chat
  channel, a tally light or a production database.

---

## Part 4. Workflow

### 4.1 A pre-roll check

**Why.** Before Rec + EDL the operator checks a dozen things by eye across two pages.

**Change.** A "Ready to roll" strip at the top of the Control page, green when all of these hold,
otherwise a short list of what does not:
every device online and stopped · drives all from one load · room left above a threshold · clip
names applied and matching the show name · video input present (3.1) · configuration agrees (3.2) ·
switcher online and every ISO deck mapped · a line TC deck chosen · armed.
Rec + EDL with open items shows the list and asks once. It never blocks.

### 4.2 Loads: match the number of drive sets the show carries (reference)

**Why.** The Format dialog offers "the next load" as `lastLoad % 9 + 1` (`$('bFormat').onclick` in
`control.html`), and `formatPlan()` accepts 1 to 9 (line 2873). Most shows carry two or three sets
of drives and rotate them. After formatting the last set, the dialog proposes a load that does not
exist, and the operator must remember to step it back to 1.

**Change.** A `drives.loads` setting (1 to 9, default 9). The next load wraps at that number, the
+ and − buttons wrap at it, `formatPlan()` refuses a higher load, and `validate()` checks templates
at the highest load in use rather than always Load 9.

### 4.3 A record day

**Why.** The show name is one text field used for clip names and EDL file names. There is no day.
Clip names from day 3 and day 4 differ only by the deck's own clip counter.

**Change.** Add a day label next to the show name (free text, for example `D03`). New tokens `{day}`,
`{label}` (the deck's source label) and `{load}` in the clip name template, and `{day}` in EDL
file names. Remember the clip name template in `config.json`: today it is typed into `#nameTpl`
each time and resets to `{show}_{deck}` on reload. A "New day" button sets the day, re-applies clip
names, and starts a new record report (3.3).

### 4.4 Bypass that cannot be forgotten (first half: reference)

**Why.** A bypassed deck stays bypassed across days with no note. The count of bypassed devices
shows in the banner only in the all-OK state (`render()` in `index.html`); in the warn and alarm
states it is hidden.

**Change.** Show the bypassed count, and the names when there are three or fewer, in every banner
state. Let a bypass carry a short note shown on the tile ("spare, no drive"). At "New day" (4.3),
list bypassed devices and ask whether to keep them.

### 4.5 Bulk edits in Settings

**Change.** "+ HyperDecks…" adds N decks from a first address and a first drive ID. "Change
addresses…" rewrites a selected group from a new first address. Moving the kit to a venue with
another address range means retyping every deck by hand today.

---

## Part 5. Layout

### 5.1 Monitor: update in place, do not rebuild (reference)

**Measured.** Demo mode, an alarm tile's background sampled every 100 ms for 3 s: one colour only.
The banner over the same 3 s: two colours. So the banner flashes and the alarm tiles never do,
although `.tile.alarm` has the `tflash` animation. The REC dot's pulse is restarted the same way.

**Why.** `render()` in `index.html` sets `$('main').innerHTML` on every message, four times a
second. Every tile is a new element each time, so a 1 s animation restarts before it reaches its
second half. The same rebuild replaces the Bypass button under the pointer, makes hover flicker,
stops text being selected, and can lose a click that lands between two rebuilds. `control.html`
already does this properly.

**Change.** Build the tiles once per device list (key = the device IDs and groups), then patch text
and classes, as `buildRows()` / `updateRows()` do. Set the banner's class and HTML only when they
change.

**Done when.** The measurement above shows two colours on an alarm tile.

### 5.2 Monitor: the device name must never be cut (reference)

**Why.** On a narrow screen a stopped deck's tile shows `HD…` next to a `STOPPED` badge: the name is
ellipsised exactly when the deck is in alarm. `.name .nt` has `text-overflow: ellipsis` and the
badge does not shrink.

**Change.** Let the top row wrap, so the badge drops under the name when there is no room, and let
a long name wrap rather than truncate.

### 5.3 Monitor: put what the operator needs on the tile

**Why.** Each tile spends a line on the deck's IP address. Nobody needs that during a show.

**Change.** That line becomes: clip name (record prefix) and load. The IP moves to the tile's
tooltip and stays in Settings. Give the source label more weight (it is what tells you which camera
is in trouble).

### 5.4 Monitor: a wall mode

**Why.** At 1920×1080 sixteen tiles use the top half of the screen and the bottom half is empty. On
a large display across a room the text is small.

**Change.** `/?wall`: tiles scale to fill the screen (grid rows in `fr`, type sized with `clamp()`
and viewport units), the header shows only title, clock and summary, and Sound / Armed / the tabs
are hidden so a stray click on the wall PC cannot disarm the show.

### 5.5 Monitor: Bypass on touch screens

**Why.** `.bypass-btn` is shown only on `:hover`. On a tablet it cannot be reached.

**Change.** A small menu button on each tile (Bypass / Restore, later the note from 4.4). Until
then, `@media (hover: none) { .bypass-btn { opacity: .75; } }` makes it reachable.

### 5.6 Control: separate running the show from setting it up

**Why.** The devices table mixes live operation (state, timecode, room left) with setup (rename
pencil, source label, switcher mapping). Unmapped rows show the placeholder `e.g. PGM DIRTY`, which
reads as data. A mapping dropdown changed by accident mid-show changes the EDL.

**Change.** A Setup toggle in the Devices header, off by default once every ISO deck is mapped.
Off: label and mapping show as plain text and the pencil is hidden. On: as today. Show the
placeholder only in a focused field. While the EDL is logging, changing a mapping asks first (a
rename already does).

### 5.7 Control: the transport buttons

**Why.** Four transport buttons in a row look alike: Rec + EDL, Stop + EDL, Record, Stop. With
nothing selected they are grey with no hint why.

**Change.** Rec + EDL and Stop + EDL become the primary pair (larger, left). Record and Stop go in a
quieter "Selected only" group. Disabled buttons get a title: "Select devices first". Add keyboard
shortcuts for select all / none only, never for transport.

### 5.8 Format dialog: show the warning, hide the noise (reference)

**Why.** With all devices selected during a show, the dialog lists a row of "recording — skipped"
for each rolling deck under a summary box that already names them, and the load check box
(`#fmtCheck`, with the tick box that must be ticked) is pushed below the fold of the dialog. The
operator has to scroll to find out why Format is grey.

**Change.** Do not list devices that cannot be formatted one per row; count them in `#fmtBlock`
("Left out: 14 recording, 1 offline"). Move `#fmtCheck` above `#fmtRows`. Beside the Format button,
one line that says what it will do ("Erases 3 drives on 3 devices") or the one thing still in its
way ("Tick 'I've checked these drives' above"). No check is removed or reordered on the server.

### 5.9 Replace native `confirm()` and `alert()`

**Why.** There are 15 `confirm()` calls and one `alert()` across the pages. A native dialog blocks
the page's script, so the live status behind it freezes while it is open: the operator confirms a
Stop against a picture that may be seconds old. They also cannot be styled, and Enter accepts.

**Change.** One shared in-page `ask()` built on `<dialog>` (the pages already have `askPin()` as a
model), returning a promise. Live updates keep running behind it.

### 5.10 Settings: find things faster

**Change.** A row of section links under the header (Devices, Show, Switcher, Drive names, Alarms,
Advanced, PIN, Profiles). Collapse the Devices table to its first rows with "Show all 18" once there
are more than eight. Keep the save bar.

### 5.11 Tell program tally and record apart

**Why.** REC is red and the program mark on a tile is red. On a wall of sixteen red badges the one
tile that is on program differs by a 4 px line and a small chip.

**Change.** Give the program tile a filled `PGM` chip beside the name and a full border, and keep
red for REC only on the badge.

---

## Part 6. Code health

### 6.1 Tests that run with one command

**Why.** There is no automated test. Every change is checked by hand against mocks, and the app's
whole value is not failing on show day. 1.1 is the kind of thing a ten-line test finds.

**Change.** `npm test` with Node's built-in `node:test` (no dependency):
- unit tests for the pure parts: `tcToFrames` / `framesToTc` (drop and non-drop, across midnight),
  `nameProblem`, `tplPattern` / `loadOf`, `validate`, `flatSettings` / `mergeSettings`, `formatPlan`,
  `clipName`, and the three outcomes of `tcCheck`;
- one end-to-end script that starts `tools/mock-devices.js` and the server on 127.0.0.1 with a
  scratch config, then records, drops a deck (`MOCKDROP`), jumps a timecode (`MOCKTC`), stops,
  formats with a load-check warning, runs 3,000 fast cuts and checks the result with
  `tools/check-edl.js`.

To make the pure parts importable, move them to `lib/` (see 6.2) or export them when
`require.main !== module`.

### 6.2 Split `server.js` along the lines it already has

**Why.** One file of 3,123 lines with one-letter names (`T`, `b`, `c`, `s`, `f`) is hard to review
and hard to test, and it grew by 140 lines in one item. The header comments in `CLAUDE.md` already
describe the modules.

**Change.** Plain CommonJS files, no build step, same `node server.js`:
`lib/timecode.js`, `lib/names.js`, `lib/settings.js`, `lib/logfile.js`, `lib/edl.js`,
`lib/tccheck.js`, `devices/hyperdeck.js`, `devices/tascam.js`, `devices/reaper.js`,
`switchers/*.js`, `lib/http.js`. Start with the pure ones that 6.1 needs. Move code without changing
it, one module per commit, and run 6.1 after each.

### 6.3 CI, including Windows

**Why.** The `.lnk` writer and the start-up path are "not yet tried on Windows" (`CLAUDE.md`). A
Windows runner can try them on every push.

**Change.** A GitHub Actions workflow on `windows-latest` and `ubuntu-latest`: `node --check
server.js`, `npm test`, and on Windows `node server.js --shortcut` into a temp profile followed by a
PowerShell step that opens the `.lnk` with `WScript.Shell` and checks its target and arguments.
That closes one open real-kit item without the kit.

### 6.4 Shared front-end files

**Why.** The three pages each carry their own copy of the colour variables, the header, the tabs,
`esc()`, `post()`, `$`, `fmtRem()` and the PIN dialog. A change to any of them is made three times
(2.1 has to touch the POST calls in all three pages).

**Change.** Serve a small static folder through one read-only route (file types from a fixed list,
that folder only, GET and HEAD; the reference fork has one, `asset()`), and move the shared CSS and
helpers there.

### 6.5 Say so when a request is wrong (reference)

- `readBody()` answers `{}` for invalid JSON and for a body over the size limit, so a mangled
  command runs as a command with no options. Answer 400 / 413.
- `runCommand()` drops targets it cannot find (`.filter(x => x.d)`, line 2832). Report them in
  `results` as `ok: false, msg: 'no such device'`.
- `/api/arm`, `/api/bypass` and `/api/show` answer `{}` whatever happens, and `/api/bypass` accepts
  an ID that does not exist. Return the new state; 404 for an unknown device.

### 6.6 Releases

**Change.** A `tools/release.js` that sets the version in the three places, writes the build id
(1.7), checks the working tree is clean, runs the tests and builds the zip with `node_modules`. A
`CHANGELOG.md`.

### 6.7 Smaller notes

- HyperDeck media is polled every `max(2000, poll × 8)` ms (line 643) and ignores the Slow poll
  setting, which the page describes as TASCAM and REAPER only. Either say so on the page or use the
  setting.
- `HyperDeck.do('record')` (line 758) sets the state to REC as soon as the deck answers 200. The
  next poll corrects it, but the result line says "recording" before the deck has confirmed it.
  Wait for the next `transport info` (as Format already does) before answering.
- The HyperDeck protocol can push transport and slot changes (`notify:`), which would catch a pulled
  drive or a front-panel Stop faster than a poll. Worth a look after 3.1, with a real-kit capture.
- The full snapshot (about 16 KB with 18 devices) is built and serialised four times a second
  whether or not any page is open (line 2815), and sent whole to every page. Fine today. If the kit
  or the number of screens grows, build it only when someone is listening, and send only when it
  changed apart from timecode.
- The pages are plain HTTP, so the PIN crosses the network in clear. Acceptable on a closed show
  network; say so in the README rather than leave it implied.

---

## Part 7. Optional hooks for a production database

Many productions keep the schedule, the drive sets and the offload status somewhere else: a
spreadsheet, Airtable, a MAM. The monitor should not learn any of them. It needs a few small,
neutral doors, and a helper script per production does the rest.

1. **In: the day's plan (reference).** `POST /api/plan`, accepted from the monitor PC itself only
   (loopback), kept in memory, marked stale when the helper stops sending:
   `{ source, staleAfterSec, problem, day: { name, show, date, plan, load, offload, note },
   holds: [{ load, day, status }] }`. `holds` are loads that still carry a day not yet offloaded.
   The Control page shows it in one line under the Devices heading.
2. **The offload interlock (reference).** In `formatPlan()`, warnings of the same kind as the
   others, acknowledged like the others, never blocking: drives showing a load that is in `holds`;
   a load number that is not the one planned for today; and "the plan could not be checked" when it
   is stale. The Format dialog offers the planned load first.
3. **In: labels and show name.** `/api/label` and `/api/show` already exist. Document them as the
   way a helper sets them, and keep them stable.
4. **Out: status.** `/api/health` and the alarm webhook (3.5) and the record report (3.3). Nothing
   else is needed.
5. **Rules.** The monitor never holds a token or an outside address in `config.json`, profiles or
   exports. Nothing here may be awaited by device or EDL code. The monitor must run a whole show
   with no helper and no internet, and say plainly when the plan is missing or old.
6. **A mock.** A test that posts a plan, formats against it, and lets it go stale.

---

## Part 8. One product, many shows

### 8.1 Take the show out of the product name

**Why.** "WPT" is in the code, not only in the settings: the header comment and `process.title`
(line 38), the shortcut names and descriptions, the default `showName: 'WPT'`, the .txt header
("Logged by WPT Record Monitor"), the start-up line, the PIN cookie name `wptpin`, and the package
name `wpt-record-monitor`. On another show the window, the shortcuts and every EDL header carry the
wrong name.

**Change.** A neutral product name ("Record Monitor") in one constant, used everywhere above.
Default `showName` empty, asked for on first run. Keep reading the old cookie name for one release
so nobody is logged out mid-show.

### 8.2 Themes as a setting

**Why.** A production wants its own logo and colours on the wall, and a fork per show is how fixes
get lost.

**Change.** `theme` in Settings: a name that maps to `public/assets/themes/<name>.css` plus an
optional logo, loaded after the pages' own styles through the route in 6.4. A theme only overrides
the colour variables, fonts and the header. Bundle any fonts (the pages must look the same with no
internet). The reference fork is one such theme and shows the size of it: one stylesheet, a logo,
and three small edits per page.

One thing learned doing it: in some display typefaces the digit 1 reads like a capital I, so
`HD 11` and `DCK11_LOAD1` are easy to misread. Use a display face for the title, tabs, headings and
buttons only, and a plain face for device names, drive names, addresses and help text.

---

## Suggested order

| Release | Items | What the user gets |
|---|---|---|
| 3.0.1 | 1.1, 1.7 | The false "matches again" fixed; builds can be told apart |
| 3.1 | 2.1, 2.2, 2.5, 5.1, 5.2, 5.8, 4.2, 6.5, 4.4 (count) | Safer controls, a log of what happened, alarm tiles that flash, the Format dialog fixed, loads that match the drive sets |
| 3.2 | 1.2 to 1.6, 3.1, 3.2, 3.4, 4.1, 5.3, 5.9, 2.3, 2.4 | Timecode check complete; input and configuration checks; pre-roll check |
| 3.3 | 6.1, 6.2 (pure modules), 6.3, 6.4, 8.1, 8.2 | Tests and CI; a neutral product with themes |
| 3.4 | 3.3, 3.5, 4.3, 5.4, 5.6, 5.7, Part 7 | Record report, health endpoint and alarm hook, record day, wall mode, database hooks |
| 4.0 | 4.5, 5.5, 5.10, 5.11, 6.6 | The rest |

The real-kit checks already open in `REAL_KIT_CHECKS.md` come before any of this on the calendar:
everything in v3 is still proven only against mocks.
