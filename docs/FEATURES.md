# Features and limits

**Yes** means built and tested outside Google with stand-ins. **Nothing in this table has been proven inside Google yet.**

| | Google Sheets | Google Docs |
|---|---|---|
| **Where names come from** | columns the user confirms, on every tab | a project's key, a roster Sheet, a typed list, people chips |
| **Hidden content** | Yes: hidden tabs, rows and columns, and filtered-out rows | Not applicable. Nested document tabs are included. |
| **Tabs** | All, in order. Hidden tabs stay hidden. | All, with their order and nesting |
| **People chips** | Name and email are looked for. The chip becomes text. | Same |
| **Links** | Address left out. Email addresses behind links are looked for. | Address left out and checked |
| **Comments** | Never copied. Not counted. | Never copied. Counted in the review. |
| **Notes, formulas, dropdowns** | Left out. Formulas give their current result. | Dropdown's visible text kept |
| **Pictures** | A picture in a cell stops the run unless its column is removed. Floating ones are left out and counted. | Left out, marked in place and listed |
| **Stops the run** | chart-only and connected tabs, errors, loading cells, shortened IDs such as 1.23E+11 | suggested edits, equations, content the add-on does not know |
| **Original changed during the run** | Stops, before and after writing | Same |
| **Leak check** | Before writing, after writing, before each download | Same |
| **Kept** | values and number formats of unmasked numbers and dates | headings, lists, tables, basic text formatting, main header and footer, footnotes, page setup |
| **Not kept** | colors, column widths, merged cells, frozen rows, filters, hidden rows and columns (their contents are included) | table borders, nested tables, columns, page numbers, bookmarks, custom heading styles |
| **Download** | .xlsx built in the browser from checked cells | .docx made by Google, opened and checked before it is saved |
| **Restore from** | masked spreadsheet, .xlsx, pasted text | masked document, pasted text |
| **Not offered** | CSV, changing a passphrase | restoring straight from a .docx, changing a passphrase |

## Limits

| Limit | Value | Basis |
|---|---|---|
| Names, IDs and emails in one project | about 19,000 different ones | estimate from the library's key size limit |
| Word download | 10 MB | Google's documented export limit |
| Spreadsheet size | not known yet | measure in live test E2 |
| Document size | not known yet | measure in live test E3 |

## What it can miss

- Names nobody listed, misspellings, nicknames, and details that identify someone without naming them.
- **Text inside pictures.** It is never checked. Pictures are left out.
- **A Social Security number typed as nine digits with no dashes** is only a warning, as in the browser app, because other school IDs also have nine digits.

## Both add-ons

- **The first use of each file takes an extra step:** the user picks it in Google's file window.
- **Google's file window loads one script from Google** (`apis.google.com`). It runs in a separate window that never holds a passphrase, a key or file contents. The panel loads no outside script.
- **Permissions requested:** the open file, files made by or picked for the add-on, showing a panel, and calling Google's own services by web address. The add-ons cannot list a user's whole Drive.

More detail: [Sheets](../addon/shell/sheets/README.md), [Docs](../addon/shell/docs/README.md), [storage](../addon/library/INTERFACE.md).
