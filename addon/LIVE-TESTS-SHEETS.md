# Trying the Sheets add-on inside Google

Nothing below has been run yet. Use **made-up data only**. This makes a private test copy. It does not publish or install anything for the school.

## Set up

1. Follow "Set up" in [LIVE-TESTS.md](LIVE-TESTS.md). In step 1 there, also turn on the **Google Sheets API**.
2. Do tests 1 and 2 in that file first.
3. Make a test spreadsheet with made-up people:
   - a tab with a Student ID (one starting with 00), first name, last name, a date, a score and a comment that mentions someone
   - a second tab with one of the names in its own name. Hide it.
   - a hidden column with a last name in it
   - a people chip (type `@` and choose yourself or a test account), a note, a comment, a link and a formula

## Try it

1. Open the test spreadsheet. Choose *Extensions > the test add-on > Create masked copy*.
2. Choose **Choose this file**, pick the spreadsheet, press *Select*, close the window, then choose **Continue**.
3. Check the list of tabs, start a new project, and confirm the columns on each tab.
4. Review what it found, then choose **Create masked copy**.
5. Choose **Download XLSX** and open the file.

## What to look for

| # | Check | It works if | If not |
|---|---|---|---|
| S1 | Step 2 above | It moves on to the list of tabs. | **Stop and tell us.** The permission plan depends on this. |
| S2 | People chip | The chip's name is masked or shown as a possible leak. Set its column to "Keep as-is" and it must be a blocker. | **Stop.** |
| S3 | Masked copy | Every tab is there in order, the hidden one is hidden, 00 is not lost, and no real name, note, comment, link or formula is in it. | **Stop.** |
| S4 | Download | A file is saved and no new tab or window opens. Excel opens it without a repair message. Tabs, order, values and the hidden tab match. | Note the browser and the message. |
| S5 | Edit the masked copy: type one of the real names in it, then download again from *Create masked copy* in the original. | The name is listed as a possible leak. | **Stop.** |
| S6 | Add a chart on its own tab to the original. | It stops and names the tab. | Note it. |
| S7 | Put a picture inside a cell (*Insert > Image > Insert image in cell*). | It stops and names the cell. | **Stop.** |
| S8 | Change a cell in the original while the review is open, then choose *Create masked copy*. | It says the original changed. | **Stop.** |
| S9 | *Restore edited copy* from the masked spreadsheet, from the .xlsx and from pasted text. Put `=1+1` as text in the masked copy first. | Real names are back, and `=1+1` is still text. | Note which one. |
| S10 | Close the panel while it is writing. Open it again. | It says the copy is unfinished. Try both *Finish it* and *Clean up*. | **Stop.** |
| S11 | A spreadsheet with about 5,000 rows, then 20,000. | It finishes. Write down the time and the size. | Note where it stopped. |
| S12 | A second teacher who was given the key folder and the masked file opens the masked file and restores it. | It works after picking the file once. | Note the message. |
| S13 | S1 to S5 on a Chromebook, in Chrome on Windows, and in Edge. | Same results. | Note the browser. |

A test copy can behave differently from an installed add-on, so repeat these after a private installation.
