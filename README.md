# WPT Control Center

WPT's copy of the Record Monitor that runs the tape decks on the flypack Engineering PC, with the
review and plans that go with it.

| Folder | What it is |
|---|---|
| `record-monitor/` | **The WPT-branded Record Monitor.** Kyle's v3.0.0 with the WPT look. Same behaviour. |
| `docs/KYLE_RECOMMENDATIONS.md` | The review, written as a work plan for Kyle and his Claude: safety, workflow, layout, features, code. |
| `docs/AIRTABLE_INTEGRATION.md` | How the monitor and the Engineering base can be joined, in plain terms, with options and open questions. |
| `docs/screenshots/` | The pages before and after the WPT theme. |
| `archive/` | Kyle's v3.0.0 exactly as received, and the original zip. See `archive/SOURCE.md`. |

## Trying the WPT version (Windows)

Needs Node.js 18.15 or newer. Open the `record-monitor` folder in File Explorer, click the address
bar, type `cmd`, press Enter, then:

```
node server.js --demo
```

Open http://localhost:3000 in a browser. Demo mode simulates the decks and the switcher and touches
no real device. Everything else about running it is in `record-monitor/README.md`.

To use it on the Engineering PC, copy the existing `config.json` and `runtime-state.json` from the
current install into the `record-monitor` folder. The theme does not change either file.

## What differs from Kyle's v3.0.0

Only the look. The full list:

- `public/assets/` (new): `wpt.css`, the WPT logo and icon, and the Poppins and JetBrains Mono
  fonts with their licences.
- `public/index.html`, `control.html`, `settings.html`: a link to the stylesheet and icon, the logo
  in the header, and on the Control page class names in place of four inline button colours.
- `server.js`: one new read-only route, `/assets/…`, that serves that folder.
- `config.example.json`: the default title is `RECORD MONITOR` (the logo supplies "WPT").
- `README.md` and `CLAUDE.md`: a section each describing the above.

Checked on 2026-12-19: demo mode, a fresh install with no config, and the real device drivers
against the mock decks on this machine (record, stop). Not checked on the real kit.
