# Trying the Docs add-on inside Google

Nothing below has been run yet. Use **made-up names only**. This does not publish or install anything for the school.

## Set up

1. Follow "Set up" in [LIVE-TESTS.md](LIVE-TESTS.md). In its step 1, also turn on **Google Docs API** and **Google Sheets API**.
2. Make a blank Google Sheet with the columns First, Last and Student ID, and three made-up people. Set the ID column to *Format > Number > Plain text* and use an ID such as 00123.
3. Make a Google Doc that uses those names in a heading, a sentence, a table, a header, a footnote and the name of a second tab. Add a picture, a link, a comment and a people chip for yourself.
4. Start the Docs test copy with this document (step 6 of that page).

## Tests

| # | Do this | It works if | If not |
|---|---|---|---|
| 1 | *Extensions > (add-on) > Create masked copy*. Start a project. Choose *Choose this document*, pick it, close the window, then *Continue*. | The next screen asks who is in the document. Google asked for no permission beyond the four in the manifest. | **Stop.** This decides whether the narrow permissions are enough. Note the message. |
| 2 | Before going on, switch the document to *Suggesting*, change a word, and start again. | It stops and asks you to accept or reject the suggestion. | **Stop.** |
| 3 | Reject the suggestion and start again. Choose your Sheet, check the columns, then *Find and mask*. | The review lists the names, the left-out picture, link and comment, and the new tab name. | Note what is missing. |
| 4 | Choose *Create masked copy*. Open the copy. | No made-up name, link, picture or comment is in it. Headings, table, lists, footnote and both tabs look right. The original has only a new last page. | Note the message or the difference. |
| 5 | Choose *Download DOCX*. | One file is saved, no window opens, and Word or Google Docs shows both tabs' text. | If it says text is missing, Google leaves out some tabs, and downloads need another method. |
| 6 | Type one of the names into the masked copy, then download it again. | The name is listed. You can fix it, or tick it and go on. | Note it. |
| 7 | *Restore edited copy*. Choose the copy, tick the box, create it. | A new document in the "Restored" folder has the names back. | Note it. |
| 8 | Do test 4 again and close the panel while it writes. Open *Create masked copy*. | It says the copy is unfinished. *Finish it* and *Clean up* both work. | Note which. |
| 9 | Mask a second document with the same project. Restore both. | The same person has the same label in both. | Note it. |
| 10 | Mask a document of about 50 pages. Note the time. | It finishes. | Note the size and message. |
| 11 | Repeat tests 1, 4 and 5 on a Chromebook, in Chrome on Windows, and in Edge. | Same results. | Note the browser. |

Repeat tests 1, 5 and 9 after a real private installation, with two ordinary staff accounts. Test deployments can behave differently.
