# Trying the shell and the lock inside Google

Nothing below has been run yet. Use **made-up data only**, in a blank test Sheet and a blank test Doc. This makes a private test setup. It does not publish or install anything for the school.

You need about an hour, a computer with [Node.js](https://nodejs.org), and permission to create a Google Cloud project. For tests 4 and 5 you also need a second ordinary staff account.

## Set up

1. **Cloud project.** At [console.cloud.google.com](https://console.cloud.google.com), create a project named `PII masking test`. Under *APIs & Services > Library*, turn on **Google Drive API**, **Google Picker API**, **Google Sheets API** and **Google Docs API**. Set up the consent screen with audience **Internal**. Note the project **number** (not the ID).
2. **Apps Script access.** At [script.google.com/home/usersettings](https://script.google.com/home/usersettings), turn on the Apps Script API.
3. **Three script projects.** At [script.google.com](https://script.google.com), make three new projects: `PMU library TEST`, `PMU Sheets TEST` and `PMU Docs TEST`. In each one, open *Project Settings*, copy the **Script ID**, and under *Google Cloud Platform project* enter the project number from step 1.
4. **Settings file.** Copy `addon/shell/config/example.json` to `addon/shell/config/test.local.json`. Paste in the three script IDs and the project number. Leave `libraryVersion` as `"1"`. This file is not committed.
5. **Build and upload.** From the `addon` folder:
   ```
   npm install -g @google/clasp
   clasp login
   node shell/build.js test
   (cd shell/dist/test/library && clasp push -f)
   ```
   In the library project, choose *Deploy > New deployment > Library* to make version 1. Then:
   ```
   (cd shell/dist/test/sheets && clasp push -f)
   (cd shell/dist/test/docs && clasp push -f)
   ```
6. **Start a test copy.** In the Sheets script project, choose *Deploy > Test deployments*, add an **Editor add-on** test, pick your blank test Sheet, and execute it. Do the same in the Docs project with your blank test Doc. The menu is under *Extensions*.

After changing library code, make a new library version and put its number in `test.local.json`. Then build and push both add-ons again.

## Tests

| # | Do this | It works if | If not |
|---|---|---|---|
| 1 | Sheet: *Test tools > Save once*. | It says version 1 was saved. Drive has a private key folder and an empty masked file. The Sheet has a key record tab. Google asked only for the four permissions in the manifest. | Note the message. |
| 2 | **Lock.** Open *Test tools* in the Sheet and the Doc side by side. Press *Reset* in one. Press *Start 20 turns* in both, within a few seconds. When both finish, press *Show lock result*. Do it three times. | It says PASSED each time, with a counter of 40. | **Stop.** If it says FAILED, the design needs a different lock before anyone uses it. If NOT PROVEN, start them closer together. |
| 3 | Sheet: press *Stop after the key*. Close the panel, open *Create masked copy*, and choose *Clean up*. Then press each of the other *Stop after* buttons (each starts a new practice project); after each one, close the panel and open *Create masked copy*. For *check* and *key record*, choose *Finish it*. | It always says the copy is unfinished. Clean up trashes the file. Finish it ends normally. | Note which button. |
| 4 | **Second teacher, before sharing.** Share the test script projects with a second ordinary account as Viewer. With that account, run the add-on in its own blank Sheet and open *Projects and keys*. | The first teacher's project is not listed. | **Stop.** |
| 5 | **Second teacher, after sharing.** Share only the project's key folder with them, as Editor. They choose *Open a project a colleague shared* and pick the folder, then the record. | The project opens with `practice passphrase only`. The first teacher keeps the test 1 panel open and presses *Save once* again there; the second teacher then sees the new version without picking anything. | This decides whether the narrow Drive permission is enough. |
| 6 | Run test 2 again with the first teacher in the Sheet and the second in the Doc. | PASSED. | **Stop.** |
| 7 | Doc: *Save once*, then *Projects and keys*. | The Sheet's project is in the list. | The two add-ons may not share files, even in one Cloud project. |
| 8 | Repeat test 1 on a Chromebook, in Chrome on Windows, and in Edge. | Same as test 1. | Note the browser. |

These tests use a test deployment. Installed add-ons can behave differently, for example in who needs access to the library, so tests 2, 4, 5 and 6 must be repeated after a real private installation.

## Clean up

Move the test key folder, the Masked folder and the test files to the Drive trash. Keep the script projects for the next round.
