# Airtable sync for the Record Monitor

A small helper that runs beside the Record Monitor on the same PC and joins it to the Airtable
Engineering base.

**In, from Airtable to the monitor**

- Today's record day on the Control page: day, show, record plan, tape load, offload status.
- The Format dialog offers today's load, and warns (you tick a box, as for the other load warnings)
  when the drives in the decks still hold a day that Airtable does not show as offloaded, or when
  Airtable could not be checked.
- Each deck's source label from the day's tape list (Tape 1 → the deck whose drive ID is 01).

**Out, from the monitor to Airtable**

- One row in the **Monitors** table, `Record monitor`: State (On while this runs, Off when it is
  stopped on purpose), Last polled, and Problem in plain words (which decks are in alarm, bypassed
  decks, drives on the wrong load). Empty when all is well.
- Optional, off by default: today's Offload status goes from `Not yet` to `Recording` when the decks
  roll.

**What it never does**

- It never sends Record, Stop or Format, and never changes a monitor setting.
- It never sets a day to `Ready to offload`. That status emails the DIT, so it stays a person's
  decision. The script refuses to write it even if asked.
- It never writes an address, a link or a key to Airtable.
- If Airtable or the internet is down, the monitor carries on as before. The Control page says the
  plan is out of date, and Format warns that the offload status could not be checked.

The day's plan and the offload warning need the WPT copy of the monitor (`record-monitor/` in this
repo). With Kyle's unchanged version the labels and the status row still work.

## Set up (once)

Windows, in a command prompt. Node.js is already on the PC (the monitor uses it).

1. **Config.** In this folder:

   ```
   copy config.example.json config.json
   ```

   Open `config.json` in Notepad and put the base ID in `airtable.baseId`. It starts with `app` and
   is in the base's address in the browser: `airtable.com/appXXXXXXXXXXXXXX/...`. If the run has a
   name in the **Run** field of Record days, put it in `"run"` so days from other runs are ignored.

   A `config.json` already filled in for the Engineering base, with the table and field IDs so a
   renamed field does not break it, was handed over separately. Use that one if you have it. It is
   not in this repo because the repo is public.

2. **Token.** In Airtable: your account → Builder hub → Personal access tokens → Create token.
   Scopes `data.records:read` and `data.records:write`. Access: the Engineering base only. Copy the
   token into a new file `airtable-token.txt` in this folder, one line, nothing else.

   The token is a password. It is not in `config.json`, and `config.json`, `airtable-token.txt` and
   `sync-state.json` are git-ignored. Do not paste it into a chat or an email.

3. **The row.** Add the `Record monitor` row to the Monitors table:

   ```
   node sync.js --setup
   ```

4. **Try it without changing anything.** With the monitor running:

   ```
   node sync.js --once --dry-run
   ```

   It prints today's day as it reads it from Airtable, each label it would set, and the status line
   it would write. Nothing is changed. Check the labels are on the right decks.

5. **Run it.**

   ```
   node sync.js
   ```

   Leave the window open. Ctrl+C stops it and marks the row Off.

## What you see

In the sync window:

```
21:39:10 Airtable: Day 3 · Main Event Day 3 · Stream Day · Load 2 · Not yet. Not offloaded: Load 1 (Day 2, Not yet)
21:39:10   HD 01: label "CAMERA 1 · WIDE"
21:39:10 Airtable: Record monitor On — 1 in alarm: HD 12 MEDIA CRITICAL. Drives show Load 1; Day 3 is planned on Load 2
```

On the monitor's Control page, under the Devices heading:

```
AIRTABLE  Day 3 · Main Event Day 3 · Stream Day · Load 2 planned: the drives show Load 1 · offload: Not yet · Load 1 still holds Day 2 (Not yet)
```

In the Format dialog, when the ticked drives show a load that is not offloaded:

```
Airtable: Load 1 was recorded on Day 2 and is marked "Not yet", not offloaded. 3 drives here show Load 1: …
[ ] I've checked these drives: format anyway
```

## Settings (`config.json`)

| Setting | Default | What it does |
|---|---|---|
| `monitorUrl` | `http://127.0.0.1:3000` | Where the monitor is. Keep it on the same PC: the monitor only takes the plan from its own PC. |
| `run` | empty | Only record days whose Run field is exactly this. Empty: any day dated today. |
| `dayStartsAt` | `06:00` | A record day runs from this time to the same time next morning, so a show that ends at 02:00 is still on its own day. |
| `pullMinutes` | 15 | How often the plan is read from Airtable. |
| `heartbeatMinutes` | 10 | How often the row is written when nothing changed. A change (an alarm starts or clears) is written within a minute. |
| `labels.set` | true | Set source labels from the tape list. |
| `labels.onlyWhenStopped` | true | A deck's label is only changed while it is not recording. It waits and is set when the deck stops. |
| `labels.clearUnassigned` | false | Clear the label of a deck whose tape records nothing in today's plan. Off: it is left as it is. |
| `labels.tapeToDeck` | `{}` | Tapes that are not on the deck with the same number: `{ "16": "hd17" }` (tape number → the deck's ID or name). |
| `showName.set` | false | Set the monitor's show name from the day. |
| `showName.template` | `{show}` | Tokens `{show} {day} {dayNo} {plan} {load} {date}`. The show name goes into clip names and EDL file names: keep it short (the TASCAM takes 31 characters). Never changed while the EDL is logging. |
| `status.heartbeat` | true | Write the Monitors row. |
| `status.markRecording` | false | Move today from `Not yet` to `Recording` when a deck rolls. |
| `tables` | the Engineering base's names | Table and field names, or their IDs (`tbl…`, `fld…`). |

A label typed by hand on the Control page is left alone: the script only changes a label that is
empty or that it set itself (it remembers what it set in `sync-state.json`).

## How much it uses Airtable

About 240 calls a day with the defaults while it runs (the window says the number at start), and it
reads at most four small tables. Airtable allows 5 calls a second per base and counts calls per
month by plan; check your plan's allowance if the script will run all month. Raise `pullMinutes` and
`heartbeatMinutes` to use less.

## Start it with the monitor

Make a shortcut on the desktop with this target (change the folder to where the repo is), next to
the monitor's own shortcut:

```
C:\Windows\System32\cmd.exe /k "cd /d C:\WPT-Control-Center\airtable-sync && node sync.js"
```

Start the monitor first. If the sync starts first it says the monitor is not answering, tells
Airtable so, and carries on as soon as the monitor is up.

## If something is wrong

| The window says | What to do |
|---|---|
| `No Airtable token` | Step 2 above. |
| `Airtable refused the token (401)` | The token was mistyped, deleted or has expired. Make a new one. |
| `"…" can't be read or written with this token (403/404)` | The token has no access to the Engineering base, the scopes are missing, or the base ID or a table name is wrong. |
| `Airtable answered 422: Unknown field name` | A field was renamed in Airtable. Fix the name under `tables` in `config.json`, or use the field IDs. |
| `Airtable can't be reached` | No internet on this PC. The monitor is unaffected; the sync tries again at the next pull. |
| `The Record Monitor isn't answering` | The monitor is not running, or `monitorUrl` has the wrong port. |
| `no record day dated …` | No row in Record days has today's date (and the Run, if `run` is set). Dark days with no row are normal. |
| `label "…" was set by hand, left alone` | Someone typed that label on the Control page. Clear it there to let Airtable's take over. |
| `Tape 5 (…): no deck with drive ID 5` | Tape 5 is not on a deck numbered 5. Add it to `labels.tapeToDeck`. |

## Tests

```
node --test
```

Starts the monitor in demo mode and a mock Airtable, both on this PC only (`mock-airtable.js`, made-up
rows), and checks: the plan reaches the monitor; labels go on stopped decks only and a hand edit is
kept; exactly one row is written; `Ready to offload` is refused; a dry run changes nothing; a wrong
token, no internet and a monitor that is not running are all handled. The tests never touch the real
base. The script has not been run against the real base: the first real run is step 4 above.
