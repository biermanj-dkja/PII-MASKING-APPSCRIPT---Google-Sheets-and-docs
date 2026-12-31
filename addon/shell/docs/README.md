# Google Docs workflow

Create masked copy, Download DOCX and Restore edited copy, for Google Docs.

**Status:** tested only with stand-ins for Google's services, in Node and in Chrome. **Nothing here has run inside Google.** See [LIVE-TESTS-DOCS.md](../../LIVE-TESTS-DOCS.md).

## How a document is read

`DocumentApp` has no way to show suggested edits, so documents are read with the Google Docs API. Google's published description says that service accepts the existing `drive.file` permission, for files the add-on made or the user picked. So the user picks the open document once in Google's picker. **The permission list did not change.** Two web addresses were added to the manifest's allowlist (`docs.googleapis.com`, `sheets.googleapis.com`), and both APIs must be turned on in the Cloud project.

| Content | What happens |
|---|---|
| Suggested edits, of any kind and in any part | Stops. The user accepts or rejects them first. |
| Equations, unknown content, unreadable chips, a changed key page | Stops and names the place. |
| Text, tables, headers, footers, footnotes, every tab and nested tab | Checked and rebuilt. |
| People chips, smart chips, dates, dropdowns | The visible text is kept and checked. The email, link and other choices behind it are left out. |
| Images, drawings, charts, tables of contents | Left out, with a note such as `[Image left out]` in their place, and listed. |
| Links | The text is kept. Every address is left out. |
| Comments | Counted and left out. Their text is not read, except in a masked copy about to be downloaded as a Word file, which would include them. |
| Document title | Never used. |

## Formatting

| Kept | Not kept (listed in the review) |
|---|---|
| tab order and nesting; heading levels; alignment, spacing, indents | customized heading styles, tab icons, bookmarks |
| bold, italic, underline, strikethrough, size, font, colors | links, private-font symbols |
| bulleted, numbered and checklists, with levels | unusual numbering, a list that continues after other text, ticked boxes |
| tables, cell colors, column widths, merged cells | borders, tables inside tables (text is kept) |
| page breaks, sections, page size and margins | columns, horizontal lines, page numbers, pageless layout |
| main header and footer | first-page, even-page and later-section ones (text moves to the end of the tab) |

## Files

| File | Content |
|---|---|
| `DocsApi.js` | server: reads and writes documents, reads roster Sheets, exports Word files. It refuses to write to the open document. |
| `panel/1-read.js` | Google's document to a simple model; anything unknown is a problem |
| `panel/2-write.js` | model to a new document. It never calculates where a table ends; it reads positions back from Google and stops if the layout differs |
| `panel/3-docx.js` | looks inside the Word file |
| `panel/4-steps.js` | the steps, without page code |
| `panel/5-mask.js`, `panel/6-restore.js` | screens |

The panel's guard refuses any field called `index`, because an unlocked key has one. Google's requests use that word for positions, so the panel says `at` and the server renames it.

## Choices made

1. **Only people found in the document are added to the key.** The shared logic would add the whole roster. A first pass finds who is mentioned, and every other roster value is dropped before labels are made.
2. **People chips count as names to mask**, and the user can untick them. They do not count as the required key, roster or list.
3. **An unfinished copy is not continued.** "Finish it" asks for a new review, moves the partial file to the trash and writes a new one. Its key version stays.
4. **The Word file is opened and checked before it is saved.** If any reviewed text is missing, for example a whole tab, or Google added a possible name, it is not saved.
5. **An edited masked copy can be downloaded** after each finding is ticked. Pictures, links and comments added since are listed, because the Word file would hold them.
6. **Restored files go to the "Restored" folder** after the user confirms. If writing fails, the user is told to delete the partial file, because the storage library has no call for that.

## Limits

- Word export: 10 MB, Google's documented limit. Documents: refused above 30 million characters of Google's own description of them. Real speed and size limits are not measured.
- The original can be read only by someone who can edit it, because it needs a key page and because others may not be shown suggestions.
