# Sheets add-on: masking, download and restoring

**Status:** tested only with stand-ins for Google's services, and in Chrome over the same stand-ins. **Nothing here has run inside Google.** [LIVE-TESTS-SHEETS.md](../../LIVE-TESTS-SHEETS.md) lists what must be tried there.

| File | Content |
|---|---|
| `SheetData.js` | server: lists tabs, reads cells, fills new empty files. It refuses to write to the open file. |
| `panel/10-data.js` | reading in blocks, preparing for PiiCore, writing, reading back, comparing |
| `panel/20-xlsx.js` | makes and reads .xlsx files |
| `panel/30-common.js` to `60-restore.js` | screens |
| `panel/vendor/` | SheetJS 0.20.3, the same file as in `original-app/`, with its license |

## Reading people chips without a wider permission

`SpreadsheetApp` has no documented way to read people chips, so it cannot tell a chip from ordinary text. The [Sheets API can](https://developers.google.com/workspace/sheets/api/guides/chips), and it [accepts `drive.file`](https://developers.google.com/workspace/sheets/api/scopes), but only for files the add-on made or the user picked. So the first time an original is masked, the user picks it once in Google's file window, which lists only that file.

- The permission list does not change. One address, `sheets.googleapis.com`, is added to the list of addresses the add-on may call, and the Google Sheets API must be turned on in the Cloud project.
- `drive.file` also allows changing a picked file. The code never writes to the original through the API; the key tab is written as before.
- **If picking turns out not to work inside Google**, the choice is between the `spreadsheets` permission (every spreadsheet the user can open) and stopping on nothing but what `SpreadsheetApp` can see, which would miss chips.

| Content | How it is found | What happens |
|---|---|---|
| People chips | Sheets API | Name and email are looked for on every tab. In a kept column, the name is a blocker. The chip is not copied. |
| Links, notes, dropdowns, formulas | Sheets API | Counted and left out. Email addresses behind links are looked for on every tab. |
| Words in number formats, values a format hides | Sheets API | Blockers |
| Pictures in cells | `SpreadsheetApp`, and `IMAGE` formulas | Stop, unless the column is removed or the row is above the header |
| Charts and pictures over cells | `SpreadsheetApp` | Counted and left out |
| Chart-only tabs, connected tabs, unknown kinds of tab | `SpreadsheetApp` | Stop, naming the tab |
| Comments | Not checked | Never copied. The review says so. |

## How values differ from the original app

The browser app read the results saved in an Excel file. This add-on reads what Google Sheets shows now.

| Topic | Excel file in the original app | Here |
|---|---|---|
| Formulas | the result saved when the file was last saved | the current result. `NOW`, `TODAY` or `RAND` can change during a review; the run then stops and says which tab changed. |
| Text shown | made by SheetJS from the value and format | made by Google, using the spreadsheet's own language and region |
| Dates | Excel day numbers | Google day numbers, the same for dates from March 1900 on. The new file gets the original's region and time zone. |
| Number formats | Excel's | Google's. If the new file shows a number differently, the reviewed text is saved instead. |
| Errors, loading cells | saved error text | current state. Both stop the run and list the cells. |
| Long numbers | may be shortened | an ID column showing 1.23E+11 stops the run |

## Download: which method

| | Google's own export | File built in the browser (chosen) |
|---|---|---|
| Content | the whole spreadsheet, including notes, links or charts someone added later | only cells that were just read and checked |
| Can the file change between check and download? | yes | no |
| Size | Google stops at [10 MB](https://developers.google.com/drive/api/v3/reference/files/export) | no Google export limit |
| Looks | keeps colors and column widths | plain |
| Extra code | none | SheetJS, which reading edited .xlsx files needs anyway |

This choice is **provisional**. Only the browser method was built, so the two were compared on documentation, not by running both. The live test must confirm that the panel may save a file without opening a window, on a Chromebook too, and find the largest file that works.

Measured in Node on a server, not a Chromebook: 500,000 cells took about 1.5 seconds to mask and 1 second to turn into an 8 MB file. Reading and writing through Google will take much longer and is not measured.

## Limits

- **About 19,000 different names, IDs and emails in one project**, estimated from the library's key size limit.
- Google allows about 60 Sheets requests a minute for each user. The add-on asks for about 20,000 cells at a time and waits when told to.
- Not kept: colors, column widths, merged cells, frozen rows, filters, hidden rows and columns (their contents are included). Hidden tabs stay hidden. If every tab to be masked is hidden, the first is shown, because a spreadsheet needs one visible tab.
- An Excel file opened in Google Sheets must first be saved as a Google spreadsheet.
- Pictures placed in cells of an edited masked copy are only noticed when that copy is the open file. They are never downloaded.
- Resuming an unfinished copy needs a fresh review. If the key or the names changed, the unfinished copy is moved to the trash and a new one is made.

## Choices made

1. A download always checks the masked copy again, even seconds after it was made, because someone may have edited it.
2. The download needs the project's passphrase if the panel was closed, because real names cannot be recognized without the key.
3. In that check, a column holding nothing but this project's labels is not reported just because its header says "First Name".
4. A column with people chips is first suggested as "Full name". The user still confirms it.
5. Restored tab names are real names again where a label stood in them. A neutral "Tab 3" stays.

6. The original is read three times: for the review, just before saving, and after the masked copy is written. A change at any point stops the run. This makes large files slower.

## Tests

```
node --test addon/shell/test/sheets.test.js
node addon/shell/test/sheets.browser.js     needs Playwright
```
