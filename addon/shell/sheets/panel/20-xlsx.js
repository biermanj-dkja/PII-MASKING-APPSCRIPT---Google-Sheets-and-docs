/**
 * Excel files, made and read in the browser with SheetJS. The file is built only from cells that were
 * just read and checked, so nothing else in the spreadsheet can be in it.
 */
var PmuXlsx = (function () {
  'use strict';

  var MAX_CELL = 32767, MAX_ROWS = 1048576, MAX_COLUMNS = 16384;

  /** Excel's rules for a tab name. Masked tabs already follow them unless someone renamed one. */
  function tabNames(tabs) {
    var used = {};
    return tabs.map(function (t, i) {
      var base = String(t.name).replace(/[\u0000-\u001f:\\\/?*\[\]]/g, '-').replace(/^'+|'+$/g, '').slice(0, 31).trim() || 'Tab ' + (i + 1);
      if (base.toLowerCase() === 'history') base += ' tab';
      var name = base;
      for (var n = 2; used[name.toLowerCase()]; n++) name = base.slice(0, 31 - String(n).length - 3) + ' (' + n + ')';
      used[name.toLowerCase()] = true;
      return name;
    });
  }

  /** The number format, if Excel would show this number the way Google does; otherwise a plain one. */
  function excelFormat(value, format, shown) {
    if (!format || !format.pattern) return { z: 'General', same: String(value) === shown };
    try {
      if (XLSX.SSF.format(format.pattern, value).trim() === shown.trim()) return { z: format.pattern, same: true };
    } catch (e) { /* not a format Excel knows */ }
    var plain = { DATE: 'yyyy-mm-dd', TIME: 'hh:mm:ss', DATE_TIME: 'yyyy-mm-dd hh:mm:ss' }[format.type] || 'General';
    return { z: plain, same: false };
  }

  /**
   * tabs: [{ name, hidden, text, values, formats, formatList }]. Returns { bytes, renamed, reformatted }.
   * reformatted counts numbers and dates whose look changes in Excel; their values do not.
   */
  function build(tabs) {
    var book = XLSX.utils.book_new(), names = tabNames(tabs), reformatted = 0;
    var allHidden = tabs.every(function (t) { return t.hidden; });
    tabs.forEach(function (t, i) {
      if (t.rowCount > MAX_ROWS || t.columnCount > MAX_COLUMNS) throw PmuFlow.PmuError('too-large', 'Tab "' + t.name + '" is larger than Excel allows.');
      var sheet = [[]];   // SheetJS needs a first row even in an empty tab
      for (var r = 0; r < t.rowCount; r++) {
        sheet[r] = [];
        for (var c = 0; c < t.columnCount; c++) {
          var shown = t.text[r][c], value = t.values[r][c];
          if (shown === '') continue;
          if (typeof value === 'boolean') sheet[r][c] = { t: 'b', v: value };
          else if (typeof value === 'number') {
            var f = excelFormat(value, t.formats[r][c] < 0 ? null : t.formatList[t.formats[r][c]], shown);
            if (!f.same) reformatted++;
            sheet[r][c] = { t: 'n', v: value, z: f.z };
          } else {
            if (shown.length > MAX_CELL) throw PmuFlow.PmuError('too-large', 'Tab "' + t.name + '" has a cell with more text than Excel allows (32,767 characters). Shorten it, then download again.');
            // A typed string cell. Excel never runs it as a formula.
            sheet[r][c] = { t: 's', v: shown, z: '@' };
          }
        }
      }
      XLSX.utils.book_append_sheet(book, {
        '!data': sheet, '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, t.rowCount - 1), c: Math.max(0, t.columnCount - 1) } })
      }, names[i]);
    });
    book.Workbook = { Sheets: tabs.map(function (t, i) { return { name: names[i], Hidden: t.hidden && !(allHidden && i === 0) ? 1 : 0 }; }) };
    return {
      bytes: XLSX.write(book, { type: 'array', bookType: 'xlsx', bookSST: true, compression: true }),
      renamed: names.some(function (n, i) { return n !== tabs[i].name; }), reformatted: reformatted
    };
  }

  /** Reads an edited .xlsx into the same shape PmuSheets reads from Google. Formulas give their saved result. */
  function read(bytes) {
    var book;
    try {
      book = XLSX.read(bytes, { type: 'array', cellNF: true, cellText: true, cellDates: false, cellFormula: true, cellHTML: false, dense: true });
    } catch (e) {
      throw PmuFlow.PmuError('bad-xlsx', /password/i.test(String(e && e.message)) ? 'This Excel file has a password. Save a copy without one and choose that.' : 'This file could not be read. Choose an .xlsx file that opens in Excel.');
    }
    var about = (book.Workbook && book.Workbook.Sheets) || [], shift = book.Workbook && book.Workbook.WBProps && book.Workbook.WBProps.date1904 ? 1462 : 0;
    return {
      fileId: null, name: '', locale: '', timeZone: '',
      tabs: book.SheetNames.map(function (name, i) {
        var sheet = book.Sheets[name];
        if (sheet['!type'] && sheet['!type'] !== 'sheet') throw PmuFlow.PmuError('tab-problem', 'Tab "' + name + '" cannot be processed. It is not an ordinary tab of cells.');
        var range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null, rows = range ? range.e.r + 1 : 0, columns = range ? range.e.c + 1 : 0;
        var tab = {
          id: i, name: name, hidden: !!(about[i] && about[i].Hidden), rowCount: rows, columnCount: columns, text: [], values: [], formats: [], formatList: [],
          chips: [], links: [], pictures: [], connected: [], counts: { notes: 0, formulas: 0, dropdowns: 0 }, floating: 0, hiddenRows: 0, filteredRows: 0, hiddenColumns: []
        };
        if (rows * columns > 10000000) throw PmuFlow.PmuError('too-large', 'Tab "' + name + '" is larger than Google Sheets allows.');
        var seen = {};
        for (var r = 0; r < rows; r++) {
          var text = [], values = [], formats = [], line = (sheet['!data'] || [])[r] || [];
          for (var c = 0; c < columns; c++) {
            var cell = line[c], shown = '', value = '', format = -1;
            if (cell && cell.t !== 'z' && cell.v !== undefined) {
              if (cell.f) tab.counts.formulas++;
              if (cell.c) tab.counts.notes++;
              shown = cell.t === 's' ? String(cell.v) : cell.w !== undefined ? String(cell.w) : String(cell.v);
              value = shown;
              if (cell.t === 'b') { value = cell.v; shown = cell.v ? 'TRUE' : 'FALSE'; }
              if (cell.t === 'n') {
                var date = !!cell.z && XLSX.SSF.is_date(cell.z);
                value = cell.v + (date ? shift : 0);
                if (cell.z && cell.z !== 'General') {
                  if (seen[cell.z] === undefined) seen[cell.z] = tab.formatList.push({ type: date ? 'DATE_TIME' : 'NUMBER', pattern: cell.z }) - 1;
                  format = seen[cell.z];
                }
              }
            }
            text.push(shown); values.push(value); formats.push(format);
          }
          tab.text.push(text); tab.values.push(values); tab.formats.push(formats);
        }
        return PmuSheets.trimTab(tab);
      })
    };
  }

  /** Saves a file from the panel, without opening another window. */
  function save(bytes, fileName) {
    var url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.target = '_self';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  return { build: build, read: read, save: save, tabNames: tabNames };
})();
if (typeof module !== 'undefined') module.exports = PmuXlsx;
