# Archive: Record Monitor v3.0.0 as received

Kept for the record. Do not edit anything in this folder.

| | |
|---|---|
| Received | 2026-12-19, as `tla-record-monitor-main.zip` |
| Upstream | https://github.com/tlalabs/tla-record-monitor (Kyle) |
| Upstream commit | `fae9aec` "Shortcuts: also give the relative path to cmd.exe (v3 item 5, part 7)" |
| Version | 3.0.0 |
| Zip | `tla-record-monitor-main_2026-12-19.zip` |
| Zip SHA-256 | `8691904193b9f993ae07bf2324c4a6f7c77cf9b874f15af14e5578c19a4c0e2d` |

`tla-record-monitor-3.0.0/` is the zip unpacked. It was compared file by file with a fresh clone of
the upstream repository at that commit and is identical.

The zip does not include `node_modules`, so the ATEM library is not in it. Everything except an ATEM
switcher runs without it. For an ATEM, run `npm ci` in the app folder on a PC with internet.
