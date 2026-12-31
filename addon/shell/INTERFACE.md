# Add-on shell: interface

The menu, panel, project picker, passphrase screens, folders and unfinished-run screens shared by the Sheets and Docs add-ons. The masking and restoring screens plug into it.

**Status:** tested only with stand-ins for Google's services, plus the Sheets panel in Chrome over the same stand-ins. Nothing here has run inside Google.

## Layout

| Path | Content |
|---|---|
| `shared/server/Main.js` | menu, panel, `pmuCall` (storage library) and `pmuHost` (open file) |
| `shared/server/KeyRecord.js` | the key record's model, text form and checks |
| `sheets/Host.js`, `docs/Host.js` | the open file, and its key tab or key page |
| `shared/panel/flow.js` | order of saving; the guard on what may be sent |
| `shared/panel/shell.js` | screens and `PmuShell` |
| `shared/panel/picker.html` | separate window with Google's file picker |
| `shared/panel/test-tools.js` | lock test and practice saves; test build only |
| `sheets/panel/*.js`, `docs/panel/*.js` | **for later threads**: added to that add-on's panel automatically |
| `build.js`, `config/` | builds `dist/test` and `dist/production`, each with `library`, `sheets` and `docs` ready for clasp |

Any `.js` file placed in `sheets/` or `docs/` becomes server code of that add-on.

## Adding a workflow

```js
PmuShell.registerWorkflow('mask', {
  async start(ctx) { /* first screen */ },
  async resume(run, ctx) { /* review again, then PmuFlow.continueRun with write and verify */ }
});
PmuShell.registerWorkflow('restore', { async start(ctx) {} });
```

`ctx` holds:

| Name | Use |
|---|---|
| `call(method, args)`, `host(method, args)` | storage library; open file. Both refuse to send a passphrase or unlocked key. |
| `chooseProject(next)` | project picker and passphrase screens, then `next()` |
| `project()` | the open project: `key`, `passphrase`, `keyText`, `keyDigest`, `canExtend`, `isNew`, `label`. Check `canExtend` before masking. |
| `keyRecord()` | the open file's key record, or `null` |
| `saveOutput({ built, write, verify, onStep })` | the whole save. `built` is from `PiiCore.buildNextKey`, or `null` if no label is new. `write(file)` fills the empty file. `verify(file)` must read it back and throw unless it is right. |
| `showDone(run)` | final screen |
| `run(message, work)`, `screen`, `el`, `p`, `note`, `button`, `link` | page helpers. They never use HTML from data. |

`host` methods: `info`, `readKeyRecord` (`{ record, place, problems }`), `addToKeyRecord`, `removeFromKeyRecord`, `showSharedProjectPicker`. Add your own reading and writing functions in `sheets/` or `docs/`.

**What a workflow must still do**

- Leave out only the tab or page named by `place`. If `problems` is not empty, stop. The shell already does this when the panel opens; check again before saving, since the file may have changed.
- Check that the original has not changed since review, just before calling `saveOutput`. The shell does not do this.
- Check a new project's name against the names found in the file (`checkProjectLabel` with the masking result), because at first only general patterns can be checked.
- Write contents to the masked file through the Sheets or Docs API with `drive.file`. `SpreadsheetApp.openById` does not work with the narrow permissions here. This adds an address to `urlFetchWhitelist`.
- With `spreadsheets.currentonly` and `documents.currentonly`, the original can be read only with `SpreadsheetApp` and `DocumentApp`. Google says these permissions are for Apps Script services only. If people chips or suggested edits cannot be read that way, a wider permission or a picker step may be needed. Settle this early.

## Key record in the original

A key tab (Sheets) or the last page of the last tab (Docs). It lists project name, project ID, which project is active, key version, a link to each masked copy and the date. It never holds a key.

It is recognized only if it carries the add-on's mark (sheet developer metadata, or a named range) *and* writing out what was read gives exactly the same text. In Sheets, any note, formula, dropdown, chart, image, drawing or foreign link also makes it unrecognized. In Docs, so does any image, foreign link, or text after it. An unrecognized record, or a tab or page with a similar name, stops the run and names the place. Comments on a key record cannot be detected.

## Choices made here

- Google's file picker needs a script from `apis.google.com`. It runs in its own window, which never holds a passphrase or file contents. The panel itself loads no outside script.
- A colleague picks twice, once only: the shared folder, then the project record. Reports say that picking a folder does not give an add-on the files in it.
- A new project is saved together with its first masked file, so there are no empty projects.
- The production build leaves out all test tools and needs a numbered library version.

## Commands

```
node --test addon/library/test/*.test.js addon/shell/test/*.test.js
node addon/shell/test/panel.browser.js     needs Playwright
node addon/shell/build.js test             needs config/test.local.json
```
