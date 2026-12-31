# PII masking for Google Sheets and Google Docs

Two Google Editor add-ons for school staff. **Create masked copy** makes a new file in which student and staff names, IDs and emails are replaced by labels such as `First-1` or `ID-4`. **Restore edited copy** puts the real values back later, using a key protected by a passphrase.

The output is **pseudonymized**. Anyone with the key and its passphrase can reverse it, and small details may still identify someone. A person must read every masked file before it goes to an AI tool.

> **Status: not ready for school data.** Everything here has been tested outside Google with stand-ins for Google's services. **Nothing has been run inside Google yet.** Start with the [live-test guide](addon/LIVE-TESTS.md).

## Where to go

| You want to | Read |
|---|---|
| Try it for the first time, with made-up data | [Live-test guide](addon/LIVE-TESTS.md) |
| Use it, or train staff | [Using the add-ons](docs/USING.md) |
| See what it can and cannot do | [Features and limits](docs/FEATURES.md) |
| Release it to one school, update it or roll it back | [Deployment](docs/DEPLOYMENT.md) |
| Use it at a different school | [Other schools](docs/OTHER-SCHOOLS.md) |
| See how it compares with the project's requirements | [Requirements check](docs/REQUIREMENTS-CHECK.md) |
| See what changed | [Changelog](CHANGELOG.md) |

## Privacy in short

- Matching, masking, leak checks and encryption run in the add-on's panel, in the user's browser.
- **File contents pass through Google's script service, within Google.** They are not sent to any service outside Google Workspace.
- The passphrase and the unlocked key stay in the browser. Only encrypted keys are saved, in private folders in the user's own Drive.
- The add-ons never share a file or folder.
- The original is never changed, except for one added key record tab or page. That record holds links and version numbers, never a key.

## Folders

| Folder | Content |
|---|---|
| `addon/core/` | masking, leak checks, keys and restoring, run in the browser ([interface](addon/core/INTERFACE.md), [notes](addon/core/NOTES.md)) |
| `addon/library/` | Apps Script library that saves keys and holds the shared lock ([interface](addon/library/INTERFACE.md)) |
| `addon/shell/` | the menu, panel and build for both add-ons ([interface](addon/shell/INTERFACE.md)), with the [Sheets](addon/shell/sheets/README.md) and [Docs](addon/shell/docs/README.md) workflows |
| `original-app/` | the browser app this is based on, kept unchanged |

## Tests

These need Node.js 22.22.2 or newer. They use made-up data and stand-ins for Google, so passing them does not prove the add-ons work inside Google.

```
cd addon/core
npm ci
npm test
cd ../..
node --test addon/library/test/*.test.js addon/shell/test/*.test.js
```

Four optional checks click through the panels in Chrome and need Playwright: `panel`, `picker`, `sheets` and `docs-panel`, each run as `node addon/shell/test/<name>.browser.js`.

## License

MIT. See [LICENSE](LICENSE), and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for SheetJS, Redactor and Shush.
