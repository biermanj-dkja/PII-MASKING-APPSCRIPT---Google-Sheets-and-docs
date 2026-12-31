# Changelog

## Unreleased (0.1.0)

First version of the add-ons. **Not yet run inside Google.**

### Added

- The original browser app, unchanged, in `original-app/`.
- `addon/core/`: the browser app's masking, leak-check and restore rules for many tabs at once, and key format version 2, which adds a project ID and key version. Version 1 keys can still be read.
- `addon/library/`: private project folders, one file per key version, the project record, the shared lock and the order of saving.
- `addon/shell/`: the menu, panel, project picker, passphrase screens, unfinished-copy screens and the test and production builds.
- Google Sheets: tab and column review, masked copy, .xlsx download, and restoring from a spreadsheet, an .xlsx file or pasted text.
- Google Docs: names from a project, a roster Sheet or a typed list; masked copy, .docx download, and restoring from a document or pasted text.
- A new project can start from a key made by the browser app, so its labels carry over.
- A test that uses both add-ons on one project and restores every file with the newest key.
- One live-test guide, and the documents in `docs/`.

### Fixed while combining the parts

- The Docs add-on's manifest left out a Google Drive address that the storage library uses.
- The Sheets add-on now checks again, after writing, that the original has not changed.
- The project picker explains what to do when a file's project cannot be opened.
- A deleted key file can be saved again from the project screen.
