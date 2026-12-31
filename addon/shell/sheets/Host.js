/** Google Sheets: the open spreadsheet, and its key tab. */

var KEY_TAB_MARK = 'pmu-key-record';

function host_() {
  return {
    kind: 'sheets',
    ui: function () { return SpreadsheetApp.getUi(); },
    fileId: function () { return SpreadsheetApp.getActiveSpreadsheet().getId(); },
    findKeyRecords: findKeyTabs_,
    writeKeyRecord: writeKeyTab_
  };
}

function findKeyTabs_() {
  var records = [], problems = [];
  SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach(function (sheet) {
    var marked = sheet.getDeveloperMetadata().some(function (m) { return m.getKey() === KEY_TAB_MARK; });
    if (!marked) {
      if (KeyRecord.looksSimilar(sheet.getName())) problems.push({ place: sheet.getName(), reason: 'Its name looks like a key record, but this add-on did not make it.' });
      return;
    }
    var record = readKeyTab_(sheet);
    if (record) records.push({ record: record, place: { sheetId: sheet.getSheetId(), name: sheet.getName() } });
    else problems.push({ place: sheet.getName(), reason: 'It started as a key record, but it was edited or holds something else.' });
  });
  return { records: records, problems: problems };
}

/** The record, or null if the tab holds anything besides exactly one key record. */
function readKeyTab_(sheet) {
  if (sheet.getType() !== SpreadsheetApp.SheetType.GRID) return null;
  if (sheet.getCharts().length || sheet.getImages().length || sheet.getDrawings().length || sheet.getPivotTables().length) return null;
  var rows = sheet.getLastRow(), columns = sheet.getLastColumn();
  if (rows < 5 || columns !== 6) return null;
  // Notes, dropdowns and pictures can sit on cells that have no value, so look at the whole tab.
  var whole = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  function any(grid) { return grid.some(function (row) { return row.some(function (c) { return !!c; }); }); }
  if (any(whole.getNotes()) || any(whole.getDataValidations()) || any(whole.getFormulas())) return null;
  var range = sheet.getRange(1, 1, rows, columns);
  var shown = range.getDisplayValues();
  var plain = range.getValues().every(function (row, r) { return row.every(function (v, c) { return v === shown[r][c]; }); });
  if (!plain) return null;
  var linksMatch = range.getRichTextValues().every(function (row, r) {
    return row.every(function (cell, c) {
      return !cell || cell.getRuns().every(function (run) { var url = run.getLinkUrl(); return !url || url === shown[r][c]; });
    });
  });
  return linksMatch ? KeyRecord.fromRows(shown) : null;
}

function writeKeyTab_(record) {
  var file = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = file.getSheets().filter(function (s) {
    return s.getDeveloperMetadata().some(function (m) { return m.getKey() === KEY_TAB_MARK; });
  })[0];
  if (!record.projects.length) {
    if (sheet) file.deleteSheet(sheet);
    SpreadsheetApp.flush();
    return;
  }
  if (!sheet) {
    var before = file.getActiveSheet();
    sheet = file.insertSheet(KeyRecord.TITLE, file.getSheets().length);
    sheet.addDeveloperMetadata(KEY_TAB_MARK, '1', SpreadsheetApp.DeveloperMetadataVisibility.DOCUMENT);
    file.setActiveSheet(before);
  }
  var rows = KeyRecord.toRows(record);
  var old = sheet.getLastRow();
  // Blank rows cover any removed entries, so one write replaces everything.
  var filled = rows.concat(Array.from({ length: Math.max(0, old - rows.length) }, function () { return ['', '', '', '', '', '']; }));
  if (sheet.getMaxRows() < filled.length) sheet.insertRowsAfter(sheet.getMaxRows(), filled.length - sheet.getMaxRows());
  sheet.getRange(1, 1, filled.length, 6).setNumberFormat('@').setValues(filled);
  SpreadsheetApp.flush();
}
