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
| `sheets/panel/*.js`, `docs/panel/*.js` | the masking and restoring screens, added to that add-on's panel automatically |
| `sheets/panel/vendor/*.js`, `docs/panel/vendor/*.js` | outside libraries kept in the repository; loaded before the screens |
| `build.js`, `config/` | builds `dist/test` and `dist/production`, each with `library`, `sheets` and `docs` ready for clasp |

Any `.js` file placed in `sheets/` or `docs/` becomes server code of that add-on.

## Adding a workflow

```js
PmuShell.registerWorkflow('mask', {
  async start(ctx) { /* first screen */ },
  async resume(run, ctx) { /* review again, then PmuFlow.continueRun with write and verify */ },
  async done(run, ctx) { /* optional: last screen, for example with the download */ }
});
PmuShell.registerWorkflow('restore', { async start(ctx) {} });
```

`ctx` holds:

| Name | Use |
|---|---|
| `call(method, args)`, `host(method, args)` | storage library; open file. Both refuse to send a passphrase or unlocked key. |
| `chooseProject(next)` | project picker and passphrase screens, then `next()` |
| `project()` | the open project: `key`, `passphrase`, `keyText`, `keyDigest`, `canExtend`, `isNew`, `label`, `importKey`. Check `canExtend` before masking. A new project can start from a browser-app key: then `key` and `importKey` are set while `isNew` is true. Reuse `key.entries`, and pass `importKey: project.importKey` to `buildNextKey` for the first key. |
| `keyRecord()` | the open file's key record, or `null` |
| `saveOutput({ built, write, verify, onStep })` | the whole save. `built` is from `PiiCore.buildNextKey`, or `null` if no label is new. `write(file)` fills the empty file. `verify(file)` must read it back and throw unless it is right. |
| `showDone(run)` | final screen, or the workflow's own `done` |
| `run(message, work)`, `screen`, `el`, `p`, `note`, `button`, `link` | page helpers. They never use HTML from data. |

`host` methods: `info`, `readKeyRecord` (`{ record, place, problems }`), `addToKeyRecord`, `removeFromKeyRecord`, `showSharedProjectPicker`, `showThisFilePicker`, `showFileChooser`, `chosenFile`.

To add your own, define `hostMethods_()` once in a server file in `sheets/` or `docs/`. It returns `{ name: function (args) {} }`. It cannot replace the methods above. Throw `hostError_(code, message, details)` for anything the user should read; other errors become a general message.

`showThisFilePicker` lists only the open file. Once the user picks it, `drive.file` should cover it, so the Sheets or Docs API can read what `SpreadsheetApp` and `DocumentApp` cannot. The window tells them to choose **Continue** in the panel, so your screen needs that button, and must confirm access itself by reading the file. This has not been tried inside Google.

**What a workflow must still do**

- Leave out only the tab or page named by `place`. If `problems` is not empty, stop. The shell already does this when the panel opens; check again before saving, since the file may have changed.
- Check that the original has not changed since review, just before calling `saveOutput`. The shell does not do this.
- Check a new project's name against the names found in the file (`checkProjectLabel` with the masking result), because at first only general patterns can be checked.
- Write contents to the masked file through the Sheets or Docs API with `drive.file`. `SpreadsheetApp.openById` does not work with the narrow permissions here. This adds an address to `urlFetchWhitelist`.
- With `spreadsheets.currentonly` and `documents.currentonly`, the original can be read only with `SpreadsheetApp` and `DocumentApp`. Google says these permissions are for Apps Script services only. For anything those cannot read, such as people chips, use `showThisFilePicker` first.

## Choosing another file

`host('showFileChooser', { what: 'sheet' | 'doc' })` forgets any earlier choice and opens the picker. The window then tells the user to choose **Continue** in the panel. `host('chosenFile', { what })` returns `{ fileId, name }`, or `null` if nothing was chosen in the last ten minutes. The choice is kept in the user's temporary cache for that open file, because a file name can hold a student's name.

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
node addon/shell/test/panel.browser.js      needs Playwright
node addon/shell/test/picker.browser.js     needs Playwright
node addon/shell/build.js test             needs config/test.local.json
```
