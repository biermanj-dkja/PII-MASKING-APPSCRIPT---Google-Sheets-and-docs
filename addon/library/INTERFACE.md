# Storage library: interface

A versioned Apps Script library that both add-ons use. It keeps project keys, the project record, the shared lock, masking runs and the user's private folders. It sees only encrypted keys. It never receives a passphrase, an unlocked key or file contents, and it logs nothing.

**Status:** tested only with stand-ins for Google's services. Nothing here has run inside Google. See [LIVE-TESTS.md](../LIVE-TESTS.md).

## Calling it

`PmuLibrary.handle(method, args, context)` is the only public function. It returns `{ ok: true, value }` or `{ ok: false, error: { code, message, details } }`. `message` is written for teachers.

The panel does not call it directly. It uses `ctx.call(method, args)` from [the shell](../shell/INTERFACE.md), which adds `context` (`kind` and the open file's ID) on the server.

| Method | Arguments | Returns |
|---|---|---|
| `listProjects` | | projects this user can open: `projectId`, `headFileId`, `label`, `matchingCode`, `ownedByMe`, `ownerName`, `canEdit`, `lastSaved`, `hasCopies` |
| `openProject` | `projectId`, `headFileId?`, `minKeyVersion?` | latest key (`keyVersion`, `keyText`, `keyDigest`), `canExtend`, `cannotExtendReason`, `folderUrl`, `sharing`, `versions`, `unfinishedRuns`. Finishes an interrupted save first. |
| `getKeyVersion` | `projectId`, `keyVersion` | `text`, `digest` of one version |
| `commitKey` | `projectId`, `headFileId?`, `keyVersion`, `text`, `digest`, `baseDigest` (`null` for a new project) | `savedText`, `runId`, `step`, `matchingCode`, `lockHeldMs` |
| `startRun` | `projectId`, `keyDigest` | same, for a run that needs no new label |
| `createMaskedFile` | `projectId`, `runId` | an empty private file: `fileId`, `url`, `name` |
| `advanceRun` | `projectId`, `runId`, `step` | the run |
| `findUnfinishedRun` | | this user's unfinished run for the open file, or `null` |
| `cleanUpRun` | `projectId`, `runId` | trashes the partial masked file; keeps the key |
| `outputFolderStatus`, `replaceOutputFolder` | `type`: `masked` or `restored` | `name`, `url`, `sharing` |
| `createRestoredFile` | `matchingCode?` | an empty private file outside the Masked folder |
| `checkPickedFolder`, `confirmPickedRecord` | `folderId`; `projectId`, `headFileId` | used by the file-picker window |
| `resaveLatestKey` | `projectId` | writes a deleted latest key file again |

Use `PmuFlow.saveOutput` in the shell instead of calling the save methods one by one.

Codes a workflow must handle: `conflict` (throw away the review, load the latest key, review again), `busy` (try again), `folder-not-private`, `project-unreachable`.

## What is kept in Drive

```
My Drive
  PII masking - project keys (keep private)
    <name> - project key/                     one folder per project; the owner may share it
      <name> - project record (do not edit).json
      <name>_v0001.pmkey.json                 one file per key version, never deleted or changed
  PII masking - Masked/
  PII masking - Restored (contains real names)/
```

Files are recognized by Drive properties and checked contents, not by name.

**Project record.** Holds the latest key version, a list of all versions, runs, and a copy of the latest *encrypted* key. The copy exists because of the narrow Drive permission: a colleague's add-on can read only files the colleague has picked, and every key version is a new file. The record keeps one file ID for life, so they pick it once. Each run holds a one-way code for the original, not a link to it.

**Steps of a save.** Under the lock: read the record and check it is still the reviewed version; write the whole encrypted key into the record as "pending"; write and check the version file; make it the latest and check the record. If a save stops partway, the next person to open the project finishes it from "pending". Finishing is safe because the key only adds labels.

**Steps of a run.** `key-saved`, `file-created`, `file-verified`, `pointer-saved`, `complete`. Steps cannot be skipped. `createMaskedFile` works only when the run's key is saved.

**When it refuses to add labels:** a damaged, copied, duplicated or trashed record; a record older than a key file it can see or than the original's own key record; two different key files with one version number; no edit access.

## The lock

The library uses its own script lock, one for the whole school. It waits up to 30 seconds.

- **What Google documents:** [Lock is a "not shared" resource](https://developers.google.com/apps-script/guides/libraries): the library has its own instance, and every script that uses the library uses that instance. [A script lock](https://developers.google.com/apps-script/reference/lock/lock-service) stops every user from running the protected part at the same time, and is released if the script ends.
- **What Google does not say:** whether this holds between two *installed Editor add-ons*, between different users, or between two versions of the library. Keep both add-ons on the same library version, and run live test 2.
- **Backstop:** the record is read again just before each change, and two key files with one number stop the project. This does not replace the lock. It cannot see a rival key file made by a colleague.

## Permissions

| Permission | Why |
|---|---|
| `drive.file` | Only files the add-on made or the user picked. |
| `script.external_request` | To read those files. With `drive.file`, `DriveApp` does not work, and Google's advanced Drive service is reported not to read file contents reliably. The manifest limits it to two Google Drive addresses. |

`drive.file` is not a restricted permission. The alternative, full `drive`, would remove the picker steps for colleagues but would let the add-on read every file in a teacher's Drive.

## Limits

- One key: 2,000,000 characters. The whole record: 5 MB, Google's documented limit for this kind of upload. Real speed at that size is not measured.
- A colleague cannot open an older key version made by someone else unless they pick that file. The latest key is always available and restores every earlier output.
- A masked file is only checked as private when it is made and when its run is completed.

## Recovery, in plain steps

| Problem | What to do |
|---|---|
| Latest key file deleted | Nothing is lost while the project record exists. The owner opens the project under *Projects and keys*, then *More details > Check the saved key file*, which saves it again. |
| Project record or folder deleted | Restore it from the Drive trash of the person who owns it. |
| Record damaged or edited | Restore an earlier version with "Manage versions" in Google Drive. If that version is older than keys in use, the add-on allows restoring but not adding labels. |
| Record gone for good | Any remaining `.pmkey.json` file can still be unlocked with the passphrase. The add-on will not rebuild a record from file names, because guessing the latest key could give one label two meanings. Start a separate project for new files. |

Google Drive empties its trash after a time. This is not a backup. Whether the school's own backup covers these files must be checked separately.
