# Live-test guide

This guide takes you from the code on GitHub to a private test copy of both add-ons, then through the tests. You do not need to know how to program.

- **Nothing here has been run inside Google yet.** The code has only been tested with stand-ins for Google.
- **Use made-up people only**, never a real class list.
- This does not publish or install anything for the school.

**Time (estimates):** about an hour for setup, then an hour for Part A. **Stop after Part A and report the results.** They decide whether the design holds. Parts B to E can wait for another day.

**You need**

- a Windows or Mac computer for setup (a Chromebook is fine for the tests)
- your school Google account, with permission to create a Google Cloud project
- a second ordinary staff account for tests A7 to A10

---

## Setup, once

### 1. Get the code

1. Install the current LTS version of [Node.js](https://nodejs.org) (22.22.2 or newer).
2. On GitHub, open the branch you were told to test. Choose **Code > Download ZIP** and unzip it.

### 2. Make a Google Cloud project

1. At [console.cloud.google.com](https://console.cloud.google.com), create a project named `PII masking TEST`. Choose your school as the organization.
2. Under **APIs & Services > Library**, turn on these four: **Google Drive API**, **Google Sheets API**, **Google Docs API**, **Google Picker API**.
3. Open **Google Auth platform > Branding**, choose **Get started**, and fill in a name and your email. For **Audience**, choose **Internal**.
4. On the project's home page, write down the **project number**. It is all digits. It is not the project ID.

### 3. Make three script projects

1. At [script.google.com/home/usersettings](https://script.google.com/home/usersettings), turn on the **Apps Script API**.
2. At [script.google.com](https://script.google.com), make three new projects: `PMU library TEST`, `PMU Sheets TEST` and `PMU Docs TEST`.
3. In each one, open **Project Settings** (the gear):
   - Copy the **Script ID** and note which project it belongs to.
   - Under **Google Cloud Platform (GCP) Project**, choose **Change project**, enter the project number, and choose **Set project**. All three must use the same number.

### 4. Fill in the settings file

In the unzipped folder, open `addon/shell/config`. Copy `example.json` and name the copy `test.local.json`. Open it in a text editor and paste in the three script IDs and the project number, keeping the quotation marks. Leave `libraryVersion` as `"1"` and `pickerApiKey` empty.

### 5. Build and upload

Open **Command Prompt** (Windows) or **Terminal** (Mac). Type `cd`, a space, then drag the unzipped folder's `addon` folder onto the window and press Enter. Then enter these one line at a time:

```
npm install -g @google/clasp@3.4.1
clasp login
node shell/build.js test
cd shell/dist/test/library
clasp push -f
```

`clasp login` opens your browser. Sign in with your **school** account.

Now give the library a version number. In the browser, open `PMU library TEST` and choose **Deploy > New deployment**. Next to *Select type*, choose **Library**, then **Deploy**. This makes version 1.

Back in the same window:

```
cd ../sheets
clasp push -f
cd ../docs
clasp push -f
```

### 6. Make the test files

| File | What to put in it |
|---|---|
| **Blank Sheet** and **Blank Doc** | Nothing. They are for the lock and save tests. |
| **Class Sheet** | See below. |
| **Class Doc** | See below. |

**Class Sheet**, first tab. Set the Student ID column to *Format > Number > Plain text* before typing.

| Student ID | First Name | Last Name | Score | Comments | Counselor |
|---|---|---|---|---|---|
| 00123 | Zelda | Quimby | 91.5 | Zelda helped Ottoline. | type `@` and choose yourself |
| 00124 | Ottoline | Marchbanks | 88 | Doing well | |

Then add:
- a note on one cell and a comment on another, each with a made-up name in it
- a link whose address contains a made-up name
- a formula, such as an average of the scores
- a second tab named `Zelda notes` with a few words in it. Hide it.
- Hide the Last Name column.

**Class Doc**: use Zelda, Quimby and 00123 in a heading, a sentence, a table, a header and a footnote. Add a second document tab with `Zelda` in its name and a sentence in it. Add a picture, a link, a comment, and a people chip for yourself.

### 7. Start the add-on in a file

An unpublished add-on only appears in a window you open like this. Do it once for each of the four files.

1. Open `PMU Sheets TEST` (for Sheets) or `PMU Docs TEST` (for Docs) and choose **Deploy > Test deployments**.
2. Next to *Select type*, choose **Enable deployment types** (the gear), then **Editor add-on**.
3. Choose **Create new test** or **Add test**. Pick **Latest code**, set *Config* to **Installed and enabled**, choose the file, and choose **Save test**.
4. Select the saved test and choose **Execute**. The file opens in a new tab with the add-on under **Extensions**.

The first time, Google asks for permission. It should ask only for: the file you have open, files you use with this app, showing a panel, and connecting to an external service. That last one is how the add-on reaches Google's own Drive, Docs and Sheets services. **If it asks to see all your Drive files, stop and report it.**

---

## Part A: tests that could change the design

Do these first and in order. Write down **pass** or **fail**, and copy any message exactly.

| # | Do this | Pass if | If it fails |
|---|---|---|---|
| **A1** | **Saving works at all.** Blank Sheet: *Extensions > (add-on) > Test tools*, then **Save once**. | It says practice key version 1 was saved. The Sheet has a new key record tab. Your Drive has a project keys folder and a Masked folder, both private. | Nothing else will work. Stop and report the message. |
| **A2** | **Both add-ons see one project.** Blank Doc: open *Projects and keys*. Then open *Test tools* and choose **Save once**. | `practice-project` from the Sheet is listed. Saving works in the Doc too. | Sheets and Docs could not share a project. Report it, and still do A3 to A6. |
| **A3** | **Shared lock.** Put Blank Sheet and Blank Doc side by side, both on *Test tools*. Press **Reset** in one. Press **Start 20 turns** in both within a few seconds. When both finish, press **Show lock result**. Do it three times. | It says **PASSED** each time, with a counter of 40. | **FAILED**: the design needs another lock before anyone uses it. **NOT PROVEN**: they did not overlap, so start them closer together. |
| **A4** | **Picking the open Sheet.** Class Sheet: *Create masked copy > Choose this file*. Pick it, press *Select*, close the window, then **Continue**. | It shows "Tabs in this file" and lists both tabs, with the second marked hidden. | The add-on cannot see people chips with these narrow permissions. See "If Google's file window shows an error" below, then report it. |
| **A5** | **Picking the open Doc.** Class Doc: *Create masked copy > Start a new project*. Then *Choose this document*, pick it, close the window, and **Continue**. | It shows "Who is in this document?" | Same as A4, for Docs. |
| **A6** | **Word file with several document tabs.** Carry on from A5. Type `Name: Zelda Quimby` and `ID: 00123` on two lines, choose **Find and mask**, review, and **Create masked copy**. Then **Download DOCX**. | One Word file is saved, no window opens, and it holds the text of **both** document tabs. | If it says the Word file does not hold all of the text, Google leaves out tabs and downloads need another method. |
| **A7** | **A colleague, before sharing.** Share all three script projects with the second account (start with Viewer). As that person, make a blank Sheet, start the add-on in it as in step 7, and open *Projects and keys*. | Your projects are **not** listed. | **Stop.** Report it. If they cannot start the test, make them an Editor of the script projects and note that you had to. |
| **A8** | **A colleague, after sharing.** Blank Sheet, *Test tools*: press **Save once** and leave the panel open. In Drive, open `PII masking - project keys (keep private)` and share **only** the newest `practice-project` folder with the second account, as Editor. They choose **Open a project a colleague shared**, pick the folder, then the record file, close the window, and choose **Refresh this list**. They open the project with the passphrase `practice passphrase only`. Then you press **Save once** again. They choose **Lock and go back** and open it again. | It says the key holds 1 label the first time and 2 the second, and they did not have to pick anything again. | The narrow Drive permission is not enough for sharing, and the design must change. |
| **A9** | **A colleague adds to the project.** In their blank Sheet they type `First Name` in A1 and `Barnaby` in A2, then make a masked copy with that same shared project. Afterward you open the project from *Projects and keys*. | Their copy finishes, and you see 3 labels. | Same as A8. |
| **A10** | **Lock with two people.** Do A3 again with you in the Sheet and the colleague in a Doc of their own. | **PASSED** three times. | Same as A3. |

**If Google's file window shows an error about a developer key:** in the Cloud project, open **APIs & Services > Credentials > Create credentials > API key**. Restrict it to the **Google Picker API** and to the website `https://docs.google.com/*`. Paste it into `pickerApiKey` in `test.local.json`, then repeat step 5 from `node shell/build.js test` for the Sheets and Docs add-ons. Google's documentation always shows a key, but does not say it is required.

### Stop here and report

Send the list of passes and fails with the exact messages. Screenshots are fine, because everything is made up.

---

## Part B: Google Sheets

Use Class Sheet. Start from A4 and carry on: start a new project, confirm the columns on each tab, review, and choose **Create masked copy**.

| # | Do this | Pass if |
|---|---|---|
| B1 | Look at the review before creating the copy. | Hidden tab, hidden column, note, link and formula are all mentioned. "Zelda notes" gets a new tab name. |
| B2 | On the way, set the Counselor column to "Keep as-is". | Your name from the people chip is a possible leak that blocks the copy. Mask it to go on. |
| B3 | Open the masked copy and search it for every made-up name. | None is there. All tabs are there in order, the hidden one is hidden, and there are no notes, comments, links or formulas. |
| B4 | **Download XLSX** and open it in Excel. | One file, no new window, no repair message. Tabs, order, values and the hidden tab match. |
| B5 | Type `Zelda` into the masked copy. In Class Sheet, open *Create masked copy* and download that copy again. | `Zelda` is listed as a possible leak, and you can still download after looking at it. |
| B6 | Add a chart on its own tab to Class Sheet and start again. Then remove it, and put a picture inside a cell. | It stops both times and names the tab or cell. |
| B7 | Change a cell in Class Sheet while the review is open, then choose **Create masked copy**. | It says the original changed and saves nothing. |
| B8 | Type `=1+1` as text (start with an apostrophe) in the masked copy. Then use *Restore edited copy* three ways: the masked spreadsheet, the .xlsx, and pasted text. | Real names are back in a new file in the "Restored" folder. `=1+1` is still text, and 00123 kept its zeros. |

## Part C: Google Docs

| # | Do this | Pass if |
|---|---|---|
| C1 | Switch Class Doc to *Suggesting*, change a word, and start a masked copy. Then reject the suggestion. | It stops and asks you to accept or reject the suggestion. |
| C2 | Start again. This time choose Class Sheet as the source of names and check its columns. | The review lists the names, the picture, link and comment that are left out, and the new tab name. |
| C3 | Open the masked copy and read it through. | No made-up name, link, picture or comment. Headings, table, list and footnote look right. Class Doc itself has only a new last page. |
| C4 | Type `Zelda` into the masked copy, then download it again. | `Zelda` is listed, and you can fix it or tick it and go on. |
| C5 | *Restore edited copy*. | A new document in the "Restored" folder has the names back. |
| C6 | Mask a second Doc and a second Sheet with the **same** project, then restore all of them. | The same person has the same label in every file, and every file is restored. |

## Part D: interrupted work and two people

| # | Do this | Pass if |
|---|---|---|
| D1 | Blank Sheet, *Test tools*: press each **Stop after** button in turn. After each one, close the panel and open *Create masked copy*. | It always says the copy is unfinished. After "the check" and "the key record", **Finish it** works. After the others, **Clean up** moves the file to the trash. |
| D2 | Close the panel while a real masked copy is being written, in Sheets and then in Docs. Open it again. | The same, and never "finished". |
| D3 | With one project, review a Sheet and a Doc at the same time, each with a new person. Finish one, then the other. | The second is told the project changed and must review again. No label stands for two people. |
| D4 | Share the key folder and a masked copy with the second account. They restore the masked copy. | It works after they pick the project and the file once. |
| D5 | *Projects and keys*, unlock a project, *More details > Check the saved key file*. Then delete the newest `.pmkey.json` file and do it again. | First it is in place, then it is saved again. |

## Part E: browsers and size

| # | Do this | Write down |
|---|---|---|
| E1 | A4, A6, B3 and B4 in Chrome on a Chromebook, Chrome on Windows, and Edge. | Any difference, and whether each download worked. |
| E2 | A made-up Sheet of 5,000 rows, then 20,000. | The time for each, and where it stopped if it did. |
| E3 | A made-up Doc of about 50 pages. | The time, and any message. |

## After a private installation

A test copy can behave differently from an installed add-on. After a [private installation](../docs/DEPLOYMENT.md), repeat **A4 to A6, B3, B4, C3, C6, D3 and D4** with two ordinary staff accounts, neither of them an owner of the script projects. The production version has no *Test tools*, so D3 is what checks the lock there. Do D3 several times.

## If you get new code

Download it, copy your `test.local.json` into the new `config` folder, and repeat step 5. If the library changed, choose **Deploy > New deployment** again and put the new number in `libraryVersion` **before** you build the add-ons.

## Clean up

Move the test key folders, the Masked and Restored folders and the test files to the trash. Keep the script projects for the next round.
