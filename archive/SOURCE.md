# Archive: Record Monitor v3.0.0 as received

Kept for the record. Do not edit anything in this folder.

| | First copy | Kyle's update |
|---|---|---|
| Received | 2026-12-19, as `tla-record-monitor-main.zip` | 2026-12-19, pulled from the upstream repository |
| Upstream | https://github.com/tlalabs/tla-record-monitor (Kyle) | the same |
| Upstream commit | `fae9aec` "Shortcuts: also give the relative path to cmd.exe (v3 item 5, part 7)" | `3693b07` "Item 6 docs: README, NEXT_VERSION, CLAUDE.md, REAL_KIT_CHECKS section 7 (v3 item 6, part 2)" |
| Version | 3.0.0 | 3.0.0 (the number did not change) |
| Zip | `tla-record-monitor-main_2026-12-19.zip` | `tla-record-monitor-main_3693b07_2026-12-19.zip` |
| Zip SHA-256 | `8691904193b9f993ae07bf2324c4a6f7c77cf9b874f15af14e5578c19a4c0e2d` | `2300069357652e805c710b2a945708e6049359b1a07dcb42ec3059d74b9c576c` |

`tla-record-monitor-3.0.0/` is **Kyle's update** (`3693b07`) unpacked. It was compared file by file
with a fresh clone of the upstream repository at that commit and is identical. The first copy is kept
as its zip only.

What the update added (v3 item 6): each ISO deck on air at a cut is logged as recording, off the
network with its timecode counted on, stopped, or offline (stopped and offline become a named gap in
the .edl instead of a wrong reel); logging waits up to 5 s for decks still connecting; and a timecode
check of every recording HyperDeck against the line TC deck (Settings → Alarms → Timecode check).

Neither zip includes `node_modules`, so the ATEM library is not in them. Everything except an ATEM
switcher runs without it. For an ATEM, run `npm ci` in the app folder on a PC with internet.
