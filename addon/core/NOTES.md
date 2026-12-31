# Notes on the shared logic

## Not tested yet

Everything here was tested in Node and a simulated browser page with made-up data. **Nothing has been tested inside Google.** Still to prove in the installed add-on:

- the panel is a secure context with Web Crypto, on a Chromebook, on Windows and in Edge
- speed and memory with large files on a Chromebook
- what Google Sheets really returns as displayed text for errors, loading cells, long numbers, dates and number formats

## What differs from the browser app

Matching, labels, full names, free text, near-variants and the leak-check rules are the same. These changed because the project instructions ask for it:

| Area | Browser app | Here |
|---|---|---|
| Scope | one sheet | every tab or document tab, with one set of labels |
| Keys | passphrase optional, version 1 | passphrase always, version 2 with project ID and key version; version 1 can be read |
| Reused key | may leave out unused labels | only grows; numbers are never reused, even ones an older key skipped |
| Error cells | block the download | stop the run before masking |
| Tab names | not used | checked, masked or made neutral |
| Number formats | copied unchecked | words inside them go through the leak check |
| Edited masked file | not covered | checked again as it is; findings can be reviewed one by one |

## Choices made

Each can be changed.

1. **Neutral tab names.** If a name still has any finding after known values are replaced, even only a warning, it becomes "Tab 3". So a harmless "Grant report" may become neutral, because Grant is also a name. The review shows old and new names.
2. **Restoring neutral names.** "Tab 3" stays "Tab 3" in the restored file. The original name is not stored anywhere.
3. **Hidden values.** A kept cell whose format shows nothing, or shows a known ID differently (48,213 for 48213), is a blocker. The user can write that column as displayed text.
4. **Number formats are not masked.** If one holds a name, the user writes the column as text, masks it, or removes it.
5. **Roster for a document.** Every roster value goes into the key, not only those found in the document. This keeps labels steady, but a key made from a whole-school roster can reveal the whole school. The Docs add-on therefore blanks out roster people who are not in the document before it calls the core.
6. **Existing label-like text stops the run**, including in a tab that is already masked. A tab *name* like "First-1" only becomes neutral.
7. **Project label.** It is readable without the passphrase and appears in file names, so any finding replaces it with "masked-" and the date.
8. **Matching code.** The core makes one but doesn't store it in the key. The storage library keeps one per project.
9. **Typed list for documents.** Adds `Name:`, `ID:` and `Email:` to the browser app's `First:`, `Last:` and `Other:`.

## Open points

1. **Nine-digit Social Security numbers without dashes are only a warning**, as in the browser app, because other school IDs also have nine digits. The project instructions say to keep existing rules, so this did not change. Making them blockers is a small change.
2. **Someone who knows the passphrase can build a false key.** The project ID and version show that a file was not altered, not who made it.
3. **An older key can stand in for the latest** unless the panel passes `expected` from the project head. The storage and panel code must always do that.
4. **The core can't see what it isn't given.** Notes, links, chips, images, dropdowns, charts and suggested edits must be reported by the Sheets and Docs workflows.
