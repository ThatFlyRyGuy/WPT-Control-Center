# WPT Control Center

WPT's copy of the Record Monitor that runs the tape decks on the flypack Engineering PC, the helper
that joins it to the Airtable Engineering base, and the review that goes back to Kyle.

| Folder | What it is |
|---|---|
| `record-monitor/` | **The WPT edition of the Record Monitor.** Kyle's v3.0 (his commit `3693b07`) with the WPT look, safer controls, a log on disk and a clearer Format dialog. |
| `airtable-sync/` | **The Airtable sync.** A small script that runs beside the monitor: today's record day and deck labels in, live status out. Start with its `README.md`. |
| `docs/KYLE_RECOMMENDATIONS.md` | The review of Kyle's version, written as a work plan for Kyle and his Claude. Nothing in it is specific to WPT. |
| `docs/AIRTABLE_INTEGRATION.md` | How the monitor and the Engineering base fit together, what is built, and the open questions. |
| `docs/screenshots/` | The pages before and after. |
| `archive/` | Kyle's version exactly as received (both copies). See `archive/SOURCE.md`. |

## Trying the WPT edition (Windows)

Needs Node.js 18.15 or newer. Open the `record-monitor` folder in File Explorer, click the address
bar, type `cmd`, press Enter, then:

```
node server.js --demo
```

Open http://localhost:3000 in a browser. Demo mode simulates the decks and the switcher and touches
no real device. Everything else about running it is in `record-monitor/README.md`.

To use it on the Engineering PC, copy the existing `config.json` and `runtime-state.json` from the
current install into the `record-monitor` folder. Do it between shows, and work through section 10
of `record-monitor/REAL_KIT_CHECKS.md` before a show relies on it.

## What differs from Kyle's v3.0

The full list is in `record-monitor/README.md` under "WPT edition". In short:

- The WPT look (`public/assets/`: stylesheet, logo, bundled fonts).
- Commands are only accepted from the monitor's own pages, or from a script that sends JSON.
- A log file of everything, with which screen each command came from, and alarm changes; shown on
  the Control page under Activity.
- Format dialog: the load check on top, one line saying what Format will erase or what is in its way.
- Sets of drives: the load number goes back to 1 after the last set.
- Monitor page: alarm tiles flash, names are never cut short, bypassed devices are always counted.
- The day's plan from Airtable on the Control page and in the Format load check (with the sync).

Format keeps every safety check it had. The switcher side is still read-only.

## What was checked, and what was not

Checked on 2026-12-19, on a Linux machine with Node 22: demo mode; a fresh install with no config;
the real device drivers against the mock decks on that machine (record, stop, format, a settings
save); every page in a headless browser with no errors; the sync script's tests against a mock
Airtable (`node --test` in `airtable-sync/`).

Not checked: anything on Windows, anything on the real decks, TASCAM, switcher or drives, and the
sync against the real Airtable base. The first real steps are `node sync.js --once --dry-run`
(changes nothing) and section 10 of the real-kit checklist.
