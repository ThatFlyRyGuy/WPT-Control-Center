# Joining the Record Monitor to Airtable

For WPT engineering. Written 2026-12-19 from the Engineering base as it stands today and from
Record Monitor v3.0. Nothing in Airtable was changed to write this; it was read only.

## What is built now

| | What | Where | State |
|---|---|---|---|
| A | Today's record day on the Control page; source labels from the tape list; the Format dialog offers today's load | `airtable-sync/` + the WPT edition of the monitor | Built. Tested against a mock Airtable and the monitor in demo mode. Not yet run against the real base. |
| B | Format warns when the drives still hold a day that is not marked offloaded, or when Airtable could not be checked | the same | Built, same testing. A warning you tick, never a block. |
| C | A `Record monitor` row in Monitors (State, Last polled, Problem); optionally today's Offload from `Not yet` to `Recording` | `airtable-sync/` | Built, same testing. The second part is off by default. |
| D | A record report for each day | — | Not built. It needs the monitor to read each deck's clip list (item 3.3 in the file for Kyle). |
| E | Firmware into the Devices inventory | — | Not built. |

To start: `airtable-sync/README.md`. The first step there changes nothing (`--once --dry-run`).
The only change needed in Airtable is one new row in Monitors, which `node sync.js --setup` adds.

## The short version

The monitor and the Engineering base already describe the same things from two sides. Airtable
knows the plan: which day it is, which show, which record plan, which tape load, where the footage
goes and whether it has been offloaded. The monitor knows the fact: which decks are rolling, what
the drives are called, how much room is left and when a drive is formatted.

Neither knows the other exists. Three joins are worth making, in this order:

1. **Airtable tells the monitor what today is.** Show, day, record plan, tape load, and what each
   tape records. No more typing the show name and source labels.
2. **Airtable stops a format that should not happen.** Before the monitor erases a load, it checks
   that every day recorded on that load is marked Offloaded.
3. **The monitor tells Airtable what happened.** That the day is recording, a live status row, and
   a record report for the day.

The first two only read from Airtable. They are the safe place to start.

## What is already in the Engineering base

| Table | What it holds | Use for the monitor |
|---|---|---|
| Record days | One row per day of a run: date, show, record plan, tape load, offload drive, offload status | "What is today?" and "Is this load safe to erase?" |
| Record plans | Full Load TV, Stream Day, Snoop Load, Dark | Which set of tape assignments applies today |
| Tape assignments | 16 tapes × 3 plans: what each tape records (Tape 7 = Camera 10 · Flop …) | The source label on each deck |
| Tape loads | Load 1, Load 2: 16 T9 drives and one Tascam drive each | The load number the monitor writes into drive names (`DCK07_LOAD2`) |
| Offload reports | What the DIT files after copying | Evidence that a day was offloaded |
| Monitors | One row per live status feed (today: "Uplinks") with State, Last polled, Problem | The pattern for a "Record monitor" status row |
| Devices | Inventory, with a Firmware field | The monitor reads each deck's firmware version |
| Computers | The Engineering PC and its addresses | Where the monitor runs |

The link that makes it work is already there: the monitor names drives from a deck number and a
load number, and Record days links each day to a tape load.

One thing the data shows today: Day 10 (Fri Dec 18) still says `Recording`, a day after it ended.
The status is set by hand, and by hand it slips. That is the gap the third join closes.

## The five things worth building

### A. Today's record day on the monitor (read only)

**What you would see.** The Control page shows "Day 11 · World Championship Day 5 · Stream Day ·
Load 2 · offload to Iodyne 2" across the top. Each deck's source label is filled from the plan
(HD 07: CAMERA 10 · FLOP). The show name and day go into clip names. The Format dialog offers the
load Airtable expects instead of counting up from the last one.

**What it also catches.** The drives in the decks say Load 1 and Airtable says today is Load 2. The
monitor already reads the load from each drive's name; it has nothing to compare it with.

**What it needs.** Tape 1 to 16 must map to HD 01 to HD 16 (see the questions below). A way to say
which run is current when two overlap.

### B. The offload interlock on Format (read only)

**What you would see.** In the Format dialog, next to the load checks that exist today:

> Airtable: Load 2 was recorded on Day 10 · Fri Dec 18 (World Championship Day 4), and that day is
> marked **Recording**, not Offloaded. Tick to format anyway.

**Why it matters.** Your rule is that drives are cleared only after the copy. Today that rule lives
in people's heads and in the Airtable manual. This puts it in front of the person at the moment
they are about to erase. It is the single most valuable join.

**How it behaves.** It is a warning that must be ticked, the same as the monitor's own load checks.
It never blocks outright. If Airtable cannot be reached, the warning says "could not check
Airtable" and must be ticked just the same. A show is never held up by the internet.

### C. Live status back to Airtable (write)

**What you would see.**
- A "Record monitor" row in Monitors: State `Recording 16/16`, `Stopped`, `Alarm` or `Off`; Last
  polled; Problem ("HD 12 media critical"). Anyone with the Engineering interface, on site or not,
  can see whether tape is rolling.
- Record days: today's row moves from `Not yet` to `Recording` when Rec + EDL is pressed.

**The line it must not cross.** The monitor never sets a day to `Ready to offload`. That status
emails the DIT. A person decides that tape is finished and safe to pull. If you want it from the
monitor at all, it is a separate button after Stop + EDL with its own confirmation that says an
email will go out.

### D. A record report for each day (write)

**What you would see.** After Stop, a row per deck for the day: tape number, drive name, load, clip
names, start and end timecode, duration, room left, and any alarms during the recording. The DIT
checks the copy against it. The offload report then has something to be compared with.

**What it needs.** A new table (Record log) linked to Record days, and the monitor has to learn to
write the report first. That part is item 3.3 in the recommendations for Kyle.

### E. Inventory facts (write, small)

The monitor reads each HyperDeck's model and firmware when it connects. It could keep the Firmware
field in Devices up to date, and flag a deck whose firmware differs from the rest.

## Three ways to wire it

| | How | Good | Not so good |
|---|---|---|---|
| **1. A small sync script beside the monitor** | A separate script on the Engineering PC reads the monitor's status page (`/api/state`) and talks to Airtable. It sets labels and the show name through the monitor's existing endpoints. | Needs no change to Kyle's code. If it breaks, the monitor does not notice. Can be running this month. | Cannot do the Format interlock (B): that check has to be inside the monitor. One more thing to start. |
| **2. Built into the monitor** | Kyle adds an optional Airtable module. | Everything, including B. One program. | It is a change to the program that runs the decks, so it waits for Kyle and for testing. |
| **3. Airtable automations with a webhook** | The monitor posts "recording started" to a web address Airtable gives you; an automation in Airtable updates the rows. | No token on the PC. The rules live in Airtable where you can edit them. | Write only: it cannot do A or B. Uses automation runs. |

**What was done.** Option 1, for A, B and C: `airtable-sync/` is that script. B needed a small door
in the monitor (it accepts the day's plan from a program on its own PC and uses it in the Format
load check), which is in the WPT edition and is described to Kyle as Part 7 of the file for him, in
neutral terms, so he can take it upstream. D still needs Kyle (item 3.3 there). Keep option 3 in
mind for alarms (a message when a deck stops), which is item 3.5 there.

## What has to be true

- **The Engineering PC must reach `api.airtable.com` from the show network.** Its Computers row
  shows a production address by DHCP and two gateways, one of them marked as left over
  (`172.16.20.11`). A stale second gateway is a classic cause of internet that works some of the
  time. Worth clearing before relying on this.
- **A token.** An Airtable personal access token limited to the Engineering base, with read
  access for A and B and write access added for C to E. It lives in a file on the Engineering PC,
  not in the monitor's settings, and is never included in a settings export.
- **Airtable's limits.** Five requests a second per base, and a monthly cap on API calls that
  depends on your plan. The design stays far below both: read the day once at start and every few
  minutes, write status only when it changes plus a slow heartbeat. Check the monthly figure for
  your plan before turning on C.
- **Offline is normal.** Every Airtable call has a short timeout and nothing in the monitor waits
  for one. With no internet the monitor works exactly as it does today and shows a small "Airtable
  not reachable" note.

## Rules to keep

- Never set `Ready to offload` automatically, and never to test. It emails the DIT.
- No test writes to Record days. Testing uses a mock Airtable on the same PC, or a copy of the base.
- The monitor only ever touches the rows it is told about: today's record day, its own Monitors
  row, its own report rows.
- Airtable stays the plan and the monitor stays the fact. If they disagree, the monitor shows both
  and a person decides.

## Changes this would need in Airtable

None for A and B. For the rest, small additions:

- Monitors: one new row, "Record monitor". `node sync.js --setup` adds it (needed for C).
- Record days: optional fields "Rolled at" and "Stopped at" (filled by the monitor).
- A new table, Record log, linked to Record days (for D).
- Tape assignments or Devices: a field that says which deck holds which tape, if it is not simply
  Tape N = HD N.

## Questions

1. Does the Engineering PC have internet during a show, and is it allowed to?
2. Is Tape 1 to 16 always HD 01 to HD 16? Where do decks 17 to 22 and the hole-card decks fit: are
   they recorded and offloaded under the same days?
3. When is a load formatted: before every record day, or only when the other load goes in? Days 9,
   10 and 11 are all Load 2, so one load carries several days.
4. Who formats, and who decides a day is ready to offload: the engineer, the DIT, or the producer?
5. Do you want people off site to see record status (C), or is that information you would rather
   keep in the room?
