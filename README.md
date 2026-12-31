# PII masking for Google Sheets and Google Docs

Two Google Apps Script Editor add-ons, in development, that replace student and staff names, IDs and emails with placeholder labels, and put them back later. The output is **pseudonymized**, and people must still review it.

| Folder | Content |
|---|---|
| `original-app/` | the browser app this is based on, kept unchanged |
| `addon/core/` | masking, leak checks, keys and restoring, run in the user's browser |
| `addon/shell/sheets/` | the Google Sheets add-on's own screens ([README](addon/shell/sheets/README.md), [live tests](addon/LIVE-TESTS-SHEETS.md)) |

Not ready for school data: nothing has been tested inside Google yet.

MIT license. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for adapted work.
