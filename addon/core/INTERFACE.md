# PiiCore: interface

Shared logic for the Sheets and Docs add-ons. It runs only in the add-on panel (the user's browser).
It has no page code, no Google calls, no network calls, no storage and no logging.

The key section is settled. Later changes are listed at the bottom.

## Loading it

| Where | How |
|---|---|
| Add-on panel | Include `addon/core/dist/pii-core.html` (a `<script>` wrapper) in the panel HTML. It defines one global, `PiiCore`. |
| Node tests | `const PiiCore = require('.../addon/core/dist/pii-core.js')` |

Edit `addon/core/src/`, then run `node addon/core/build.js`. Do not edit `addon/core/dist/`.

Errors meant for the user are `PiiCore.UserError`; show `error.message` as plain text. Any other error is a bug: show a general message, and never show or log its details, because they could hold content.

## Which side may see what

| Item | May go to Apps Script server code |
|---|---|
| Encrypted key file (`object` or `text`), its `digest`, `projectId`, `keyVersion`, `projectLabel`, dates | Yes |
| Passphrase, `entries`, an unlocked key, `labelMemory`, `fingerprintSource` output, anything returned by `unlockKey` or `loadKey` | **Never** |

## Key format version 2

One JSON object with exactly these fields. Any missing or extra field is rejected.

| Field | Value |
|---|---|
| `format` | `"pii-mask-unmask-key"` |
| `version` | `2` |
| `protection` | `"passphrase"` (the only value allowed in version 2) |
| `projectId` | a lowercase UUID |
| `keyVersion` | whole number, 1 or more, above every earlier one. Numbers may be skipped, never reused |
| `projectLabel` | text, 1 to 100 characters. **Readable without the passphrase**, so check it with `checkProjectLabel` first |
| `created` | UTC time the project's first key version was made, `YYYY-MM-DDTHH:MM:SS.sssZ`; the same in every later version |
| `updated` | UTC time this version was made, same form |
| `iterations` | `600000` |
| `salt`, `iv`, `ciphertext` | standard base64; 16 bytes, 12 bytes, at least 16 bytes |

- Key derivation: PBKDF2-SHA256, 600,000 iterations, from the UTF-8 bytes of the passphrase exactly as typed.
- Cipher: AES-GCM, 256-bit key, 128-bit tag at the end of `ciphertext`. A new random salt and IV on every save.
- Encrypted content: UTF-8 bytes of `JSON.stringify(entries)`, each entry `{ type, label, original, variants }`, as in version 1.
- Authenticated data: UTF-8 bytes of `JSON.stringify` of this array, in this order:
  `[format, version, protection, projectId, keyVersion, projectLabel, created, updated, iterations, salt]`

Changing any of those fields, the IV or the ciphertext makes unlocking fail. Fields read *before* unlocking are only claims, so storage code may use them for lookup, and the panel must pass `expected` when it unlocks.

Version 1 keys from the browser app, with or without a passphrase, can be read. Nothing here writes version 1.

## Key functions

Wherever a key file is passed in, its text or its parsed object both work. Field order and spacing never matter.

| Function | Returns |
|---|---|
| `capabilities()` | `{ random, encryption }`. If either is false, turn masking off and show `PiiCore.messages`. |
| `makeProjectId()`, `isProjectId(v)` | a new project ID; true or false |
| `checkNewPassphrase(passphrase, confirmation)` | `{ ok, error, spaceHint }`; the last two are text, empty when there is nothing to say |
| `parseKeyFile(file)` | checked header, no passphrase needed: `{ version, protection, projectId, keyVersion, projectLabel, created, updated, ... }`. `projectId` and `keyVersion` are `null` for version 1. |
| `await unlockKey(parsed, passphrase, expected)` | an unlocked key: `{ version, protection, projectId, keyVersion, projectLabel, created, updated, entries, index }` |
| `await loadKey(file, passphrase, expected)` | both steps above |
| `await buildNextKey(options)` | `{ object, text, digest, projectId, keyVersion, projectLabel, entryCount, addedCount }` |
| `await verifySavedKey({ built, saved, passphrase })` | an unlocked key, or throws. `built` is what `buildNextKey` returned, `saved` what Drive gave back. |
| `await keyDigest(file)` | lowercase hexadecimal SHA-256 of a version 2 key (see below) |
| `keyFileName(projectLabel, keyVersion)` | for example `fall-roster_v0003.pmkey.json` |
| `labelsAddedSince(olderEntries, newerEntries)` | entries only the newer key has; list them when a user picks an older version |

`expected` is `{ projectId, keyVersion }`, each optional. Pass what the project head says. A mismatch throws, so one project's key file cannot stand in for another's, and an older version cannot stand in for the latest.

`buildNextKey(options)`:

| Option | Use |
|---|---|
| `previous` | the latest key file. Leave out for a project's first key. |
| `importKey` | an unlocked version 1 key whose labels start a new project. Not with `previous`. |
| `projectId` | use the ID the library made. Without it, a first key gets a new one. |
| `keyVersion` | use the number the library reserved. Without it, the previous one plus 1. |
| `projectLabel` | needed for a first key; later versions keep the first one's label |
| `entries` | `result.entries` from `maskSource`, or `[]` for an empty project |
| `passphrase` | must unlock `previous`, so every version of a project keeps one passphrase |

It refuses to build a key that drops an entry, changes what a label stands for, drops a known spelling, or gives a new value a number at or below the highest one already used for that type. It decrypts its own result before returning it.

The digest is the SHA-256 of the UTF-8 bytes of `JSON.stringify` of the 12 field **values** in the order of the table above. In Apps Script: `Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)`, then write each byte as `(b & 255)` in two hexadecimal digits.

## Order for storage code

1. Read the project head and its key file. Unlock with `expected` from the head.
2. Mask and review. Reserve a key version, then call `buildNextKey` **before** taking the commit lock, because deriving keys takes noticeable time.
3. Under the lock, on the server: check that the head is still the version that was reviewed, write the key as a new file, read it back, compare its digest, update the head, read the head back, release.
4. In the panel: `verifySavedKey` with what was read back. Only then create the masked file.
5. If the head moved, throw away the candidate, `result` and `labelMemory`, load the latest key and review again.

## Source: what the workflows hand in

`source = { parts: [part, ...] }`, one part per tab or document tab, in order, hidden ones included.

| Field | Table part (`kind: 'table'`) | Text part (`kind: 'text'`) |
|---|---|---|
| `id` | unique; the sheet or tab ID | same |
| `name`, `hidden` | tab name; true or false | same |
| content | `rows`: the whole tab from A1 as **displayed** text (`getDisplayValues`) | `blocks`: `[{ id, text, where }]`, one per paragraph, table cell, header, footer or footnote. `where` is shown to the user, for example `"Footnote 2"`. |
| `headerIndex` | 0-based header row, or `-1` for none. Always the user's confirmed choice. | not used |
| `columnTypes` | one per column: `keep`, `first`, `last`, `full`, `id`, `email`, `free`, `remove` | not used |
| `formats` | optional grid like `rows` (`getNumberFormats`) | not used |
| `values` | optional grid like `rows` (`getValues`; send dates as numbers or leave them out) | not used |
| `writeAsText` | optional list of kept columns to write as displayed text, dropping value and number format | not used |
| `problems` | optional `[{ where, message }]`: anything the workflow could not read or inspect. Any entry stops the whole run. | same |

Always send `formats` and `values`. Without them, words hidden in a number format and values a format hides are not checked.

The core sees only what it is given. The workflow must report notes, links, chips, images, dropdowns, chart tabs, connected tabs and suggested edits through `problems`, or check their text with `checkStrings`, and must never copy them.

For document tabs, a paragraph must be one block, so a name split across two text styles is still found.

## Masking and review

| Function | Purpose |
|---|---|
| `detectHeaderRow(rows)`, `suggestColumnType(header)`, `columnLetter(i)` | suggestions for the review screen |
| `parseExtraWords(text)` | the "Extra words" box: `First:`, `Last:`, `Other:`, or no tag |
| `parseKnownValues(text)` | a typed list for documents: also `Name:`, `ID:`, `Email:` |
| `freshLabelMemory()` | keep one while a source is open, so labels stay put when it is masked again. Make a new one for a new source or after a key conflict. |
| `await preflight(source, options)` | `{ stops: [{ kind, partId, partName, message, count, places }] }`. Any stop means nothing may be masked. |
| `await maskSource(source, options, onProgress)` | the result below. Runs preflight itself and throws with `error.stops`. |
| `await reapplyFreeText(result)` | after the user changes `checked` on items in `result.free.occ` |
| `await fingerprintSource(source)` | compare before review and just before writing; if it changed, require a fresh review |
| `await verifyOutput(result, actual)` | after writing: `{ ok, differences, leak }`. `actual` is `[{ name, hidden, rows }]` or `[{ name, blocks }]`. |
| `await recheckOutput(parts, { entries, emailDomain })` | leak check of a masked file as it is now, before download |
| `checkStrings([{ text, where }], context)` | leak check of loose text, such as a document title |
| `maskContext(entries, emailDomain)` | the context for `checkStrings` and `checkProjectLabel`; a masking result also works |
| `downloadGate(leak, stage, state)` | `{ allowed, reasons }`; see below |

`maskSource` options, all optional: `reuseEntries`, `extraWords`, `knownValues`, `rosters` (table parts used only for their values), `everywhere` (`[{ type, text }]` from "Mask it everywhere"), `splitGroups` (Set of `mergeGroups` ids the user separated), `reviewChoices` (Map of place id to true or false), `neutralNames` (Set of part ids), `labelMemory`, `emailDomain`, `isCsv`.

A source made only of text parts is refused unless a key, roster or list is given.

The result:

| Field | Content |
|---|---|
| `parts[i]` | `id`, `sourceName`, `name` (safe output name), `hidden`, `hasHeader`, `droppedAbove`, `outHeader`, `outRows`, `outTypes`, `outInputCols`, `maskedColumns`, `keptColumns`, `removedColumns` |
| `parts[i].copyFrom(r, k)` | for output row `r` (`-1` is the header) and column `k`: `{ row, col }` in the source grid whose value and number format may be copied, or `null` to write the output text as plain text |
| `parts[i].edits[b]` | text parts: `[{ start, end, text }]` for block `b`, in positions of the original text. Apply from last to first to keep formatting. |
| `names` | `[{ partId, oldName, newName, status, reason }]`; status is `kept`, `adjusted`, `masked` or `neutral` |
| `entries` | goes to `buildNextKey` |
| `mergeGroups`, `free.occ`, `stats` | for the review screen |
| `leak` | `{ blockers, warnings, blockerCount, warningCount }`, each with its part, column and up to 3 places |

`expectedGrid(part)` gives the full grid to write. It holds the header row only when there is one.

Blocker kinds: `original`, `email`, `ssn`, `format` (words in a number format) and `hidden-value` (a value the cell does not show). The first three can be fixed with "Mask it everywhere". The last two are fixed by adding the column to `writeAsText`, masking it, or removing it.

`downloadGate` stages:

- `'create'`: no blocker may remain on any tab. Nothing overrides this.
- `'recheck'`: a file edited after masking is not locked. Every blocker must be looked at one by one: put its `id` in `state.reviewed`.
- Both need `state.warningsReviewed`, and `state.unappliedChanges` must be false.

## Names

| Function | Returns |
|---|---|
| `checkProjectLabel(label, context)` | `{ label, changed, reason }`; a neutral label if it may expose someone |
| `makeFileCode()` | 4-character matching code, a visual cue only |
| `makeOutputId()` | 24-character random ID for one output, unrelated to the project ID |
| `maskedFileName(label, code, outputId)` | `fall-roster_code-K7QF_<id>_MASKED`, without an extension |
| `restoredFileName(label, code)` | `fall-roster_code-K7QF_RESTORED` |

## Restoring

1. `scan = await scanForUnmask(parts, key.index)` with `[{ id, name, rows }]`, `[{ id, name, blocks }]`, or pasted text as `[{ id: 0, name: '', rows: [[text]] }]`.
2. If `keyMayNotMatch(scan)`, warn that it may be the wrong project.
3. `buildUnmaskGroups(scan)` gives `{ look, confident, notInKey }`; `describeUnmaskItem(scan, item)` gives the place and context. Change `item.checked` from the review.
4. `await applyUnmask(scan, { neutralize })` gives `{ parts, stats }`. `restored` lists the cells to write as plain text, and `edits` lists document changes. Use `neutralize` only for .csv.

Text written with `setValues` runs as a formula if it starts with `=`. The Sheets workflow must write text so that it cannot, and prove it in a live test.

## Changes

- Project ID is a UUID, versions may skip numbers, and keys can be passed as objects, as the storage thread asked. `sha256` became `digest`, and `previousText` became `previous`.
