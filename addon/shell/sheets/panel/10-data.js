/**
 * Sheets workflow without any page code, so it can be tested in Node: reading tabs in blocks,
 * preparing them for PiiCore, writing new files, and reading them back.
 *
 * A "tab" here is { id, name, hidden, rowCount, columnCount, text, values, formats, formatList, ... },
 * where text is what each cell shows. `host` is ctx.host.
 */
var PmuSheets = (function () {
  'use strict';

  var CELLS_PER_BLOCK = 20000;

  function problem(code, message) { return PmuFlow.PmuError(code, message); }

  function blocksOf(rowCount, columnCount) {
    var size = Math.max(1, Math.floor(CELLS_PER_BLOCK / Math.max(1, columnCount))), out = [];
    for (var r = 0; r < rowCount; r += size) out.push({ startRow: r, rowCount: Math.min(size, rowCount - r) });
    return out;
  }

  // ---------- Reading ----------

  async function readTab(host, fileId, about, onBlock) {
    var tab = Object.assign({}, about, {
      text: [], values: [], formats: [], formatList: [], chips: [], links: [], pictures: [], connected: [],
      counts: { notes: 0, formulas: 0, dropdowns: 0 }, hiddenRows: 0, filteredRows: 0, hiddenColumns: []
    });
    if (!about.columnCount) return tab;
    var blocks = blocksOf(about.rowCount, about.columnCount);
    for (var i = 0; i < blocks.length; i++) {
      var b = await host('readCells', { fileId: fileId, tabId: about.id, startRow: blocks[i].startRow, rowCount: blocks[i].rowCount, columnCount: about.columnCount });
      if (b.text.length !== blocks[i].rowCount) throw problem('read-short', 'Google Sheets returned only part of a tab. Try again.');
      var from = tab.formatList.length;
      tab.formatList = tab.formatList.concat(b.formatList);
      for (var r = 0; r < b.text.length; r++) {
        tab.text.push(b.text[r]);
        tab.values.push(b.values[r].map(function (v, c) { return v === null ? b.text[r][c] : v; }));
        tab.formats.push(b.formats[r].map(function (f) { return f < 0 ? -1 : f + from; }));
      }
      ['chips', 'links', 'pictures', 'connected'].forEach(function (k) { tab[k] = tab[k].concat(b[k]); });
      ['notes', 'formulas', 'dropdowns'].forEach(function (k) { tab.counts[k] += b.counts[k]; });
      tab.hiddenRows += b.hiddenRows;
      tab.filteredRows += b.filteredRows;
      if (!i) tab.hiddenColumns = b.hiddenColumns;
      if (onBlock) onBlock();
    }
    return tab;
  }

  /** Drops empty rows and columns at the end, which only a file's grid size adds. */
  function trimTab(tab) {
    var rows = 0, columns = 0;
    tab.text.forEach(function (row, r) {
      row.forEach(function (t, c) {
        if (t === '' && tab.values[r][c] === '') return;
        rows = r + 1;
        columns = Math.max(columns, c + 1);
      });
    });
    ['text', 'values', 'formats'].forEach(function (k) { tab[k] = tab[k].slice(0, rows).map(function (row) { return row.slice(0, columns); }); });
    tab.rowCount = rows;
    tab.columnCount = columns;
    return tab;
  }

  /** Reads every tab except the key record. Stops if any tab cannot be read safely. */
  async function readFile(host, about, onProgress) {
    var wanted = about.tabs.filter(function (t) { return !t.isKeyRecord; });
    var bad = wanted.filter(function (t) { return t.problem; });
    if (bad.length) throw problem('tab-problem', bad.map(function (t) { return 'Tab "' + t.name + '" cannot be processed. ' + t.problem; }).join(' '));
    var tabs = [];
    for (var i = 0; i < wanted.length; i++) {
      if (onProgress) onProgress('Reading tab ' + (i + 1) + ' of ' + wanted.length + '...');
      tabs.push(trimTab(await readTab(host, about.fileId, wanted[i])));
    }
    return { fileId: about.fileId, name: about.name, locale: about.locale, timeZone: about.timeZone, tabs: tabs };
  }

  // ---------- Preparing for PiiCore ----------

  function patternsOf(tab) {
    return tab.formats.map(function (row) { return row.map(function (f) { return f < 0 ? '' : tab.formatList[f].pattern; }); });
  }

  /** First guess for the review screen. The user confirms every tab. */
  function suggestChoices(core, tab, headerRow) {
    var h = headerRow === undefined ? (tab.rowCount ? core.detectHeaderRow(tab.text) : -1) : headerRow;
    var types = [];
    for (var c = 0; c < tab.columnCount; c++) types.push(h < 0 ? 'keep' : core.suggestColumnType(tab.text[h][c]));
    // A column with people chips holds people, whatever its header says.
    tab.chips.forEach(function (chip) { if (chip.kind === 'person' && chip.row > h && types[chip.col] === 'keep') types[chip.col] = /@/.test(chip.text) ? 'email' : 'full'; });
    return { headerRow: h, types: types, asText: [], confirmed: tab.rowCount === 0 };
  }

  function inOutput(choice, at) { return at.row >= Math.max(0, choice.headerRow) && choice.types[at.col] !== 'remove'; }

  /** What stops this tab: things in cells that would be in the output but cannot be checked. */
  function problemsOf(core, tab, choice) {
    var out = [];
    function list(items, message) {
      items.filter(function (x) { return inOutput(choice, x); }).forEach(function (x) { out.push({ where: core.columnLetter(x.col) + (x.row + 1), message: message }); });
    }
    list(tab.pictures, 'a cell holds a picture, which cannot be checked. Remove the picture, or set its column to "Remove column entirely".');
    list(tab.connected, 'a cell is connected to an outside data source.');
    return out;
  }

  function buildSource(core, file, choices) {
    return {
      parts: file.tabs.map(function (tab) {
        var choice = choices[tab.id];
        return {
          id: tab.id, name: tab.name, hidden: tab.hidden, kind: 'table', rows: tab.text, headerIndex: choice.headerRow, columnTypes: choice.types,
          formats: patternsOf(tab), values: tab.values, writeAsText: choice.asText, problems: problemsOf(core, tab, choice)
        };
      })
    };
  }

  /**
   * People and addresses that a cell holds without showing them, or shows without saying they are a
   * person. They are looked for on every tab. None of this content is copied.
   */
  function hiddenValues(file, choices) {
    var out = [], seen = {};
    function add(type, value) {
      var text = String(value || '').trim();
      if (!text || text.length > 100 || !/[^\W_]|[^\x00-\x7f]/.test(text) || /(first|last|id|email|other)-\d+/i.test(text)) return;
      var key = type + '|' + text.toLowerCase();
      if (!seen[key]) out.push({ type: type, text: text });
      seen[key] = true;
    }
    file.tabs.forEach(function (tab) {
      var choice = choices[tab.id];
      tab.chips.forEach(function (chip) {
        if (chip.kind !== 'person' || !inOutput(choice, chip)) return;
        add('email', chip.target);
        var type = choice.types[chip.col];
        // In a name or ID column the whole cell already becomes one label.
        if (type === 'keep' || type === 'free') add(/@/.test(chip.text) ? 'email' : 'full', chip.text);
      });
      tab.links.forEach(function (link) {
        if (!/^mailto:/i.test(link.target) || !inOutput(choice, link)) return;
        var address = link.target.slice(7).split('?')[0];
        try { address = decodeURIComponent(address); } catch (e) { /* use it as written */ }
        address.split(',').forEach(function (one) { if (/^[^\s@]+@[^\s@]+$/.test(one.trim())) add('email', one); });
      });
    });
    return out;
  }

  /** False for the links Google adds by itself to text that is already a web or email address. */
  function isHiddenLink(tab, link) {
    function plain(s) { return String(s).toLowerCase().replace(/^(mailto:|https?:\/\/)/, '').replace(/\/$/, ''); }
    return tab.text[link.row] === undefined || String(tab.text[link.row][link.col]).toLowerCase().indexOf(plain(link.target)) === -1;
  }
  function hiddenLinks(tab) { return tab.links.filter(function (link) { return isHiddenLink(tab, link); }); }

  /** What is in the original and will not be in the masked copy, for the review screen. */
  function leftOut(tab) {
    var out = [];
    function say(n, one, many) { if (n) out.push(n + ' ' + (n === 1 ? one : many)); }
    say(tab.counts.formulas, 'formula (its result is used)', 'formulas (their results are used)');
    say(tab.counts.notes, 'note', 'notes');
    say(hiddenLinks(tab).length, 'link address', 'link addresses');
    say(tab.chips.length, 'chip (its visible text is used)', 'chips (their visible text is used)');
    say(tab.counts.dropdowns, 'dropdown or cell rule', 'dropdowns or cell rules');
    say(tab.pictures.length, 'picture in a cell', 'pictures in cells');
    say(tab.floating || 0, 'chart, picture or drawing', 'charts, pictures or drawings');
    return out;
  }

  /** One fingerprint per tab, so a change can be named. It covers contents, formats and special cells. */
  async function fingerprint(core, file) {
    var out = [];
    for (var i = 0; i < file.tabs.length; i++) {
      var t = file.tabs[i];
      out.push({
        name: t.name,
        print: await core.fingerprintSource({
          parts: [{ id: t.id, name: t.name, hidden: t.hidden, kind: 'table', rows: t.text, formats: patternsOf(t), values: t.values, problems: [t.chips, t.links, t.pictures, t.connected] }]
        })
      });
    }
    return out;
  }

  /** The names of tabs that differ, or an empty list. A changed set or order of tabs counts too. */
  function changedTabs(before, after) {
    if (before.length !== after.length) return ['the list of tabs'];
    return before.filter(function (b, i) { return b.print !== after[i].print; }).map(function (b) { return '"' + b.name + '"'; });
  }

  /** Reads the open original again. Returns what changed since `prints` were taken, or an empty list. */
  async function changedSince(core, host, prints, onProgress) {
    return changedTabs(prints, await fingerprint(core, await readFile(host, await host('inspectSpreadsheet', {}), onProgress)));
  }

  /** The last check before the key record is added: writing a large file can take minutes. */
  async function requireUnchanged(core, host, prints, onProgress) {
    var changed = await changedSince(core, host, prints, onProgress);
    if (changed.length) throw problem('changed', 'The original changed while the masked copy was being written (' + changed.join(', ') + '), so the copy was not finished. Review the original again.');
  }

  // ---------- Writing ----------

  /**
   * A plan is { locale, timeZone, tabs: [{ name, hidden, grid, formatList, copyOf(r, c) }] }. grid holds the text
   * each cell must show. copyOf gives { value, format } when a number or true/false may keep its own
   * value, and null when the text itself is written.
   */
  function planMasked(core, file, result) {
    return {
      locale: file.locale, timeZone: file.timeZone,
      tabs: result.parts.map(function (part, i) {
        var tab = file.tabs[i], skip = part.hasHeader ? 1 : 0;
        return {
          name: part.name, hidden: part.hidden, grid: core.expectedGrid(part), width: part.outTypes.length, formatList: tab.formatList,
          copyOf: function (r, c) {
            var from = part.copyFrom(r - skip, c);
            return from ? { value: tab.values[from.row][from.col], format: tab.formats[from.row][from.col] } : null;
          }
        };
      })
    };
  }

  function planRestored(file, restored) {
    return {
      locale: file.locale, timeZone: file.timeZone,
      tabs: restored.parts.map(function (part, i) {
        var tab = file.tabs[i], changed = new Set(part.restored.map(function (x) { return x[0] + ',' + x[1]; }));
        return {
          name: part.name, hidden: tab.hidden, grid: part.rows, width: tab.columnCount, formatList: tab.formatList,
          copyOf: function (r, c) { return changed.has(r + ',' + c) ? null : { value: tab.values[r][c], format: tab.formats[r][c] }; }
        };
      })
    };
  }

  function encodeCell(tab, r, c, asText) {
    var text = tab.grid[r][c];
    if (text === undefined || text === null || text === '') return null;
    var copy = asText && asText.has(r + ',' + c) ? null : tab.copyOf(r, c);
    if (copy && (typeof copy.value === 'number' || typeof copy.value === 'boolean')) return [copy.value, copy.format];
    return String(text);
  }

  async function writeBlock(host, fileId, tabId, tab, block, asText) {
    var rows = [];
    for (var r = block.startRow; r < block.startRow + block.rowCount; r++) {
      var row = [];
      for (var c = 0; c < tab.width; c++) row.push(encodeCell(tab, r, c, asText));
      rows.push(row);
    }
    await host('writeCells', { fileId: fileId, tabId: tabId, startRow: block.startRow, formatList: tab.formatList, rows: rows });
  }

  /**
   * Fills a new, empty file and reads it back. A number that Google shows differently in the new file
   * is written again as the text that was reviewed. Returns { tabs, savedAsText }, where tabs is what
   * the file now holds. The caller must still compare it with what was reviewed.
   */
  async function writeFile(host, fileId, plan, onProgress) {
    var say = onProgress || function () {};
    // Google and Excel both need one visible tab.
    var allHidden = plan.tabs.every(function (t) { return t.hidden; });
    var tabs = plan.tabs.map(function (t, i) { return { name: t.name, hidden: t.hidden && !(allHidden && i === 0), rowCount: t.grid.length, columnCount: t.width }; });
    say('Making the tabs...');
    var ids = await host('makeTabs', { fileId: fileId, locale: plan.locale, timeZone: plan.timeZone, tabs: tabs });
    var savedAsText = 0;
    for (var i = 0; i < plan.tabs.length; i++) {
      var tab = plan.tabs[i], blocks = tab.width ? blocksOf(tab.grid.length, tab.width) : [];
      say('Writing tab ' + (i + 1) + ' of ' + plan.tabs.length + '...');
      for (var b = 0; b < blocks.length; b++) await writeBlock(host, fileId, ids[i], tab, blocks[b]);
      if (!blocks.length) continue;
      say('Checking tab ' + (i + 1) + ' of ' + plan.tabs.length + '...');
      var back = await readTab(host, fileId, { id: ids[i], rowCount: tab.grid.length, columnCount: tab.width });
      var asText = new Set();
      for (var r = 0; r < tab.grid.length; r++) for (var c = 0; c < tab.width; c++) {
        if (back.text[r][c] !== String(tab.grid[r][c] == null ? '' : tab.grid[r][c]) && Array.isArray(encodeCell(tab, r, c))) asText.add(r + ',' + c);
      }
      if (!asText.size) continue;
      savedAsText += asText.size;
      var rowsToFix = new Set(Array.from(asText, function (k) { return Number(k.split(',')[0]); }));
      for (b = 0; b < blocks.length; b++) {
        var from = blocks[b].startRow, to = from + blocks[b].rowCount;
        if (Array.from(rowsToFix).some(function (x) { return x >= from && x < to; })) await writeBlock(host, fileId, ids[i], tab, blocks[b], asText);
      }
    }
    return { savedAsText: savedAsText, unhidFirst: allHidden };
  }

  /** Everything in a file this add-on made, as it is now. */
  async function readOutput(host, fileId, onProgress) {
    return readFile(host, await host('inspectSpreadsheet', { fileId: fileId }), onProgress);
  }

  /** Reads the masked file back, compares it with the review and checks it for leaks. Throws unless it is right. */
  async function verifyMasked(core, host, fileId, result, written, onProgress) {
    var now = await readOutput(host, fileId, onProgress);
    if (now.tabs.some(function (t) { return t.chips.length || hiddenLinks(t).length || t.pictures.length || t.counts.notes || t.counts.formulas || t.counts.dropdowns || t.floating; })) {
      throw problem('verify-failed', 'The masked copy holds something that was not reviewed, so it was not finished. Do not use it.');
    }
    var check = await core.verifyOutput(result, now.tabs.map(function (t, i) {
      return { name: t.name, hidden: written.unhidFirst && i === 0 ? undefined : t.hidden, rows: t.text };
    }));
    if (!check.ok) throw problem('verify-failed', 'The masked copy did not pass its last check, so it was not finished. Do not use it. ' + (check.differences.join(' ') || 'The leak check found something that was not there during the review.'));
    return now;
  }

  function verifyRestored(plan, now) {
    var ok = now.tabs.length === plan.tabs.length && plan.tabs.every(function (t, i) {
      var got = now.tabs[i];
      if (got.name !== t.name) return false;
      for (var r = 0; r < Math.max(t.grid.length, got.text.length); r++) for (var c = 0; c < Math.max(t.width, got.columnCount); c++) {
        var want = (t.grid[r] || [])[c], have = (got.text[r] || [])[c];
        if (String(want == null ? '' : want) !== String(have == null ? '' : have)) return false;
      }
      return true;
    });
    if (!ok) throw problem('verify-failed', 'The restored copy does not match what you reviewed. Move it to the trash in Google Drive and try again.');
  }

  /**
   * The leak check on a masked file as it is now. A column headed "First Name" that holds nothing but
   * this project's labels is what masking makes, so its header alone is not worth a warning.
   */
  async function recheck(core, file, entries) {
    var labels = new Set(entries.map(function (e) { return e.label; }));
    function onlyLabels(w) {
      return w.col >= 0 && file.tabs[w.part].text.slice(1).every(function (row) {
        return !row[w.col] || row[w.col].split(/[\s,]+/).every(function (word) { return !word || labels.has(word); });
      });
    }
    var leak = await core.recheckOutput(file.tabs.map(function (t) {
      return { id: t.id, name: t.name, hidden: t.hidden, kind: 'table', rows: t.text, formats: patternsOf(t), values: t.values };
    }), { entries: entries });
    leak.warnings = leak.warnings.map(function (w) {
      if (!onlyLabels(w)) return w;
      return Object.assign({}, w, { kinds: w.kinds.filter(function (k) { return k.kind !== 'unselected'; }) });
    }).filter(function (w) { return w.kinds.length; });
    return leak;
  }

  /** { code } when the name is one this add-on gives to masked copies, or null. */
  function maskedName(name) {
    var m = /_code-([A-Z0-9]{4})_[0-9A-Za-z]{24}_MASKED$/.exec(String(name));
    return m ? { code: m[1] } : null;
  }

  return {
    blocksOf: blocksOf, readFile: readFile, readOutput: readOutput, trimTab: trimTab, suggestChoices: suggestChoices, buildSource: buildSource, hiddenValues: hiddenValues,
    leftOut: leftOut, fingerprint: fingerprint, changedTabs: changedTabs, changedSince: changedSince, requireUnchanged: requireUnchanged, planMasked: planMasked, planRestored: planRestored,
    writeFile: writeFile, verifyMasked: verifyMasked, verifyRestored: verifyRestored, recheck: recheck, maskedName: maskedName
  };
})();
if (typeof module !== 'undefined') module.exports = PmuSheets;
