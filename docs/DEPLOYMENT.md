# Deployment for one school

How to go from a tested copy to a private installation, and how to update or undo it. **None of this has been carried out yet.** The steps were checked against Google's documentation on December 31, 2026. Google renames screens often, so follow the linked page where it differs.

**Before you start**

- The [live tests](../addon/LIVE-TESTS.md) have passed, above all Part A.
- Someone with authority at the school has approved publishing and installing.
- A person other than the author has reviewed the code being released.

**You need** a school Google account that can create Cloud projects, and a Google Workspace administrator for the installation. Google asks that whoever publishes has edit access to the scripts and is in the same domain as their owner ([source](https://developers.google.com/workspace/add-ons/how-tos/editor-publish-overview)). Use an account the school will keep, not that of someone who may leave.

## 1. Keep test and production apart

| | Test | Production |
|---|---|---|
| Cloud project | `PII masking TEST` | a new one, `PII masking` |
| Script projects | three, ending in `TEST` | three new ones |
| Settings file | `config/test.local.json` | `config/production.local.json` |
| Build | `node shell/build.js test` | `node shell/build.js production` |
| Test tools in the menu | yes | no |

The two settings files hold this school's IDs. Git ignores them. Never commit them.

## 2. Create the production projects

Repeat steps 2 to 4 of the [live-test guide](../addon/LIVE-TESTS.md#setup-once) with new projects and the production names.

- **Both add-ons must use the same standard Cloud project.** With the narrow Drive permission, that is what should let Docs open a project made in Sheets.
- Set the audience to **Internal**. Google says internal apps do not need its review for sensitive or restricted permissions ([source](https://developers.google.com/workspace/marketplace/configure-oauth-consent-screen)).

> **Check this early.** Google's pages do not agree here. One says a published add-on ["must have its own standard project"](https://developers.google.com/apps-script/guides/cloud-platform-projects). Another explains how to [list several integrations together](https://developers.google.com/workspace/marketplace/list-multiple-app-integrations) and says to put them all in the same Cloud project. This plan follows the second: **one listing that holds both add-ons**. If Google refuses it, stop. Separate Cloud projects would probably stop the two add-ons from sharing keys.

### Permissions

These four, exactly as in both add-ons' `appsscript.json`. For each add-on, the first is the one for its own editor.

| Permission | Why |
|---|---|
| `spreadsheets.currentonly` or `documents.currentonly` | the file the user has open, to add the key record |
| `drive.file` | only files the add-on made or the user picked. Google lists it as [non-sensitive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). |
| `script.container.ui` | showing the panel |
| `script.external_request` | calling Google's Drive, Docs and Sheets services. `urlFetchWhitelist` in the manifest limits it to those addresses. |

## 3. Build and upload

Use a computer with Node.js 22.22.2 or newer. Start from a clean copy of the release tag. In the repository folder:

```
npm install -g @google/clasp@3.4.1
clasp login
cd addon/core
npm ci
npm test
cd ../..
node --test addon/library/test/*.test.js addon/shell/test/*.test.js
cd addon
```

**The library first**

1. Run `node shell/build.js production`.
2. In `shell/dist/production/library`, run `clasp push -f`.
3. In the script editor, choose **Deploy > New deployment**, select type **Library**, and note the version number.
4. Share the library's script project with everyone who will use the add-ons, as **Viewer**. Google says potential users of a library need [at least view access](https://developers.google.com/apps-script/guides/libraries). It does not say whether that applies to people who only use an installed add-on, so test with an ordinary account. The library holds no keys, names or passphrases.

**Then the add-ons**

1. Put that version number in `libraryVersion` in `production.local.json`, and run `node shell/build.js production` again.
2. In `shell/dist/production/sheets`, run `clasp push -f`. Do the same in `docs`.
3. In each script project, choose **Deploy > New deployment**, select type **Add-on**, and note the version number.

**Both add-ons must use the same library version**, because the shared lock lives in the library.

Write down for each release: date, Git tag, library version, Sheets version, Docs version, who reviewed it, and who approved it.

## 4. Private Marketplace listing

In the production Cloud project, turn on the **Google Workspace Marketplace SDK**.

**App Configuration** ([Google's steps](https://developers.google.com/workspace/marketplace/sdk))

1. **Visibility: Private. This cannot be changed after you save it.**
2. Installation: **Admin Only Install** is the safer choice for a pilot.
3. Under app integrations, select both the **Sheets add-on** and the **Docs add-on**. Give each its script ID and version number.
4. List the permissions of both add-ons, so five in all.

**Store Listing** ([Google's steps](https://developers.google.com/workspace/marketplace/create-listing)). You need:

- a name of at most 50 characters, without "Google" or a Google product name
- a short and a detailed description. Say that the listing holds two add-ons, that the output is pseudonymized, and that a person must review it.
- icons of 32x32 and 128x128 pixels, a banner of 220x140, and at least one screenshot (1280x800 recommended). Take screenshots with made-up data only.
- links to terms of service, a privacy policy and support. **The school has to supply these.**

A private listing is available to your organization as soon as you submit it, without Google's review.

## 5. Installation by the administrator

1. In the Admin console, open **Apps > Google Workspace Marketplace apps > Apps list** and choose **Install app**. The listing is under *Internal apps*.
2. Choose **Admin install**, and read the permissions.
3. Choose **Certain groups or organizational units** and pick a small pilot group first.

Changes can take up to 24 hours ([source](https://knowledge.workspace.google.com/admin/apps/install-marketplace-apps-for-your-organization)). Then repeat the tests listed under *After a private installation* in the live-test guide.

**Before wider use, ask the administrator:**

- **Can deleted key files be recovered, and for how long?** Drive empties its trash after 30 days, and an administrator can restore files for [up to 25 days](https://knowledge.workspace.google.com/admin/drive/recover-deleted-files-and-folders-for-drive-users) after that. Restored items must be shared again.
- **Does the school's Vault policy or backup cover the key files?** Vault applies retention rules. It is not a backup, and Google says it does not retain folders. Do not count on it to put a key folder back.
- **What happens to a teacher's keys when they leave?** Google allows 20 days to restore the Drive files of a deleted account. Move ownership of project folders first.

## 6. Bring staff on board

1. Name one contact person for questions.
2. Walk the pilot group through [Using the add-ons](USING.md) with a made-up file.
3. Make sure everyone can answer these: Why must I read a masked file before giving it to an AI tool? What happens if I forget the passphrase? What am I sharing when I share a key folder?
4. Widen the group only after the pilot group has restored files successfully.

## 7. Update

1. Test the change in the test projects. Add it to [CHANGELOG.md](../CHANGELOG.md), change `VERSION` in `addon/shell/build.js`, and tag the release.
2. Build and upload as in section 3. If the library changed, make its new version first.
3. In each add-on, choose **Deploy > Manage deployments > Edit > New version > Deploy**. Google advises against *New deployment* for updates ([source](https://developers.google.com/workspace/add-ons/how-tos/update-published-add-on)).
4. Put the new version numbers in the Marketplace SDK's App Configuration and save. **Update both add-ons together.**

If the permissions changed, update them on the App Configuration page too, and have the administrator approve them again.

## 8. Roll back

1. In the Marketplace SDK's App Configuration, put back the earlier version numbers of **both** add-ons and save. Each earlier version already names the library version it was built with.
2. Check with a made-up file that a masked copy can be made and restored.

Google does not describe rolling back an Editor add-on, so **practice this once during the pilot**.

- Never delete an old library version that a released add-on uses.
- **Never roll back across a change to the key or project record format.** An older version would refuse the newer files. Version 0.1.0 is the first, so this does not apply yet.
- To stop all use, the administrator turns the app off for everyone in the Admin console. Unpublishing also takes access away from people who installed it ([source](https://developers.google.com/workspace/marketplace/manage-app-listing)). Neither removes keys or files from Drive.

## 9. Keep secrets and student data out of GitHub

`.gitignore` already covers keys, spreadsheets, Word files, masked and restored files, credentials, clasp files and the local settings files.

- **On GitHub:** open **Settings > Advanced Security** and turn on secret scanning and push protection, if they are available for the repository.
- **Before each release:** install [Gitleaks](https://github.com/gitleaks/gitleaks) and run `gitleaks git -v` in the repository folder. It checks the whole history.
- **These tools look for passwords and tokens, not student data.** Look through the changed files yourself, screenshots included.
- If something was committed by mistake, treat it as exposed. Deleting the file is not enough, because Git keeps the history.
