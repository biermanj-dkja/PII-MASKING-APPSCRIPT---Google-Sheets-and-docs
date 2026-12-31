/** Small stand-ins for the open Sheet or Doc. They imitate only what Host.js uses. */
'use strict';

class FakeSheet {
  constructor(file, name) { this.file = file; this.name = name; this.id = file.nextId++; this.cells = []; this.meta = []; this.notes = {}; this.formulas = {}; this.links = {}; this.validations = {}; this.charts = []; this.images = []; this.type = 'GRID'; this.maxRows = 1000; }
  getName() { return this.name; } getSheetId() { return this.id; } getType() { return this.type; }
  getDeveloperMetadata() { return this.meta.map((k) => ({ getKey: () => k })); }
  addDeveloperMetadata(k) { this.meta.push(k); }
  getCharts() { return this.charts; } getImages() { return this.images; } getDrawings() { return []; } getPivotTables() { return []; }
  getMaxRows() { return this.maxRows; } getMaxColumns() { return 26; }
  insertRowsAfter(a, n) { this.maxRows += n; }
  getLastRow() { let n = 0; this.cells.forEach((r, i) => { if (r.some((c) => c !== '')) n = i + 1; }); return n; }
  getLastColumn() { let n = 0; this.cells.forEach((r) => r.forEach((c, i) => { if (c !== '') n = Math.max(n, i + 1); })); return n; }
  getRange(row, col, rows, cols) {
    const grid = (fn) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => fn(row - 1 + r, col - 1 + c)));
    const at = (r, c) => ((this.cells[r] || [])[c] === undefined ? '' : this.cells[r][c]);
    const range = {
      getValues: () => grid(at), getDisplayValues: () => grid((r, c) => String(at(r, c))),
      getNotes: () => grid((r, c) => this.notes[r + ',' + c] || ''), getFormulas: () => grid((r, c) => this.formulas[r + ',' + c] || ''),
      getDataValidations: () => grid((r, c) => this.validations[r + ',' + c] || null),
      getRichTextValues: () => grid((r, c) => ({ getRuns: () => [{ getLinkUrl: () => this.links[r + ',' + c] || (/^https:/.test(at(r, c)) ? at(r, c) : null) }] })),
      setNumberFormat: () => range,
      setValues: (v) => { v.forEach((line, r) => { this.cells[row - 1 + r] = this.cells[row - 1 + r] || []; line.forEach((x, c) => { if (/^[=+]/.test(x)) throw new Error('would become a formula'); this.cells[row - 1 + r][col - 1 + c] = x; }); }); return range; }
    };
    return range;
  }
}

function fakeSpreadsheet(id) {
  const file = { nextId: 1, sheets: [], getId: () => id };
  file.addTab = (name) => { const s = new FakeSheet(file, name); file.sheets.push(s); return s; };
  file.getSheets = () => file.sheets.slice();
  file.active = file.addTab('Roster');
  file.getActiveSheet = () => file.active; file.setActiveSheet = (s) => { file.active = s; };
  file.insertSheet = (name) => { if (file.sheets.some((s) => s.name === name)) throw new Error('name taken'); const s = file.addTab(name); file.active = s; return s; };
  file.deleteSheet = (s) => { file.sheets.splice(file.sheets.indexOf(s), 1); };
  file.app = {
    getActiveSpreadsheet: () => file, flush() {}, getUi: () => ({}), SheetType: { GRID: 'GRID' }, DeveloperMetadataVisibility: { DOCUMENT: 'DOCUMENT' }
  };
  return file;
}

function fakeDocument(id) {
  const make = (children, body) => {
    const p = {
      children, images: [], links: {}, getType: () => 'PARAGRAPH', asParagraph: () => p, getParent: () => ({ getType: () => 'BODY_SECTION' }),
      getNumChildren: () => p.children.length, getChild: (i) => p.children[i], getText: () => p.children.map((c) => c.text || '').join(''),
      getPositionedImages: () => p.images, setHeading() {}, removeFromParent() { if (body.items.length === 1) throw new Error('last paragraph'); body.items.splice(body.items.indexOf(p), 1); },
      editAsText: () => ({ getTextAttributeIndices: () => Object.keys(p.links).map(Number), getLinkUrl: (i) => p.links[i] || null })
    };
    return p;
  };
  const makeTab = (title, texts) => {
    const body = { items: [] };
    const text = (t) => (t === '' ? [] : [{ text: t, getType: () => 'TEXT' }]);
    body.getNumChildren = () => body.items.length; body.getChild = (i) => body.items[i]; body.getChildIndex = (p) => body.items.indexOf(p);
    body.appendParagraph = (t) => { const p = make(text(t), body); body.items.push(p); return p; };
    body.appendPageBreak = () => { const p = make([], body); const b = { getType: () => 'PAGE_BREAK', getParent: () => p }; p.children = [b]; body.items.push(p); return b; };
    texts.forEach(body.appendParagraph);
    const marks = [];
    const doc = {
      getBody: () => body,
      getNamedRanges: (n) => marks.filter((m) => m.name === n),
      newRange: () => { const e = []; const b = { addElement(p) { e.push(p); return b; }, build: () => e }; return b; },
      addNamedRange: (name, e) => { marks.push({ name, getRange: () => ({ getRangeElements: () => e.filter((p) => body.items.includes(p)).map((p) => ({ getElement: () => p, isPartial: () => false })) }), remove() { marks.splice(marks.indexOf(this), 1); } }); }
    };
    const tab = { children: [], body, getType: () => 'DOCUMENT_TAB', getTitle: () => title, asDocumentTab: () => doc, getChildTabs: () => tab.children };
    return tab;
  };
  const file = { tabs: [makeTab('Main', ['Hello'])], makeTab };
  file.app = {
    getActiveDocument: () => ({ getId: () => id, getTabs: () => file.tabs }), getUi: () => ({}), TabType: { DOCUMENT_TAB: 'DOCUMENT_TAB' },
    ElementType: { PARAGRAPH: 'PARAGRAPH', TEXT: 'TEXT', PAGE_BREAK: 'PAGE_BREAK', BODY_SECTION: 'BODY_SECTION' }, ParagraphHeading: { NORMAL: 'NORMAL' }
  };
  return file;
}

module.exports = { fakeSpreadsheet, fakeDocument };
