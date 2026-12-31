/**
 * Turns what Google's Docs service returns into a simple model: tabs, paragraphs and tables, with
 * the text of each paragraph in one piece. No page code, so it can be tested in Node.
 *
 * Model: { revisionId, title, suggestions, problems, leftOut, notKept, people, tabs: [tab] }
 *   tab:   { id, name, parent (position in tabs, or -1), page, body, header, footer, notes: [items] }
 *   item:  { type: 'para', text, runs: [{ start, end, style }], style, list, marks: [{ at, note }], breakAfter, where }
 *          { type: 'table', cols, widths, rows: [[{ items, color, colSpan, rowSpan }]] }
 *          { type: 'section', kind }
 *
 * Anything this code does not know is a problem that stops the run. It is never skipped quietly.
 */
var PmuDocRead = (function () {
  'use strict';

  var KEY_MARK = 'pmu-key-record';
  var TEXT_KEYS = ['bold', 'italic', 'underline', 'strikethrough', 'smallCaps', 'baselineOffset', 'fontSize', 'foregroundColor', 'backgroundColor', 'weightedFontFamily'];
  var PARA_KEYS = ['namedStyleType', 'alignment', 'lineSpacing', 'spaceAbove', 'spaceBelow', 'indentStart', 'indentEnd', 'indentFirstLine', 'direction'];
  var PAGE_KEYS = ['pageSize', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight'];

  function pick(from, keys) {
    var out = {};
    keys.forEach(function (k) { if (from && from[k] !== undefined) out[k] = from[k]; });
    return out;
  }

  function textStyle(s) {
    var out = pick(s, TEXT_KEYS);
    if (s && s.link) { delete out.foregroundColor; delete out.underline; }
    // A font name is free text, so only an ordinary-looking one is copied.
    if (out.weightedFontFamily && !/^[A-Za-z0-9 \-]{1,50}$/.test(out.weightedFontFamily.fontFamily || '')) delete out.weightedFontFamily;
    return out;
  }

  /** Counts suggested edits anywhere in the document, whatever they apply to. */
  function countSuggestions(json) {
    var ids = {};
    (function look(v) {
      if (Array.isArray(v)) { v.forEach(look); return; }
      if (!v || typeof v !== 'object') return;
      Object.keys(v).forEach(function (k) {
        var x = v[k];
        if (/^suggested/.test(k) && x) {
          if (typeof x === 'string') ids[x] = true;
          else (Array.isArray(x) ? x : Object.keys(x)).forEach(function (id) { ids[id] = true; });
        } else look(x);
      });
    })(json.tabs || []);
    return Object.keys(ids).length;
  }

  function parse(json, keyLines) {
    var doc = { revisionId: json.revisionId || null, title: json.title || '', suggestions: countSuggestions(json), problems: [], leftOut: [], notKept: [], people: [], tabs: [] };
    var keyPages = 0;

    function notKept(text) { if (doc.notKept.indexOf(text) === -1) doc.notKept.push(text); }

    function readTab(raw, parent) {
      var props = raw.tabProperties || {};
      var tab = { id: props.tabId, name: props.title || '', parent: parent, page: {}, body: [], header: [], footer: [], notes: [] };
      var at = doc.tabs.push(tab) - 1;
      var t = raw.documentTab;
      if (!t) doc.problems.push({ tab: tab.name, where: '', message: 'It is a kind of tab this add-on cannot read.' });
      else readContents(t, tab);
      (raw.childTabs || []).forEach(function (c) { readTab(c, at); });
    }

    function readContents(t, tab) {
      var tables = 0, noteIds = [];
      tab.page = pick(t.documentStyle, PAGE_KEYS);
      if ((((t.documentStyle || {}).documentFormat) || {}).documentMode === 'PAGELESS') notKept('Pageless layout (the masked copy has pages)');

      function problem(where, message) { doc.problems.push({ tab: tab.name, where: where, message: message }); }
      function leftOut(where, what, text) { doc.leftOut.push({ tab: tab.name, where: where, what: what, text: text || '' }); }

      function objectMarker(holder, where) {
        var o = (holder && (holder.inlineObjectProperties || holder.positionedObjectProperties) || {}).embeddedObject || {};
        var what = o.linkedContentReference ? 'Chart' : o.embeddedDrawingProperties ? 'Drawing' : 'Image';
        leftOut(where, what, [o.title, o.description].filter(Boolean).join(' '));
        return '[' + what + ' left out]';
      }

      /** One paragraph, or two when a page break sits in the middle of it. */
      function readParagraph(p, where, isNoteStart) {
        var out = [], cur;
        var list = null;
        if (p.bullet) {
          var level = p.bullet.nestingLevel || 0;
          var nest = ((((t.lists || {})[p.bullet.listId] || {}).listProperties || {}).nestingLevels || [])[level] || {};
          list = { id: p.bullet.listId, level: level, preset: preset(nest) };
          if (list.preset === 'BULLET_CHECKBOX') notKept('Which boxes are ticked in a checklist');
          if (/^NUMBERED/.test(list.preset)) notKept('Unusual list numbering, such as a list that continues after other text');
        }
        function begin() {
          cur = { type: 'para', text: '', runs: [], style: pick(p.paragraphStyle, PARA_KEYS), list: list, marks: [], breakAfter: false, where: where };
          out.push(cur);
        }
        function add(text, style) {
          if (/\ue907/.test(text)) problem(where, 'It holds something Google does not let the add-on read.');
          // Same length, so positions stay right. Google removes these characters from text it is given.
          var clean = text.replace(/[\u0000-\u0008\u000c-\u001f]/g, ' ').replace(/[\ue000-\uf8ff]/g, '\u25a1');
          if (/[\ue000-\uf8ff]/.test(text)) notKept('Special symbols from a private font (shown as \u25a1)');
          // In a list, Google would turn leading tabs into list levels.
          if (list && !cur.text.trim()) clean = clean.replace(/^\s*/, function (m) { return m.replace(/\t/g, ' '); });
          if (!clean) return;
          cur.runs.push({ start: cur.text.length, end: cur.text.length + clean.length, style: textStyle(style) });
          cur.text += clean;
        }
        begin();
        (p.positionedObjectIds || []).forEach(function (id) { add(objectMarker((t.positionedObjects || {})[id], where), {}); });
        (p.elements || []).forEach(function (e) {
          var x;
          if ((x = e.textRun)) {
            if (x.textStyle && x.textStyle.link) {
              var link = x.textStyle.link;
              leftOut(where, 'Link address', link.url || '');
            }
            add((x.content || '').replace(/\n$/, ''), x.textStyle);
          } else if ((x = e.person)) {
            var who = x.personProperties || {};
            if (!who.name && !who.email) problem(where, 'It has a people chip the add-on cannot read.');
            doc.people.push({ name: who.name || '', email: who.email || '' });
            leftOut(where, 'People chip (its text is kept and checked)', who.email);
            add(who.name || who.email || '', x.textStyle);
          } else if ((x = e.richLink)) {
            var r = x.richLinkProperties || {};
            leftOut(where, 'Smart chip link (its text is kept and checked)', r.uri);
            if (!r.title) problem(where, 'It has a smart chip the add-on cannot read.');
            add(r.title || '', x.textStyle);
          } else if ((x = e.dateElement)) {
            var d = (x.dateElementProperties || {}).displayText;
            if (!d) problem(where, 'It has a date chip the add-on cannot read.');
            add(d || '', x.textStyle);
          } else if ((x = e.dropdown)) {
            var v = (x.dropdownProperties || {}).displayValue;
            if (!v) problem(where, 'It has a dropdown the add-on cannot read.');
            notKept('Dropdowns (the chosen value is kept as text; the other choices are left out)');
            add(v || '', x.textStyle);
          } else if ((x = e.footnoteReference)) {
            noteIds.push(x.footnoteId);
            cur.marks.push({ at: cur.text.length, note: noteIds.length - 1 });
          } else if ((x = e.inlineObjectElement)) {
            add(objectMarker((t.inlineObjects || {})[x.inlineObjectId], where), {});
          } else if (e.pageBreak) {
            cur.breakAfter = true;
            begin();
          } else if (e.columnBreak) notKept('Column breaks');
          else if (e.horizontalRule) notKept('Horizontal lines');
          else if (e.autoText) notKept('Automatic page numbers');
          else if (e.equation) problem(where, 'It has an equation, which Google does not let the add-on read. Replace it with text or delete it.');
          else problem(where, 'It holds something this add-on does not know how to read.');
        });
        // A page break at the very end already closes its paragraph.
        if (out.length > 1 && !cur.text && !cur.marks.length) out.pop();
        // Google starts every footnote with a space.
        if (isNoteStart && /^ /.test(out[0].text)) cutFirst(out[0]);
        return out;
      }

      function readItems(content, where, inTable, isNote) {
        var out = [], n = 0;
        (content || []).forEach(function (c, i) {
          if (c.paragraph) {
            n++;
            var place = inTable ? where : where + ', paragraph ' + n;
            readParagraph(c.paragraph, place, isNote && i === 0).forEach(function (p) { out.push(p); });
          } else if (c.table) {
            var number = ++tables;
            var made = readTable(c.table, number);
            if (inTable) {
              notKept('Tables inside other tables (their text is kept as paragraphs)');
              made.rows.forEach(function (row) { row.forEach(function (cell) { out = out.concat(cell.items); }); });
            } else out.push(made);
          } else if (c.sectionBreak) {
            var s = c.sectionBreak.sectionStyle || {};
            if ((s.columnProperties || []).length > 1) notKept('Text in columns');
            if (i > 0) out.push({ type: 'section', kind: s.sectionType === 'CONTINUOUS' ? 'CONTINUOUS' : 'NEXT_PAGE' });
          } else if (c.tableOfContents) {
            leftOut(where, 'Table of contents');
            out.push({ type: 'para', text: '[Table of contents left out]', runs: [], style: {}, list: null, marks: [], breakAfter: false, where: where });
          } else problem(where, 'It holds something this add-on does not know how to read.');
        });
        return out;
      }

      function readTable(table, number) {
        var cols = table.columns || 0;
        var rows = (table.tableRows || []).map(function (row, r) {
          return (row.tableCells || []).map(function (cell, c) {
            var s = cell.tableCellStyle || {};
            if ((s.columnSpan || 1) > 1 || (s.rowSpan || 1) > 1) notKept('Merged table cells, if Google refuses to merge them again');
            return { items: readItems(cell.content, 'Table ' + number + ', row ' + (r + 1) + ', column ' + (c + 1), true), color: s.backgroundColor || null, colSpan: s.columnSpan || 1, rowSpan: s.rowSpan || 1 };
          });
        });
        rows.forEach(function (r) { cols = Math.max(cols, r.length); });
        notKept('Custom table borders');
        return { type: 'table', cols: cols, rows: rows, widths: ((table.tableStyle || {}).tableColumnProperties || []).map(function (w) { return w.widthType === 'FIXED_WIDTH' && w.width ? w.width : null; }) };
      }

      var content = withoutKeyPage(t, tab);
      tab.body = readItems(content, 'Main text');

      var first = ((content[0] || {}).sectionBreak || {}).sectionStyle || {}, style = t.documentStyle || {};
      ['header', 'footer'].forEach(function (kind) {
        var Kind = kind === 'header' ? 'Header' : 'Footer';
        var main = first['default' + Kind + 'Id'] || style['default' + Kind + 'Id'];
        var all = t[kind + 's'] || {};
        Object.keys(all).sort(function (a, b) { return (b === main) - (a === main); }).forEach(function (id) {
          var name = id === main ? Kind : [first, style].some(function (s) { return s['firstPage' + Kind + 'Id'] === id; }) ? 'First page ' + kind
            : [first, style].some(function (s) { return s['evenPage' + Kind + 'Id'] === id; }) ? 'Even page ' + kind : 'Other ' + kind;
          var items = readItems(all[id].content, name);
          if (!hasText(items)) return;
          if (id === main) { tab[kind] = items; return; }
          notKept('Separate headers and footers for the first page, even pages or later sections (their text is moved to the end of the tab)');
          atEnd('[' + name + ']', items);
        });
      });
      function atEnd(title, items) {
        tab.body.push({ type: 'para', text: title, runs: [], style: {}, list: null, marks: [], breakAfter: false, where: title });
        tab.body = tab.body.concat(items);
      }
      var notes = t.footnotes || {};
      noteIds.forEach(function (id, i) {
        if (!notes[id]) problem('Footnote ' + (i + 1), 'The add-on cannot read this footnote.');
        tab.notes.push(readItems((notes[id] || {}).content, 'Footnote ' + (i + 1), false, true));
      });
      Object.keys(notes).forEach(function (id) {
        if (noteIds.indexOf(id) === -1) problem('Footnotes', 'It has a footnote that is not attached to any text.');
      });
    }

    /** The body without this add-on's own key page, which must be exactly what the key record says. */
    function withoutKeyPage(t, tab) {
      var content = (t.body || {}).content || [];
      var marks = ((t.namedRanges || {})[KEY_MARK] || {}).namedRanges || [];
      if (!marks.length) return content;
      keyPages++;
      var from = Infinity, to = 0;
      marks.forEach(function (m) { (m.ranges || []).forEach(function (r) { from = Math.min(from, r.startIndex || 0); to = Math.max(to, r.endIndex || 0); }); });
      var before = content.filter(function (c) { return (c.endIndex || 0) <= from; });
      var rest = content.slice(before.length);
      var plain = rest.every(function (c) {
        return c.paragraph && !(c.paragraph.positionedObjectIds || []).length && (c.paragraph.elements || []).every(function (e) { return e.textRun || e.pageBreak; });
      });
      var lines = plain ? rest.map(function (c) { return c.paragraph.elements.map(function (e) { return e.textRun ? e.textRun.content : ''; }).join('').replace(/\n$/, ''); }) : [];
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      if (marks.length !== 1 || !keyLines || lines[0] !== '' || JSON.stringify(lines.slice(1)) !== JSON.stringify(keyLines)) {
        doc.problems.push({ tab: tab.name, where: 'Key page', message: 'It started as a key record, but it was edited or holds something else.' });
        return content;
      }
      return before;
    }

    (json.tabs || []).forEach(function (raw) { readTab(raw, -1); });
    if (!doc.tabs.length) doc.problems.push({ tab: '', where: '', message: 'Google returned no tabs for this document.' });
    if (keyLines && keyPages !== 1) doc.problems.push({ tab: '', where: 'Key page', message: 'The add-on could not find the key record it expected.' });
    return doc;
  }

  function preset(nest) {
    var numbered = { DECIMAL: 'NUMBERED_DECIMAL_ALPHA_ROMAN', ZERO_DECIMAL: 'NUMBERED_ZERODECIMAL_ALPHA_ROMAN', UPPER_ALPHA: 'NUMBERED_UPPERALPHA_ALPHA_ROMAN', UPPER_ROMAN: 'NUMBERED_UPPERROMAN_UPPERALPHA_DECIMAL', ALPHA: 'NUMBERED_DECIMAL_ALPHA_ROMAN', ROMAN: 'NUMBERED_DECIMAL_ALPHA_ROMAN' };
    if (nest.glyphSymbol) return 'BULLET_DISC_CIRCLE_SQUARE';
    // Google reports a checklist as a list with neither a symbol nor a number type.
    return numbered[nest.glyphType] || 'BULLET_CHECKBOX';
  }

  function cutFirst(p) {
    p.text = p.text.slice(1);
    p.runs = p.runs.map(function (r) { return { start: Math.max(0, r.start - 1), end: r.end - 1, style: r.style }; }).filter(function (r) { return r.end > r.start; });
    p.marks.forEach(function (m) { m.at = Math.max(0, m.at - 1); });
  }

  function hasText(items) { var any = false; each(items, function (p) { if (p.text.trim() || p.marks.length) any = true; }); return any; }

  function each(items, f) {
    items.forEach(function (x) {
      if (x.type === 'para') f(x);
      else if (x.type === 'table') x.rows.forEach(function (row) { row.forEach(function (cell) { each(cell.items, f); }); });
    });
  }

  /** Every paragraph of a tab that holds text, always in the same order. These are the blocks that get checked. */
  function blocks(tab) {
    var out = [];
    [tab.body, tab.header, tab.footer].concat(tab.notes).forEach(function (items) { each(items, function (p) { if (p.text.trim() !== '') out.push(p); }); });
    return out;
  }

  /** What PiiCore needs. */
  function toSource(doc) {
    return {
      parts: doc.tabs.map(function (tab, i) {
        return {
          id: i, name: tab.name, hidden: false, kind: 'text',
          blocks: blocks(tab).map(function (p, b) { return { id: b, text: p.text, where: p.where }; }),
          problems: []
        };
      })
    };
  }

  /** The same document with new tab names and with edits made to each block's text. Formatting follows the text. */
  function edited(doc, names, edits) {
    var copy = JSON.parse(JSON.stringify({ tabs: doc.tabs }));
    copy.tabs.forEach(function (tab, i) {
      tab.name = names[i];
      blocks(tab).forEach(function (p, b) { editParagraph(p, edits[i][b] || []); });
    });
    return copy;
  }

  function editParagraph(p, list) {
    if (!list.length) return;
    var sorted = list.slice().sort(function (a, b) { return a.start - b.start; });
    var text = '', pos = 0, moved = [];
    sorted.forEach(function (e) {
      text += p.text.slice(pos, e.start);
      moved.push({ start: e.start, end: e.end, newStart: text.length, newEnd: text.length + e.text.length });
      text += e.text;
      pos = e.end;
    });
    text += p.text.slice(pos);
    // A position inside replaced text moves to the end of the replacement, so a label has one style.
    function map(at) {
      var shift = 0;
      for (var i = 0; i < moved.length; i++) {
        var m = moved[i];
        if (at <= m.start) break;
        if (at < m.end) return m.newEnd;
        shift = m.newEnd - m.end;
      }
      return at + shift;
    }
    p.runs = p.runs.map(function (r) { return { start: map(r.start), end: map(r.end), style: r.style }; }).filter(function (r) { return r.end > r.start; });
    p.marks.forEach(function (m) { m.at = map(m.at); });
    p.text = text;
  }

  return { parse: parse, blocks: blocks, toSource: toSource, edited: edited };
})();
if (typeof module !== 'undefined') module.exports = PmuDocRead;
