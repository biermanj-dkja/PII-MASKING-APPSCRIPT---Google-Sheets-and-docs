/**
 * Stand-ins for Google's Docs service, Sheets service, comments and Word export, on top of FakeGoogle.
 * They follow Google's published descriptions of each request. They do not prove how Google behaves.
 *
 * A document part is a list of marks, one per position, much as Google counts positions:
 *   { c: 'x' } text, { nl } end of paragraph, { pb } page break, { fn } footnote number,
 *   { sb } section break, { ts, rs, cs, te } start of table, row, cell and end of table.
 */
'use strict';
const zlib = require('zlib');

const bad = (m) => Object.assign(new Error(m), { status: 400 });

class FakeDoc {
  constructor(options) { this.o = Object.assign({ tableEnd: true }, options); this.next = 1; this.rev = 1; this.tabs = []; this.addTab({ title: 'Tab 1' }); }
  id(p) { return p + '.' + this.next++; }
  addTab(p) {
    if (p.parentTabId && !this.tabs.some((t) => t.id === p.parentTabId)) throw bad('no parent');
    const t = { id: this.id('t'), title: p.title, parent: p.parentTabId || null, segs: { '': [{ sb: true }, { nl: {} }] }, headers: [], footers: [], footnotes: [], lists: {}, style: {} };
    const siblings = this.tabs.filter((x) => x.parent === t.parent);
    if (p.index !== undefined && p.index !== siblings.length) throw bad('only adding at the end is imitated');
    this.tabs.push(t);
    return t;
  }
  tab(id) { const t = this.tabs.find((x) => x.id === id); if (!t) throw bad('no tab ' + id); return t; }
  where(loc, end) {
    const seg = this.tab((loc || end).tabId).segs[(loc || end).segmentId || ''];
    if (!seg) throw bad('no segment');
    const at = loc ? loc.index : seg.length - 1;
    if (!(at >= 0 && at < seg.length) || seg[at].sb || seg[at].ts || seg[at].rs || seg[at].cs || seg[at].te) throw bad('not inside a paragraph: ' + at);
    return { seg, at };
  }
  run(r) {
    const kind = Object.keys(r)[0], a = r[kind];
    const insert = (marks) => { const { seg, at } = this.where(a.location, a.endOfSegmentLocation); seg.splice(at, 0, ...marks); };
    const nl = () => ({ nl: {} });
    const range = (x) => { const seg = this.tab(x.tabId).segs[x.segmentId || '']; if (!(x.startIndex >= 0 && x.startIndex < x.endIndex && x.endIndex <= seg.length)) throw bad('range'); return seg.slice(x.startIndex, x.endIndex); };
    const paragraphs = (x) => {
      const seg = this.tab(x.tabId).segs[x.segmentId || '']; range(x);
      const out = [];
      for (let i = x.startIndex; i < seg.length; i++) if (seg[i].nl) { out.push([seg, i]); if (i >= x.endIndex - 1) break; }
      return out;
    };
    const table = (loc) => { const seg = this.tab(loc.tabId).segs[loc.segmentId || '']; if (!seg[loc.index] || !seg[loc.index].ts) throw bad('no table there'); return seg[loc.index].ts; };
    switch (kind) {
      case 'insertText': {
        const text = a.text.replace(/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/g, '');
        if (!text) throw bad('no text');
        insert(text.split('').map((c) => (c === '\n' ? nl() : { c }))); return {};
      }
      case 'insertPageBreak': insert([{ pb: true }, nl()]); return {};
      case 'insertSectionBreak': insert([nl(), { sb: a.sectionType }]); return {};
      case 'insertTable': {
        const m = [nl(), { ts: { cells: {}, widths: [] } }];
        for (let i = 0; i < a.rows; i++) { m.push({ rs: true }); for (let c = 0; c < a.columns; c++) m.push({ cs: true }, nl()); }
        if (this.o.tableEnd) m.push({ te: true }); else m[1].ts.open = true;
        m[1].ts.rows = a.rows; m[1].ts.cols = a.columns;
        insert(m); return {};
      }
      case 'createFootnote': {
        const t = this.tab((a.location || a.endOfSegmentLocation).tabId), id = this.id('fn');
        insert([{ fn: id }]); t.segs[id] = [{ c: ' ' }, nl()]; t.footnotes.push(id); return { createFootnote: { footnoteId: id } };
      }
      case 'createHeader': case 'createFooter': {
        const t = this.tab(a.sectionBreakLocation.tabId), list = kind === 'createHeader' ? t.headers : t.footers;
        if (list.length) throw bad('exists'); if (!t.segs[''][a.sectionBreakLocation.index].sb) throw bad('no section');
        const id = this.id('hf'); t.segs[id] = [nl()]; list.push(id);
        return { [kind]: { [kind === 'createHeader' ? 'headerId' : 'footerId']: id } };
      }
      case 'addDocumentTab': { const t = this.addTab(a.tabProperties); return { addDocumentTab: { tabProperties: { tabId: t.id } } }; }
      case 'updateDocumentTabProperties': this.tab(a.tabProperties.tabId).title = a.tabProperties.title; return {};
      case 'updateDocumentStyle': Object.assign(this.tab(a.tabId).style, a.documentStyle); return {};
      case 'updateTextStyle': range(a.range).forEach((m) => { m.style = Object.assign({}, m.style, a.textStyle); }); return {};
      case 'updateParagraphStyle': paragraphs(a.range).forEach(([seg, i]) => { seg[i].nl.style = Object.assign({}, seg[i].nl.style, a.paragraphStyle); }); return {};
      case 'updateTableCellStyle': { const l = a.tableRange.tableCellLocation; table(l.tableStartLocation).cells[l.rowIndex + ',' + l.columnIndex] = a.tableCellStyle; return {}; }
      case 'updateTableColumnProperties': table(a.tableStartLocation).widths[a.columnIndices[0]] = a.tableColumnProperties; return {};
      case 'mergeTableCells': {
        if (this.o.refuseMerge) throw bad('no merge');
        const l = a.tableRange.tableCellLocation, t = table(l.tableStartLocation), k = l.rowIndex + ',' + l.columnIndex;
        t.cells[k] = Object.assign({}, t.cells[k], { rowSpan: a.tableRange.rowSpan, columnSpan: a.tableRange.columnSpan }); return {};
      }
      case 'createParagraphBullets': {
        const id = this.id('list'); this.tab(a.range.tabId).lists[id] = a.bulletPreset;
        paragraphs(a.range).reverse().forEach(([seg, i]) => {
          let s = i; while (s > 0 && (seg[s - 1].c !== undefined || seg[s - 1].fn || seg[s - 1].pb)) s--;
          let n = 0; while (seg[s + n].c === '\t') n++;
          seg[i].nl.bullet = { listId: id, nestingLevel: n }; seg.splice(s, n);
        });
        return {};
      }
      default: throw bad('Not imitated: ' + kind);
    }
  }
  batch(requests) {
    const before = structuredClone([this.tabs, this.next]);
    try { const out = requests.map((r) => this.run(r)); this.rev++; return out; } catch (e) { [this.tabs, this.next] = before; throw e; }
  }

  // ---------- Reading ----------
  content(seg) {
    let i = 0;
    const paragraph = () => {
      const start = i, elements = [];
      const push = (e, from) => elements.push(Object.assign({ startIndex: from, endIndex: i }, e));
      while (!seg[i].nl) {
        const from = i, m = seg[i];
        if (m.pb) { i++; push({ pageBreak: {} }, from); } else if (m.fn) { i++; push({ footnoteReference: { footnoteId: m.fn } }, from); } else if (m.raw) { i++; push(m.raw, from); } else {
          const key = JSON.stringify(m.style || {}); let s = '';
          while (seg[i].c !== undefined && JSON.stringify(seg[i].style || {}) === key) s += seg[i++].c;
          push({ textRun: { content: s, textStyle: m.style || {} } }, from);
        }
      }
      const end = seg[i++].nl;
      const last = elements[elements.length - 1];
      if (last && last.textRun) { last.textRun.content += '\n'; last.endIndex = i; } else push({ textRun: { content: '\n', textStyle: {} } }, i - 1);
      const p = { elements, paragraphStyle: Object.assign({ namedStyleType: 'NORMAL_TEXT' }, end.style) };
      if (end.bullet) p.bullet = end.bullet;
      return Object.assign({ endIndex: i, paragraph: p }, start ? { startIndex: start } : {});
    };
    const items = (stop) => {
      const out = [];
      while (i < seg.length && !stop(seg[i])) {
        if (seg[i].sb) { i++; out.push({ endIndex: i, sectionBreak: { sectionStyle: { sectionType: seg[i - 1].sb === true ? 'CONTINUOUS' : seg[i - 1].sb } } }); } else if (seg[i].ts) {
          const t = seg[i].ts, startIndex = i++, tableRows = [];
          for (let r = 0; r < t.rows; r++) {
            i++; const tableCells = [];
            for (let c = 0; c < t.cols; c++) {
              const s = i++; let n = 0;
              const content = t.open ? [] : null;
              if (content) { do { content.push(paragraph()); n++; } while (!(seg[i].rs || seg[i].cs) && !(r === t.rows - 1 && c === t.cols - 1)); }
              tableCells.push({ startIndex: s, content: content || items((m) => m.cs || m.rs || m.te), endIndex: i, tableCellStyle: t.cells[r + ',' + c] || {} });
            }
            tableRows.push({ tableCells });
          }
          if (!t.open) i++;
          out.push({ startIndex, endIndex: i, table: { rows: t.rows, columns: t.cols, tableRows, tableStyle: { tableColumnProperties: t.widths } } });
        } else out.push(paragraph());
      }
      return out;
    };
    return items(() => false);
  }
  json(title) {
    const lists = (t) => Object.fromEntries(Object.entries(t.lists).map(([id, p]) => [id, { listProperties: { nestingLevels: Array.from({ length: 9 }, () => (/^NUMBERED/.test(p) ? { glyphType: 'DECIMAL' } : p === 'BULLET_CHECKBOX' ? {} : { glyphSymbol: '●' })) } }]));
    const part = (t, ids, key) => Object.fromEntries(ids.map((id) => [id, { [key]: id, content: this.content(t.segs[id]) }]));
    const view = (t, i) => ({
      tabProperties: { tabId: t.id, title: t.title, index: i },
      documentTab: {
        body: { content: this.content(t.segs['']) }, headers: part(t, t.headers, 'headerId'), footers: part(t, t.footers, 'footerId'), footnotes: part(t, t.footnotes, 'footnoteId'),
        documentStyle: Object.assign({}, t.style, t.headers[0] ? { defaultHeaderId: t.headers[0] } : {}, t.footers[0] ? { defaultFooterId: t.footers[0] } : {}), lists: lists(t)
      },
      childTabs: this.tabs.filter((x) => x.parent === t.id).map(view)
    });
    return JSON.parse(JSON.stringify({ title, revisionId: 'rev' + this.rev, tabs: this.tabs.filter((t) => !t.parent).map(view) }));
  }
}

/** A small .docx: a real zip with the text of the document. */
function docx(json, extra) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let xml = '';
  const walk = (content) => content.forEach((c) => {
    if (c.paragraph) xml += '<w:p>' + c.paragraph.elements.map((e) => (e.textRun ? '<w:r><w:t>' + esc(e.textRun.content.replace(/\n$/, '')) + '</w:t></w:r>' : '')).join('') + '</w:p>';
    if (c.table) c.table.tableRows.forEach((r) => r.tableCells.forEach((x) => walk(x.content)));
  });
  (function tabs(list) { list.forEach((t) => { const d = t.documentTab; walk(d.body.content); [d.headers, d.footers, d.footnotes].forEach((g) => Object.values(g || {}).forEach((s) => walk(s.content))); tabs(t.childTabs || []); }); })(json.tabs);
  const files = Object.assign({ 'word/document.xml': '<w:document>' + xml + '</w:document>', 'docProps/core.xml': '<cp:coreProperties></cp:coreProperties>' }, extra);
  const local = [], central = []; let at = 0;
  Object.entries(files).forEach(([name, text], n) => {
    const raw = Buffer.from(text), data = n % 2 ? raw : zlib.deflateRawSync(raw), nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n % 2 ? 0 : 8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(n % 2 ? 0 : 8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42);
    local.push(h, nm, data); central.push(c, nm); at += 30 + nm.length + data.length;
  });
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, dir, end]);
}

/**
 * The web addresses the Docs add-on calls. `world`: { google, docs: Map(fileId -> { json() } or FakeDoc),
 * comments: Map, sheets: Map(fileId -> { tab: rows }), picked: Set, docxExtra, hook, docOptions }.
 */
function fetcher(world, user) {
  return (url, params) => {
    const u = new URL(url), body = params.payload && typeof params.payload === 'string' ? JSON.parse(params.payload) : null;
    const answer = (code, value) => ({ getResponseCode: () => code, getContentText: () => (typeof value === 'string' ? value : JSON.stringify(value)), getContent: () => value });
    const m = u.pathname.match(/^\/(?:v1\/documents|v4\/spreadsheets|drive\/v3\/files)\/([^/:]+)(.*)$/);
    const id = m && m[1], rest = m && decodeURIComponent(m[2]);
    const mine = !(u.hostname === 'www.googleapis.com' && !/^\/(comments|export)$/.test(rest || ''));
    if (!mine) return world.google.fetch(url, params, user);
    const file = world.google.files.get(id);
    if (!world.picked.has(id) && !(file && world.google.canSee(file, user))) return answer(404, { error: {} });
    if (world.hook) { const r = world.hook(params.method, u, body); if (r) return answer(r, { error: {} }); }
    try {
      if (u.hostname === 'sheets.googleapis.com') {
        const s = world.sheets.get(id);
        if (!rest) return answer(200, { sheets: Object.keys(s).map((title) => ({ properties: { title, sheetType: 'GRID', gridProperties: { rowCount: Math.max(1000, s[title].length) } } })) });
        const [, title, a, b] = rest.match(/^\/values\/'(.*)'!(\d+):(\d+)$/);
        return answer(200, { values: s[title.replace(/''/g, '\'')].slice(a - 1, b) });
      }
      if (!world.docs.has(id) && file) world.docs.set(id, new FakeDoc(world.docOptions));
      const doc = world.docs.get(id), title = file ? file.name : 'Ada Lovelace plan';
      if (rest === '/comments') return answer(200, { comments: world.comments.get(id) || [] });
      if (rest === '/export') return answer(200, Array.from(docx(doc.json(title), world.docxExtra)));
      if (rest === ':batchUpdate') return answer(200, { replies: doc.batch(body.requests) });
      return answer(200, doc.json(title));
    } catch (e) { if (e.status) return answer(e.status, { error: { message: e.message } }); throw e; }
  };
}

module.exports = { FakeDoc, fetcher, docx };
