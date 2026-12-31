# PiiCore

The masking, matching, leak-check, key and restore logic shared by the Sheets and Docs add-ons. It runs in the add-on panel, in the user's browser. It has no page code and makes no Google, network, storage or logging calls.

- [INTERFACE.md](INTERFACE.md): functions, inputs, outputs and the version 2 key format
- [NOTES.md](NOTES.md): what differs from the browser app, choices made, open points and what is not tested

```
npm ci         # test tools only; the built file has no dependencies
npm run build  # src -> dist/pii-core.js and dist/pii-core.html
npm test       # checks that dist is current, then runs every test (about 30 seconds)
```

Needs Node 22.22.2 or later. Edit `src/`, never `dist/`. Commit both.

| Test file | What it shows |
|---|---|
| `carried.test.js` | The browser app's own 84 self-tests pass, unchanged, when its logic is replaced by this code. They run through the original page in a simulated browser. |
| `compare.test.js` | On 300 random tables, output, key and findings are identical to the browser app's. |
| `keys.test.js` | Version 2 keys, reading version 1, keys that only grow, and refusing damaged or swapped keys. |
| `mask.test.js` | Many tabs, documents, safe names, stops, reading back, rechecking, and several files with one key. |
| `build.test.js` | The built file is current, defines one global, and has no network, storage or logging calls. |

None of these run inside Google. They do not prove that an add-on works.
