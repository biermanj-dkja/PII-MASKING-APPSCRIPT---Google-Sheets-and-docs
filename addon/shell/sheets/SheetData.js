/**
 * Reading spreadsheets for the panel, and filling new empty ones.
 *
 * Reading goes through the Sheets API, because SpreadsheetApp cannot see people chips. The API needs
 * drive.file access: files this add-on made have it, and the user picks the open file once.
 * SpreadsheetApp adds what the API leaves out: pictures inside cells, and pictures over them.
 *
 * Nothing here writes to the open file, and nothing is logged. Contents only pass through.
 */

var SHEETS_API_ = 'https://sheets.googleapis.com/v4/spreadsheets/';
var OUTPUT_NAME_RE_ = /_(MASKED|RESTORED)$/;

function hostMethods_() {
  return { inspectSpreadsheet: inspectSpreadsheet_, readCells: readCells_, makeTabs: makeTabs_, writeCells: writeCells_ };
}

function sheetsFetch_(fileId, tail, body, retry) {
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(String(fileId))) throw hostError_('bad-request', 'The add-on asked for a file that does not exist.');
  var params = { method: body ? 'post' : 'get', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) {
    params.contentType = 'application/json';
    params.payload = JSON.stringify(body);
  }
  // Google allows about 60 requests a minute, so a large file may have to wait.
  var tries = retry ? 6 : 1;
  for (var i = 1; ; i++) {
    var response = null;
    try { response = UrlFetchApp.fetch(SHEETS_API_ + fileId + tail, params); } catch (e) { response = null; }
    var status = response ? response.getResponseCode() : 0;
    if (status >= 200 && status < 300) return JSON.parse(response.getContentText('UTF-8'));
    var again = status === 0 || status === 429 || status >= 500;
    if (!again || i >= tries) throw sheetsError_(status, response ? response.getContentText('UTF-8') || '' : '');
    Utilities.sleep(1000 * Math.pow(2, i - 1));
  }
}

function sheetsError_(status, text) {
  if (status === 429) return hostError_('busy', 'Google Sheets is limiting requests right now. Wait a minute and try again.');
  if (status === 403 && /SERVICE_DISABLED|has not been used in project|accessNotConfigured/i.test(text)) return hostError_('setup', 'The Google Sheets API is not turned on for this add-on. Ask the person who set up the add-on to turn it on.');
  if (status === 400 && /not supported for this document/i.test(text)) return hostError_('office-file', 'This is an Excel file opened in Google Sheets. Choose File > Save as Google Sheets, then use the add-on in the new file.');
  if (status === 403 || status === 404) return hostError_('no-access', 'This add-on has not been given access to that spreadsheet, or it was deleted.');
  if (status === 401) return hostError_('needs-permission', 'The add-on needs permission to work with its files. Close this panel, open the add-on again and allow access.');
  if (status === 0 || status >= 500) return hostError_('sheets-unavailable', 'Google Sheets did not answer. Try again in a few minutes.');
  return hostError_('sheets-refused', 'Google Sheets refused the request (code ' + status + '). Nothing was marked complete.');
}

function sheetFields_(fields) { return '?fields=' + encodeURIComponent(fields); }

/**
 * Every tab of a spreadsheet, hidden ones included.
 * args: { fileId? }: the open file when left out. Returns
 * { fileId, name, isOpenFile, canRead, locale, timeZone, tabs: [{ id, name, hidden, rowCount, columnCount, isKeyRecord, floating, problem }] }
 * canRead is false when the user still has to pick the open file.
 */
function inspectSpreadsheet_(args) {
  var open = SpreadsheetApp.getActiveSpreadsheet();
  var fileId = args.fileId || open.getId();
  var isOpen = fileId === open.getId();
  var meta = null;
  if (isOpen) SpreadsheetApp.flush();
  try {
    meta = sheetsFetch_(fileId, sheetFields_('spreadsheetId,properties(title,locale,timeZone),sheets(properties(sheetId,title,hidden,sheetType,gridProperties(rowCount,columnCount)),charts.chartId)'), null, true);
  } catch (e) {
    if (!isOpen || e.pmuCode !== 'no-access') throw e;
  }
  if (!isOpen) {
    return {
      fileId: fileId, name: meta.properties.title, isOpenFile: false, canRead: true, locale: meta.properties.locale || '', timeZone: meta.properties.timeZone || '',
      tabs: (meta.sheets || []).map(function (s) {
        var p = s.properties, grid = p.gridProperties || {};
        return {
          id: p.sheetId || 0, name: p.title, hidden: p.hidden === true, rowCount: grid.rowCount || 0, columnCount: grid.columnCount || 0,
          isKeyRecord: false, floating: (s.charts || []).length, problem: tabProblem_(p.sheetType)
        };
      })
    };
  }
  var record = readKeyRecord_();
  if (record.problems.length) throw hostError_('key-record-unclear', 'The add-on is not sure about "' + record.problems[0].place + '". ' + record.problems[0].reason + ' Close the panel and open the add-on again.');
  return {
    fileId: fileId, name: open.getName(), isOpenFile: true, canRead: !!meta, locale: open.getSpreadsheetLocale() || '', timeZone: open.getSpreadsheetTimeZone() || '',
    tabs: open.getSheets().map(function (sheet) {
      var type = String(sheet.getType()), problem = tabProblem_(type), grid = !problem;
      if (grid && sheet.getDataSourceTables().length) problem = 'It holds a table connected to an outside data source.';
      return {
        id: sheet.getSheetId(), name: sheet.getName(), hidden: sheet.isSheetHidden(),
        rowCount: grid ? sheet.getLastRow() : 0, columnCount: grid ? sheet.getLastColumn() : 0,
        isKeyRecord: !!record.place && record.place.sheetId === sheet.getSheetId(),
        floating: grid ? sheet.getCharts().length + sheet.getImages().length + sheet.getDrawings().length : 0, problem: problem
      };
    })
  };
}

/** Why a tab of this type cannot be masked, or ''. A type nobody knows yet is refused too. */
function tabProblem_(type) {
  if (type === 'GRID') return '';
  if (type === 'OBJECT') return 'It is a chart-only tab, and the add-on cannot check a chart.';
  if (type === 'DATASOURCE' || type === 'DATA_SOURCE') return 'It is connected to an outside data source.';
  return 'It is a kind of tab the add-on cannot check.';
}

/**
 * One block of rows. args: { fileId, tabId, startRow, rowCount, columnCount } (rows from 0). Returns
 *   text     what each cell shows
 *   values   null where the value is the text itself; otherwise the number, true/false or hidden text
 *   formats  a position in formatList, or -1
 *   chips    [{ row, col, kind: 'person'|'link', text, target }]
 *   links    [{ row, col, target }]     pictures [{ row, col }]    connected [{ row, col }]
 *   counts   { notes, formulas, dropdowns }, hiddenRows, filteredRows, hiddenColumns [col]
 */
function readCells_(args) {
  var body = {
    dataFilters: [{ gridRange: { sheetId: args.tabId, startRowIndex: args.startRow, endRowIndex: args.startRow + args.rowCount, startColumnIndex: 0, endColumnIndex: args.columnCount } }],
    includeGridData: true
  };
  var fields = 'sheets(properties.sheetId,data(rowMetadata(hiddenByUser,hiddenByFilter),columnMetadata(hiddenByUser),rowData.values(' +
    'formattedValue,effectiveValue,effectiveFormat.numberFormat,userEnteredValue.formulaValue,note,hyperlink,textFormatRuns.format.link.uri,' +
    'chipRuns,dataValidation.condition.type,dataSourceTable.dataSourceId,dataSourceFormula.dataSourceId)))';
  var answer = sheetsFetch_(args.fileId, ':getByDataFilter' + sheetFields_(fields), body, true);
  var sheet = (answer.sheets || []).filter(function (s) { return ((s.properties || {}).sheetId || 0) === args.tabId; })[0];
  if (!sheet || !sheet.data || sheet.data.length !== 1) throw hostError_('tab-missing', 'A tab could not be read. It may have just been deleted. Start again.');
  var data = sheet.data[0], out = { text: [], values: [], formats: [], formatList: [], chips: [], links: [], pictures: [], connected: [], counts: { notes: 0, formulas: 0, dropdowns: 0 }, hiddenRows: 0, filteredRows: 0, hiddenColumns: [] };
  (data.rowMetadata || []).forEach(function (m) { if (m.hiddenByUser) out.hiddenRows++; if (m.hiddenByFilter) out.filteredRows++; });
  (data.columnMetadata || []).forEach(function (m, c) { if (m.hiddenByUser) out.hiddenColumns.push(c); });
  var seen = {};
  for (var r = 0; r < args.rowCount; r++) {
    var cells = ((data.rowData || [])[r] || {}).values || [];
    var text = [], values = [], formats = [];
    for (var c = 0; c < args.columnCount; c++) {
      var cell = cells[c] || {}, row = args.startRow + r;
      var shown = shownText_(cell), value = plainValue_(cell.effectiveValue);
      text.push(shown);
      values.push(value === null || value === shown ? null : value);
      formats.push(formatNumber_((cell.effectiveFormat || {}).numberFormat, out.formatList, seen));
      if (cell.note) out.counts.notes++;
      if (cell.dataValidation) out.counts.dropdowns++;
      var formula = (cell.userEnteredValue || {}).formulaValue;
      if (formula) out.counts.formulas++;
      if (formula && /\bIMAGE\s*\(/i.test(formula)) out.pictures.push({ row: row, col: c });
      if (cell.dataSourceTable || cell.dataSourceFormula) out.connected.push({ row: row, col: c });
      cellLinks_(cell).forEach(function (target) { out.links.push({ row: row, col: c, target: target }); });
      cellChips_(cell, shown).forEach(function (chip) { chip.row = row; chip.col = c; out.chips.push(chip); });
    }
    out.text.push(text); out.values.push(values); out.formats.push(formats);
  }
  addPictures_(args, out);
  return out;
}

/** The API returns nothing for a picture placed in a cell, so SpreadsheetApp looks for those. */
function addPictures_(args, out) {
  var open = SpreadsheetApp.getActiveSpreadsheet();
  if (open.getId() !== args.fileId) return;
  var sheet = open.getSheets().filter(function (s) { return s.getSheetId() === args.tabId; })[0];
  if (!sheet) throw hostError_('tab-missing', 'A tab was deleted while it was being read. Start again.');
  sheet.getRange(args.startRow + 1, 1, args.rowCount, args.columnCount).getValues().forEach(function (row, r) {
    row.forEach(function (v, c) {
      if (!v || typeof v !== 'object' || typeof v.getTime === 'function') return;
      var at = { row: args.startRow + r, col: c };
      if (!out.pictures.some(function (p) { return p.row === at.row && p.col === at.col; })) out.pictures.push(at);
    });
  });
}

function shownText_(cell) {
  var error = (cell.effectiveValue || {}).errorValue;
  var shown = cell.formattedValue === undefined ? '' : String(cell.formattedValue);
  if (!error) return shown;
  if (error.type === 'LOADING') return 'Loading...';
  return /^#/.test(shown) ? shown : '#ERROR!';
}

function plainValue_(v) {
  if (!v || v.errorValue) return null;
  if (v.numberValue !== undefined) return v.numberValue;
  if (v.boolValue !== undefined) return v.boolValue;
  return v.stringValue === undefined ? null : v.stringValue;
}

function formatNumber_(format, list, seen) {
  if (!format || !format.type) return -1;
  var key = format.type + '|' + (format.pattern || '');
  if (seen[key] === undefined) seen[key] = list.push({ type: format.type, pattern: format.pattern || '' }) - 1;
  return seen[key];
}

function cellLinks_(cell) {
  var targets = cell.hyperlink ? [cell.hyperlink] : [];
  (cell.textFormatRuns || []).forEach(function (run) {
    var uri = ((run.format || {}).link || {}).uri;
    if (uri && targets.indexOf(uri) === -1) targets.push(uri);
  });
  return targets;
}

function cellChips_(cell, shown) {
  var runs = cell.chipRuns || [];
  return runs.map(function (run, i) {
    if (!run.chip) return null;
    var next = runs[i + 1], person = run.chip.personProperties;
    return {
      kind: person ? 'person' : 'link', text: shown.slice(run.startIndex || 0, next ? next.startIndex : shown.length).trim(),
      target: person ? person.email || '' : (run.chip.richLinkProperties || {}).uri || ''
    };
  }).filter(Boolean);
}

/** Refuses to write anywhere but a masked or restored file this add-on made. */
function requireOutput_(fileId) {
  if (!fileId || fileId === SpreadsheetApp.getActiveSpreadsheet().getId()) throw hostError_('bad-request', 'The add-on stopped because it was about to write to the open file. Nothing was changed.');
}

/**
 * Gives a new, empty file its tabs. args: { fileId, locale, timeZone, tabs: [{ name, hidden, rowCount, columnCount }] }.
 * Returns the tab IDs in order.
 */
function makeTabs_(args) {
  requireOutput_(args.fileId);
  var now = sheetsFetch_(args.fileId, sheetFields_('properties.title,sheets.properties.sheetId'), null, true);
  if (!OUTPUT_NAME_RE_.test(now.properties.title) || (now.sheets || []).length !== 1) throw hostError_('not-empty', 'The new file was not empty, so nothing was written to it.');
  var first = now.sheets[0].properties.sheetId || 0;
  var ids = args.tabs.map(function (t, i) { return first + 1001 + i; });
  // The starting tab may have the name a masked tab needs.
  var requests = [{ updateSheetProperties: { properties: { sheetId: first, title: 'pmu-' + Utilities.getUuid().slice(0, 20) }, fields: 'title' } }];
  var settings = {};
  if (args.locale) settings.locale = args.locale;
  if (args.timeZone) settings.timeZone = args.timeZone;
  if (Object.keys(settings).length) requests.push({ updateSpreadsheetProperties: { properties: settings, fields: Object.keys(settings).join(',') } });
  args.tabs.forEach(function (t, i) {
    requests.push({ addSheet: { properties: { sheetId: ids[i], title: t.name, index: i, hidden: !!t.hidden, gridProperties: { rowCount: Math.max(1, t.rowCount), columnCount: Math.max(1, t.columnCount) } } } });
  });
  requests.push({ deleteSheet: { sheetId: first } });
  sheetsFetch_(args.fileId, ':batchUpdate' + sheetFields_('spreadsheetId'), { requests: requests }, false);
  return ids;
}

/**
 * Writes one block. args: { fileId, tabId, startRow, formatList, rows }. A cell is null (empty), text,
 * or [number or true/false, position in formatList]. Text is sent as a typed string, which Google never
 * reads as a formula, number or date, and its cell is formatted as plain text.
 */
function writeCells_(args) {
  requireOutput_(args.fileId);
  var rows = args.rows.map(function (row) {
    return {
      values: row.map(function (cell) {
        if (cell === null) return {};
        if (typeof cell === 'string') return { userEnteredValue: { stringValue: cell }, userEnteredFormat: { numberFormat: { type: 'TEXT', pattern: '@' } } };
        var out = { userEnteredValue: typeof cell[0] === 'boolean' ? { boolValue: cell[0] } : { numberValue: cell[0] } };
        var format = args.formatList[cell[1]];
        if (format) out.userEnteredFormat = { numberFormat: format.pattern ? { type: format.type, pattern: format.pattern } : { type: format.type } };
        return out;
      })
    };
  });
  sheetsFetch_(args.fileId, ':batchUpdate' + sheetFields_('spreadsheetId'), {
    requests: [{ updateCells: { start: { sheetId: args.tabId, rowIndex: args.startRow, columnIndex: 0 }, rows: rows, fields: 'userEnteredValue,userEnteredFormat.numberFormat' } }]
  }, true);
  return true;
}
