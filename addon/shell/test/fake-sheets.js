/**
 * Stand-ins for the Google Sheets API and the open spreadsheet, over one shared model of each file.
 * They imitate documented behavior; they do not prove how Google really behaves.
 */
'use strict';
const XLSX = require('../sheets/panel/vendor/xlsx.full.min.js');

class Tab {
  constructor(id, title, rows, columns) { Object.assign(this, { id, title, rows, columns, hidden: false, type: 'GRID', cells: new Map(), charts: 0, sources: 0, meta: [], hiddenRows: new Set(), filteredRows: new Set(), hiddenColumns: new Set() }); }
  cell(r, c) { return this.cells.get(r + ',' + c); }
  /** What a person or Google puts in a cell: { v, format, formula, note, chips, link, rule, image, error, loading }. */
  set(r, c, x) { this.cells.set(r + ',' + c, x); this.rows = Math.max(this.rows, r + 1); this.columns = Math.max(this.columns, c + 1); return this; }
  fill(rows) { rows.forEach((row, r) => row.forEach((v, c) => { if (v !== '' && v !== null) this.set(r, c, v && typeof v === 'object' ? v : { v }); })); return this; }
  extent() { let r = 0, c = 0; for (const [k, x] of this.cells) if (x.v !== undefined || x.error || x.loading || x.image) { const [a, b] = k.split(',').map(Number); r = Math.max(r, a + 1); c = Math.max(c, b + 1); } return [r, c]; }
}

function shown(x, book) {
  if (!x) return '';
  if (x.error) return x.error;
  if (x.loading) return 'Loading...';
  if (x.image || x.v === undefined) return '';
  if (typeof x.v === 'boolean') return x.v ? 'TRUE' : 'FALSE';
  const pattern = x.format && x.format.pattern;
  if (typeof x.v === 'number') {
    if (book.oddFormats && book.oddFormats[pattern]) return book.oddFormats[pattern];
    return pattern ? XLSX.SSF.format(pattern, x.v) : String(x.v);
  }
  return pattern && pattern !== '@' ? XLSX.SSF.format(pattern, x.v) : x.v;
}

class FakeSheets {
  constructor(google) { this.g = google; this.books = new Map(); this.hook = null; this.calls = 0; }

  /** A spreadsheet a person made. The add-on cannot reach it through the API until it is picked. */
  original(user, name) {
    const f = this.g.add({ name, mimeType: 'application/vnd.google-apps.spreadsheet' }, null, user, true);
    f.seenBy.delete(user);
    const b = { file: f, locale: 'en_US', tz: 'America/New_York', tabs: [], next: 1 };
    b.addTab = (title, rows) => { const t = new Tab(b.next++, title, 1, 1); b.tabs.push(t); if (rows) t.fill(rows); return t; };
    this.books.set(f.id, b);
    return b;
  }

  book(id) {
    if (!this.books.has(id)) this.books.set(id, { file: this.g.files.get(id), locale: 'en_US', tz: 'Etc/GMT', tabs: [new Tab(0, 'Sheet1', 1000, 26)] });
    return this.books.get(id);
  }

  fetch(url, params, user) {
    const answer = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
    if (params.headers.Authorization !== 'Bearer token-for-' + user) throw new Error('bad token');
    const u = new URL(url), m = u.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)(?::(\w+))?$/);
    const body = params.payload ? JSON.parse(params.payload) : null;
    this.calls++;
    if (this.hook) { const r = this.hook({ n: this.calls, id: m[1], what: m[2] || 'get', body }); if (r) return answer(r, { error: {} }); }
    if (!this.g.canSee(this.g.files.get(m[1]), user)) return answer(403, { error: { status: 'PERMISSION_DENIED' } });
    if (!u.searchParams.get('fields')) throw new Error('always ask for named fields');
    const b = this.book(m[1]);
    try {
      if (!m[2]) return answer(200, this.meta(b));
      if (m[2] === 'getByDataFilter') return answer(200, this.grid(b, body.dataFilters[0].gridRange));
      return answer(200, this.update(b, body.requests));
    } catch (e) { if (!e.refused) throw e; return answer(400, { error: { message: e.message } }); }
  }

  meta(b) {
    return {
      properties: { title: b.file.name, locale: b.locale, timeZone: b.tz },
      sheets: b.tabs.map((t) => ({ properties: Object.assign({ title: t.title, sheetType: t.type, gridProperties: { rowCount: t.rows, columnCount: t.columns } }, t.id ? { sheetId: t.id } : {}, t.hidden ? { hidden: true } : {}), charts: t.charts ? Array.from({ length: t.charts }, () => ({ chartId: 1 })) : undefined }))
    };
  }

  grid(b, range) {
    const t = b.tabs.find((x) => x.id === (range.sheetId || 0));
    if (!t) return { sheets: [] };
    const rowData = [], rowMetadata = [];
    for (let r = range.startRowIndex; r < Math.min(range.endRowIndex, t.rows); r++) {
      const values = [];
      for (let c = 0; c < range.endColumnIndex; c++) {
        const x = t.cell(r, c), out = {};
        if (x) {
          const text = shown(x, b);
          if (text !== '') out.formattedValue = text;
          if (x.error) out.effectiveValue = { errorValue: { type: 'N_A' } };
          else if (x.loading) out.effectiveValue = { errorValue: { type: 'LOADING' } };
          else if (x.v !== undefined && !x.image) out.effectiveValue = { [typeof x.v === 'number' ? 'numberValue' : typeof x.v === 'boolean' ? 'boolValue' : 'stringValue']: x.v };
          if (x.format) out.effectiveFormat = { numberFormat: x.format };
          if (x.formula) out.userEnteredValue = { formulaValue: x.formula };
          if (x.note) out.note = x.note;
          if (x.link) out.hyperlink = x.link; else if (typeof x.v === 'string' && /^(https?:\/\/\S+|[^\s@]+@[^\s@]+\.\w+)$/.test(x.v)) out.hyperlink = /@/.test(x.v) ? 'mailto:' + x.v : x.v;
          if (x.chips) out.chipRuns = x.chips;
          if (x.rule) out.dataValidation = { condition: { type: x.rule } };
        }
        values.push(out);
      }
      while (values.length && !Object.keys(values[values.length - 1]).length) values.pop();
      rowData.push(values.length ? { values } : {});
      rowMetadata.push(Object.assign({}, t.hiddenRows.has(r) ? { hiddenByUser: true } : {}, t.filteredRows.has(r) ? { hiddenByFilter: true } : {}));
    }
    const columnMetadata = Array.from({ length: range.endColumnIndex }, (_, c) => (t.hiddenColumns.has(c) ? { hiddenByUser: true } : {}));
    return { sheets: [{ properties: t.id ? { sheetId: t.id } : {}, data: [{ rowData, rowMetadata, columnMetadata }] }] };
  }

  /** All requests succeed or none do, as Google documents. */
  update(b, requests) {
    const refuse = (message) => { throw Object.assign(new Error(message), { refused: true }); };
    const before = { tabs: b.tabs.slice(), titles: b.tabs.map((t) => t.title) };
    try {
      for (const q of requests) {
        const [kind, a] = Object.entries(q)[0];
        const find = (id) => b.tabs.find((t) => t.id === (id || 0)) || refuse('no tab');
        const free = (title) => { if (b.tabs.some((t) => t.title.toLowerCase() === title.toLowerCase())) refuse('name taken'); };
        if (kind === 'updateSheetProperties') { free(a.properties.title); find(a.properties.sheetId).title = a.properties.title; }
        else if (kind === 'updateSpreadsheetProperties') { if (a.properties.locale) b.locale = a.properties.locale; if (a.properties.timeZone) b.tz = a.properties.timeZone; }
        else if (kind === 'addSheet') { const p = a.properties; free(p.title); const t = new Tab(p.sheetId, p.title, p.gridProperties.rowCount, p.gridProperties.columnCount); t.hidden = !!p.hidden; b.tabs.splice(p.index, 0, t); }
        else if (kind === 'deleteSheet') { const t = find(a.sheetId); b.tabs = b.tabs.filter((x) => x !== t); if (!b.tabs.some((x) => !x.hidden)) refuse('one visible tab is needed'); }
        else if (kind === 'updateCells') {
          const t = find(a.start.sheetId);
          a.rows.forEach((row, r) => row.values.forEach((x, c) => {
            const v = x.userEnteredValue || {}, key = (a.start.rowIndex + r) + ',' + (a.start.columnIndex + c);
            if (a.start.rowIndex + r >= t.rows || a.start.columnIndex + c >= t.columns) refuse('outside the grid');
            if (v.formulaValue) throw new Error('a formula was written');
            const value = v.stringValue !== undefined ? v.stringValue : v.numberValue !== undefined ? v.numberValue : v.boolValue;
            if (value === undefined) t.cells.delete(key); else t.cells.set(key, { v: value, format: (x.userEnteredFormat || {}).numberFormat });
          }));
        } else throw new Error('Not imitated: ' + kind);
      }
    } catch (e) { b.tabs = before.tabs; b.tabs.forEach((t, i) => { t.title = before.titles[i]; }); throw e; }
    return {};
  }

  /** SpreadsheetApp for one open spreadsheet. */
  app(b) {
    const self = this;
    const wrap = (t) => ({
      tab: t,
      getName: () => t.title, getSheetId: () => t.id, getType: () => t.type, isSheetHidden: () => t.hidden,
      getDeveloperMetadata: () => t.meta.map((k) => ({ getKey: () => k })), addDeveloperMetadata: (k) => { t.meta.push(k); },
      getCharts: () => Array(t.charts).fill({}), getImages: () => [], getDrawings: () => [], getPivotTables: () => [], getDataSourceTables: () => Array(t.sources).fill({}),
      getMaxRows: () => t.rows, getMaxColumns: () => t.columns, insertRowsAfter: (a, n) => { t.rows += n; },
      getLastRow: () => t.extent()[0], getLastColumn: () => t.extent()[1],
      getRange: (row, col, rows, cols) => {
        const grid = (fn) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => fn(t.cell(row - 1 + r, col - 1 + c) || {})));
        const range = {
          getValues: () => grid((x) => (x.image ? { valueType: 'IMAGE' } : x.v === undefined ? '' : x.format && /DATE/.test(x.format.type) ? new Date(0) : x.v)),
          getDisplayValues: () => grid((x) => shown(x, b)), getNotes: () => grid((x) => x.note || ''), getFormulas: () => grid((x) => x.formula || ''), getDataValidations: () => grid((x) => x.rule || null),
          getRichTextValues: () => grid((x) => ({ getRuns: () => [{ getLinkUrl: () => x.link || (/^https:/.test(x.v) ? x.v : null) }] })),
          setNumberFormat: () => range,
          setValues: (v) => { v.forEach((line, r) => line.forEach((x, c) => { if (x === '') t.cells.delete((row - 1 + r) + ',' + (col - 1 + c)); else t.set(row - 1 + r, col - 1 + c, { v: x, format: { type: 'TEXT', pattern: '@' } }); })); return range; }
        };
        return range;
      }
    });
    const wrapped = new Map();
    const of = (t) => { if (!wrapped.has(t)) wrapped.set(t, wrap(t)); return wrapped.get(t); };
    const file = {
      getId: () => b.file.id, getName: () => b.file.name, getSpreadsheetLocale: () => b.locale, getSpreadsheetTimeZone: () => b.tz, getSheets: () => b.tabs.map(of),
      getActiveSheet: () => of(b.tabs[0]), setActiveSheet() {}, deleteSheet: (s) => { b.tabs = b.tabs.filter((t) => t !== s.tab); },
      insertSheet: (name) => { const t = new Tab(9000 + self.calls, name, 1000, 26); b.tabs.push(t); return of(t); }
    };
    const ui = { showModalDialog: () => { self.g.files.get(b.file.id).seenBy.add(b.file.owner); } };
    return { getActiveSpreadsheet: () => file, flush() {}, getUi: () => ui, SheetType: { GRID: 'GRID' }, DeveloperMetadataVisibility: { DOCUMENT: 'DOCUMENT' } };
  }
}

module.exports = { FakeSheets, shown };
