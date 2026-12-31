# Requirements check

The combined code compared with the project instructions, December 31, 2026. Requirements not listed here are built and pass tests outside Google. **No requirement has been proven inside Google.**

## Done differently: please confirm

| Requirement | What was built | Why |
|---|---|---|
| Load no outside scripts | Google's file window loads one script from `apis.google.com`, in a window that never holds a passphrase, key or file contents. | Without it the add-ons would need permission for the user's whole Drive. |
| Prototype both Google's XLSX export and a browser-built file in the installed add-on, then choose | Only the browser-built file exists. The two were compared on paper. | Google's export stops at 10 MB and includes anything added after the check. Live tests B4 and E2 show whether the choice holds. |
| Save restored files in a private location the user confirms | The user confirms a fixed private "Restored" folder and cannot choose another. | The add-on can check that its own folder is private. |
| Offer to resume a failed run | If writing the masked copy did not finish, "Finish it" asks for a new review. In Docs it always makes a new copy. Later steps do resume. | A half-written file cannot be trusted. |
| Key folder holds one file per key version | It does. The project record also holds a copy of the latest **encrypted** key. | A colleague's add-on can open only files they picked, and each key version is a new file. The record keeps one file ID. |
| Preserve hidden status where feasible | Hidden tabs only. Hidden rows and columns are included and visible. | Kept simple. Hiding is not protection. |

## Not finished

| Requirement | State |
|---|---|
| Older key versions | A colleague cannot open an older version that someone else made. The latest version restores everything. |
| Project record deleted for good | A remaining key file still opens with its passphrase in principle, but the add-on has no screen for that. The project cannot be extended. |
| Supported size | Not measured. Tests E2 and E3. |
| Listing materials | Icons, banner, screenshots, privacy policy, terms and support page do not exist yet. |
| Vault or backup cover for key files | The school's administrator has to confirm it. |
| Production projects | Not created. Nothing was published or installed. |

## Can only be settled inside Google

| Question | Live test |
|---|---|
| Does the library's lock make both add-ons take turns, also between two people? | A3, A10, D3 |
| Can Sheets and Docs open the same project with the narrow Drive permission? | A2 |
| Does picking the open file let the add-on read people chips and suggested edits? | A4, A5 |
| Can a colleague use, and add to, a shared project? | A8, A9, D4 |
| Does Google's Word file include every document tab? | A6 |
| Do downloads work on a Chromebook, on Windows and in Edge without opening a window? | E1 |
| Will Google accept one listing with both add-ons in one Cloud project? | [Deployment, section 2](DEPLOYMENT.md#2-create-the-production-projects) |
| Can people use the installed add-on without view access to the library? | after a private installation |

## Rules kept from the browser app that you may want to change

- **Nine-digit numbers without dashes** are a warning, not a blocker, although one could be a Social Security number.
- **In Docs, only roster people found in the document** go into the project's key.

## Checked and found in order

- `original-app/` matches the uploaded originals byte for byte (six main files compared).
- No school name, domain or folder ID is in the add-on code, apart from the copyright line in `LICENSE`.
- The add-on code calls only Google Drive, Docs and Sheets addresses, and every address used in the combined test is in both manifests.
- A search for common kinds of keys, tokens and credentials in the files found none. This was a simple text search, not Gitleaks.
