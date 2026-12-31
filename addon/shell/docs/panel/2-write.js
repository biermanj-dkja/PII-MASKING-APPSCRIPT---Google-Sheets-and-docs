/**
 * Writes the model from 1-read.js into a new, empty Google Doc. No page code.
 *
 * It never calculates where things end up: it adds text at the end of each part, reads the document
 * back, and takes every position from what Google says. If the layout is not what was asked for, it stops.
 *
 * io.write(requests) sends one batch and returns the new IDs; io.read() returns Google's document.
 */
var PmuDocWrite = (function () {
  'use strict';

  var MAX_REQUESTS = 300, MAX_CHARACTERS = 200000;

  function mismatch(what) {
    var e = new Error('Google did not lay out the new document as expected (' + what + '). Nothing was marked complete.');
    e.pmuCode = 'layout';
    return e;
  }

  async function send(io, requests, report) {
    var ids = [];
    for (var i = 0; i < requests.length;) {
      var batch = [], size = 0;
      while (i < requests.length && batch.length < MAX_REQUESTS && (batch.length === 0 || size < MAX_CHARACTERS)) {
        size += JSON.stringify(requests[i]).length;
        batch.push(requests[i++]);
      }
      ids = ids.concat(await io.write(batch));
      if (report) report();
    }
    return ids;
  }

  function fieldsOf(o) { return Object.keys(o).join(','); }

  /**
   * Requests that add items to the end of one part of a tab. `plan` lists what the part should then
   * hold: { p: paragraph }, { t: table }, { s: true } for a section break, { x: true } for a blank
   * paragraph Google needs next to a table.
   */
  function append(items, tabId, segmentId, made) {
    var requests = [], plan = [], text = '', fresh = true;
    function end() { var l = { tabId: tabId }; if (segmentId) l.segmentId = segmentId; return l; }
    function flush() { if (text) requests.push({ insertText: { endOfSegmentLocation: end(), text: text } }); text = ''; }
    items.forEach(function (item, i) {
      if (item.type === 'para') {
        var pos = 0;
        item.marks.forEach(function (m) {
          text += item.text.slice(pos, m.at);
          pos = m.at;
          flush();
          made.notes.push({ request: requests.length, note: m.note });
          requests.push({ createFootnote: { endOfSegmentLocation: end() } });
        });
        text += item.text.slice(pos);
        plan.push({ p: item });
        fresh = false;
        if (item.breakAfter) {
          flush();
          requests.push({ insertPageBreak: { endOfSegmentLocation: end() } });
          fresh = true;
        } else if (i + 1 < items.length && items[i + 1].type === 'para') {
          text += '\n';
          fresh = true;
        }
        return;
      }
      flush();
      if (fresh) plan.push({ x: true });
      if (item.type === 'table') {
        requests.push({ insertTable: { endOfSegmentLocation: end(), rows: item.rows.length, columns: item.cols } });
        plan.push({ t: item });
      } else {
        requests.push({ insertSectionBreak: { endOfSegmentLocation: end(), sectionType: item.kind } });
        plan.push({ s: true });
      }
      fresh = true;
    });
    flush();
    if (fresh) plan.push({ x: true });
    return { requests: requests, plan: plan };
  }

  /** Pairs the plan with what Google returned, or stops. */
  function pair(plan, content, isBody) {
    var got = (content || []).slice(isBody ? 1 : 0);
    if (got.length !== plan.length) throw mismatch('a different number of paragraphs');
    return plan.map(function (x, i) {
      if (!!x.t !== !!got[i].table || !!x.s !== !!got[i].sectionBreak) throw mismatch('a table or break in another place');
      return { want: x, got: got[i] };
    });
  }

  function rawTabs(json) {
    var byId = {};
    (function walk(tabs) { (tabs || []).forEach(function (t) { byId[t.tabProperties.tabId] = t.documentTab; walk(t.childTabs); }); })(json.tabs);
    return byId;
  }

  function cellStart(cell) {
    var first = (cell.content || [])[0];
    if (!first || !first.paragraph) throw mismatch('a table cell without text');
    return first.startIndex || 0;
  }

  /** Text for every table cell, last cell first, so earlier positions stay right. */
  function fillTables(paired, tabId, segmentId, made) {
    var requests = [];
    function where(at) { var l = { at: at, tabId: tabId }; if (segmentId) l.segmentId = segmentId; return l; }
    paired.slice().reverse().forEach(function (x) {
      if (!x.want.t) return;
      var rows = x.want.t.rows, got = x.got.table.tableRows || [];
      if (got.length !== rows.length) throw mismatch('a table with other rows');
      for (var r = rows.length - 1; r >= 0; r--) for (var c = rows[r].length - 1; c >= 0; c--) {
        if (!(got[r].tableCells || [])[c]) throw mismatch('a table with other columns');
        var start = cellStart(got[r].tableCells[c]), items = rows[r][c].items;
        var text = items.map(function (p) { return p.text; }).join('\n');
        if (text) requests.push({ insertText: { location: where(start), text: text } });
        var marks = [], pos = start;
        items.forEach(function (p) { p.marks.forEach(function (m) { marks.push({ at: pos + m.at, note: m.note }); }); pos += p.text.length + 1; });
        marks.reverse().forEach(function (m) {
          made.notes.push({ request: requests.length, note: m.note });
          requests.push({ createFootnote: { location: where(m.at) } });
        });
      }
    });
    return requests;
  }

  /** Paragraph and text formatting, table colors and widths. None of this moves any text. */
  function style(paired, tabId, segmentId, lists, merges) {
    var requests = [];
    function range(a, b) { var l = { startIndex: a, endIndex: b, tabId: tabId }; if (segmentId) l.segmentId = segmentId; return l; }
    function where(at) { var l = { at: at, tabId: tabId }; if (segmentId) l.segmentId = segmentId; return l; }
    var group = null;
    function paragraph(p, got, shift) {
      if (!got.paragraph) throw mismatch('a table where text should be');
      var start = (got.startIndex || 0) + shift, s = Object.assign({}, p.style);
      if (p.list) { delete s.indentStart; delete s.indentFirstLine; delete s.indentEnd; }
      if (Object.keys(s).length) requests.push({ updateParagraphStyle: { range: range(start, got.endIndex), paragraphStyle: s, fields: fieldsOf(s) } });
      p.runs.forEach(function (run) {
        if (!Object.keys(run.style).length) return;
        // Each footnote number takes up one position in the text.
        var a = start + run.start + p.marks.filter(function (m) { return m.at <= run.start; }).length;
        var b = start + run.end + p.marks.filter(function (m) { return m.at < run.end; }).length;
        requests.push({ updateTextStyle: { range: range(a, b), textStyle: run.style, fields: fieldsOf(run.style) } });
      });
      if (!p.list) { group = null; return; }
      if (!group || group.id !== p.list.id) lists.push(group = { id: p.list.id, preset: p.list.preset, range: range, where: where, items: [] });
      group.items.push({ start: start, end: got.endIndex, level: p.list.level });
    }
    paired.forEach(function (x, i) {
      if (x.want.p) { paragraph(x.want.p, x.got, x.isNote ? 1 : 0); return; }
      group = null;
      if (!x.want.t) return;
      var t = x.want.t, at = x.got.startIndex;
      var whole = t.rows.every(function (row) { return row.length === t.cols; });
      t.rows.forEach(function (row, r) {
        row.forEach(function (cell, c) {
          var got = x.got.table.tableRows[r].tableCells[c].content;
          if (got.length !== Math.max(1, cell.items.length)) throw mismatch('a table cell with other paragraphs');
          group = null;
          cell.items.forEach(function (p, n) { paragraph(p, got[n], 0); });
          group = null;
          var place = { tableStartLocation: where(at), rowIndex: r, columnIndex: c };
          if (cell.color) requests.push({ updateTableCellStyle: { tableRange: { tableCellLocation: place, rowSpan: 1, columnSpan: 1 }, tableCellStyle: { backgroundColor: cell.color }, fields: 'backgroundColor' } });
          if (whole && (cell.colSpan > 1 || cell.rowSpan > 1)) merges.push({ mergeTableCells: { tableRange: { tableCellLocation: place, rowSpan: cell.rowSpan, columnSpan: cell.colSpan } } });
        });
      });
      t.widths.forEach(function (w, c) {
        if (w && c < t.cols) requests.push({ updateTableColumnProperties: { tableStartLocation: where(at), columnIndices: [c], tableColumnProperties: { widthType: 'FIXED_WIDTH', width: w }, fields: 'widthType,width' } });
      });
    });
    return requests;
  }

  /** Lists, last one first: Google sets the level from leading tabs, then removes the tabs. */
  function bullets(lists) {
    var requests = [];
    lists.slice().reverse().forEach(function (g) {
      var tabs = 0;
      g.items.slice().reverse().forEach(function (p) {
        tabs += p.level;
        if (p.level) requests.push({ insertText: { location: g.where(p.start), text: new Array(p.level + 1).join('\t') } });
      });
      requests.push({ createParagraphBullets: { range: g.range(g.items[0].start, g.items[g.items.length - 1].end + tabs), bulletPreset: g.preset } });
    });
    return requests;
  }

  /** Fills an empty document. Returns { mergeRefused }. Reading it back and checking it is the caller's job. */
  async function write(doc, io, report) {
    var json = await io.read();
    if (!json.tabs || json.tabs.length !== 1 || json.tabs[0].childTabs && json.tabs[0].childTabs.length) throw mismatch('the new document was not empty');
    var start = PmuDocRead.parse(json, null).tabs[0];
    if (PmuDocRead.blocks(start).length) throw mismatch('the new document was not empty');

    // Tabs, outermost first, because a nested tab needs its parent's ID.
    var ids = [json.tabs[0].tabProperties.tabId];
    await send(io, [{ updateDocumentTabProperties: { tabProperties: { tabId: ids[0], title: doc.tabs[0].name }, fields: 'title' } }]);
    var level = function (i) { return doc.tabs[i].parent < 0 ? 0 : 1 + level(doc.tabs[i].parent); };
    var place = function (i) { return doc.tabs.slice(0, i).filter(function (t) { return t.parent === doc.tabs[i].parent; }).length; };
    for (var depth = 0, left = doc.tabs.length - 1; left > 0; depth++) {
      var now = doc.tabs.map(function (t, i) { return i; }).filter(function (i) { return i > 0 && level(i) === depth; });
      var added = await send(io, now.map(function (i) {
        var p = { title: doc.tabs[i].name, at: place(i) };
        if (doc.tabs[i].parent >= 0) p.parentTabId = ids[doc.tabs[i].parent];
        return { addDocumentTab: { tabProperties: p } };
      }));
      now.forEach(function (i, n) { if (!added[n]) throw mismatch('a missing tab'); ids[i] = added[n]; });
      left -= now.length;
    }

    // Text at the end of each part, then table cells, then footnotes.
    var parts = [], noteIds = doc.tabs.map(function () { return []; });
    async function add(i, items, segmentId, isBody, isNote) {
      var made = { notes: [] };
      var a = append(items, ids[i], segmentId, made);
      var got = await send(io, a.requests, report);
      made.notes.forEach(function (n) { noteIds[i][n.note] = got[n.request]; });
      parts.push({ tab: i, segmentId: segmentId, plan: a.plan, isBody: isBody, isNote: isNote });
    }
    function find(tabs, part) {
      var t = tabs[ids[part.tab]];
      if (!t) throw mismatch('a missing tab');
      if (part.isBody) return t.body.content;
      var s = (t.headers || {})[part.segmentId] || (t.footers || {})[part.segmentId] || (t.footnotes || {})[part.segmentId];
      if (!s) throw mismatch('a missing header, footer or footnote');
      return s.content;
    }
    for (var i = 0; i < doc.tabs.length; i++) {
      var tab = doc.tabs[i], setup = [], kinds = [];
      if (Object.keys(tab.page).length) setup.push({ updateDocumentStyle: { tabId: ids[i], documentStyle: tab.page, fields: fieldsOf(tab.page) } });
      ['header', 'footer'].forEach(function (k) {
        if (!tab[k].length) return;
        kinds.push({ kind: k, request: setup.length });
        var r = {};
        r[k === 'header' ? 'createHeader' : 'createFooter'] = { type: 'DEFAULT', sectionBreakLocation: { tabId: ids[i], at: 0 } };
        setup.push(r);
      });
      var setupIds = await send(io, setup);
      await add(i, tab.body, '', true, false);
      for (var k = 0; k < kinds.length; k++) {
        if (!setupIds[kinds[k].request]) throw mismatch('a missing header or footer');
        await add(i, tab[kinds[k].kind], setupIds[kinds[k].request], false, false);
      }
    }
    if (parts.some(function (p) { return p.plan.some(function (x) { return x.t; }); })) {
      var tabs = rawTabs(await io.read());
      for (var n = 0; n < parts.length; n++) {
        var part = parts[n], made = { notes: [] };
        var fill = fillTables(pair(part.plan, find(tabs, part), part.isBody), ids[part.tab], part.segmentId, made);
        var filled = await send(io, fill, report);
        made.notes.forEach(function (x) { noteIds[part.tab][x.note] = filled[x.request]; });
      }
    }
    for (var t = 0; t < doc.tabs.length; t++) for (var f = 0; f < doc.tabs[t].notes.length; f++) {
      if (!noteIds[t][f]) throw mismatch('a missing footnote');
      await add(t, doc.tabs[t].notes[f], noteIds[t][f], false, true);
    }

    // Formatting, from the positions Google reports now that all text is in place.
    var after = rawTabs(await io.read()), lists = [], merges = [], styles = [];
    parts.forEach(function (part) {
      var paired = pair(part.plan, find(after, part), part.isBody);
      if (part.isNote && paired[0]) paired[0].isNote = true;
      styles = styles.concat(style(paired, ids[part.tab], part.segmentId, lists, merges));
    });
    await send(io, styles, report);
    await send(io, bullets(lists), report);
    var mergeRefused = false;
    if (merges.length) {
      // Merging changes nothing about the text, so a refusal only costs the look of the table.
      try { await send(io, merges.reverse(), report); } catch (e) {
        if (e.pmuCode !== 'google-refused') throw e;
        mergeRefused = true;
      }
    }
    return { mergeRefused: mergeRefused };
  }

  return { write: write };
})();
if (typeof module !== 'undefined') module.exports = PmuDocWrite;
