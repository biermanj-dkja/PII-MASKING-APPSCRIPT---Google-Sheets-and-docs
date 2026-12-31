// Restoring labels across every part. Based on scanForUnmask and applyUnmask in app.js.
// Changed for the add-ons: several parts, tab names, and exact edits for documents.

function unmaskRows(part) {
  return part.rows || part.blocks.map(function (b) { return [b.text == null ? '' : b.text]; });
}

/**
 * Finds every label in every part, including the tab names (row -2, column -1).
 * parts: [{ id, name, rows }] or [{ id, name, blocks: [{ text, where }] }].
 * Each item has part, row, col, start, end, text, kind ('exact', 'variant', 'unknown'), entry, checked.
 */
async function scanForUnmask(parts, keyIndex, onProgress) {
  const report = onProgress || function () {};
  const scan = { parts: parts, keySize: keyIndex.size, occ: [], cells: [], entriesFound: new Set(), counts: { exact: 0, variant: 0, unknown: 0 } };
  let total = 0;
  let done = 0;
  parts.forEach(function (p) { total += unmaskRows(p).length; });
  const look = function (pi, r, c, value) {
    const found = findMatches(value, keyIndex);
    if (!found.length) return;
    const from = scan.occ.length;
    found.forEach(function (f) {
      f.part = pi;
      f.row = r;
      f.col = c;
      f.checked = f.precheck;
      scan.counts[f.kind]++;
      if (f.entry) scan.entriesFound.add(f.entry);
      scan.occ.push(f);
    });
    scan.cells.push({ part: pi, row: r, col: c, from: from, to: scan.occ.length });
  };
  for (let pi = 0; pi < parts.length; pi++) {
    if (parts[pi].name) look(pi, ROW_NAME, -1, parts[pi].name);
    const rows = unmaskRows(parts[pi]);
    for (let start = 0; start < rows.length; start += CHUNK_ROWS) {
      const end = Math.min(rows.length, start + CHUNK_ROWS);
      for (let r = start; r < end; r++) for (let c = 0; c < rows[r].length; c++) look(pi, r, c, rows[r][c]);
      done += end - start;
      report(done / total);
      await nextTick();
    }
  }
  return scan;
}

/** True when none of the key's labels were found (it may be the wrong project). */
function keyMayNotMatch(scan) {
  return scan.entriesFound.size === 0;
}

/** Groups for the review: { look, confident, notInKey }, each [{ heading, entry, items }]. */
function buildUnmaskGroups(scan) {
  const maps = { look: new Map(), confident: new Map(), notInKey: new Map() };
  scan.occ.forEach(function (o) {
    const where = o.kind === 'exact' ? 'confident' : (o.kind === 'variant' ? 'look' : 'notInKey');
    const id = o.kind === 'exact' ? o.entry.label : (o.kind === 'variant' ? o.text : o.text.toLowerCase());
    let g = maps[where].get(id);
    if (!g) {
      const to = o.entry ? ' → ' + o.entry.original : '';
      g = {
        heading: o.kind === 'variant' ? '"' + o.text + '" (' + o.entry.label + ')' + to : (o.entry ? o.entry.label : o.text) + to,
        entry: o.entry, sortText: id, items: [],
        sortValue: o.entry ? LABEL_TYPES.indexOf(o.entry.type) * 1e9 + labelNumber(o.entry.type, o.entry.label) : 0
      };
      maps[where].set(id, g);
    }
    g.items.push(o);
  });
  const sorted = function (map) {
    return Array.from(map.values()).sort(function (a, b) {
      return (a.sortValue - b.sortValue) || (a.sortText < b.sortText ? -1 : (a.sortText > b.sortText ? 1 : 0));
    });
  };
  return { look: sorted(maps.look), confident: sorted(maps.confident), notInKey: sorted(maps.notInKey) };
}

/** Where an item is, with about 40 characters of context: { partName, where, before, match, after }. */
function describeUnmaskItem(scan, o) {
  const part = scan.parts[o.part];
  const text = o.row === ROW_NAME ? part.name : String(unmaskRows(part)[o.row][o.col]);
  const c = contextOf(text, o.start, o.end);
  const where = o.row === ROW_NAME ? 'tab name'
    : (part.blocks ? part.blocks[o.row].where || 'Paragraph ' + (o.row + 1) : columnLetter(o.col) + (o.row + 1));
  return { partName: part.name, where: where, before: c.before, match: c.match, after: c.after };
}

/** In a .csv, text that would run as a formula gets a leading apostrophe. */
function neutralizeFormula(v) {
  if (typeof v !== 'string' || v === '') return v;
  const c = v.charAt(0);
  if (c === '=' || c === '+' || c === '@' || c === '\t' || c === '\r' || (c === '-' && !PLAIN_NUMBER_RE.test(v))) {
    return '\'' + v;
  }
  return v;
}

/**
 * Restores every checked item that is in the key. Everything else stays as it is.
 * options.neutralize adds the .csv formula protection.
 * Returns { parts: [{ id, name, rows, restored: [[row, col]], edits }], stats }.
 *   restored lists the changed cells; write those as plain text. edits (documents only) lists,
 *   for each block, what to replace in positions of the masked text.
 */
async function applyUnmask(scan, options, onProgress) {
  const neutralize = !!(options && options.neutralize);
  const report = onProgress || function () {};
  const stats = {
    replaced: 0, replacedPerType: {}, variantsFound: scan.counts.variant, variantsApplied: 0, notInKey: scan.counts.unknown,
    notInKeyLabels: new Set(scan.occ.filter(function (o) { return o.kind === 'unknown'; }).map(function (o) { return o.text.toLowerCase(); })).size,
    neutralized: 0, keySize: scan.keySize, keyLabelsFound: scan.entriesFound.size, keyLabelsNotFound: scan.keySize - scan.entriesFound.size
  };
  LABEL_TYPES.forEach(function (t) { stats.replacedPerType[t] = 0; });
  const names = scan.parts.map(function (p) { return p.name || ''; });
  const out = scan.parts.map(function (p) {
    return { id: p.id, name: '', rows: unmaskRows(p).map(function (r) { return r.slice(); }), restored: [], edits: p.blocks ? p.blocks.map(function () { return []; }) : null };
  });
  for (let ci = 0; ci < scan.cells.length; ci++) {
    const cell = scan.cells[ci];
    const part = out[cell.part];
    const isName = cell.row === ROW_NAME;
    const text = String(isName ? names[cell.part] : part.rows[cell.row][cell.col]);
    let s = '';
    let pos = 0;
    for (let i = cell.from; i < cell.to; i++) {
      const o = scan.occ[i];
      if (!o.checked || !o.entry) continue;
      s += text.slice(pos, o.start) + o.entry.original;
      pos = o.end;
      stats.replaced++;
      stats.replacedPerType[o.entry.type]++;
      if (o.kind === 'variant') stats.variantsApplied++;
      if (part.edits && !isName) part.edits[cell.row].push({ start: o.start, end: o.end, text: o.entry.original });
    }
    if (pos === 0) continue;
    if (isName) names[cell.part] = s + text.slice(pos);
    else {
      part.rows[cell.row][cell.col] = s + text.slice(pos);
      part.restored.push([cell.row, cell.col]);
    }
    if (ci % CHUNK_ROWS === CHUNK_ROWS - 1) {
      report(ci / scan.cells.length);
      await nextTick();
    }
  }
  if (neutralize) {
    out.forEach(function (p) {
      p.rows.forEach(function (row) {
        for (let c = 0; c < row.length; c++) {
          const n = neutralizeFormula(row[c]);
          if (n !== row[c]) { row[c] = n; stats.neutralized++; }
        }
      });
    });
  }
  planRestoredNames(names).forEach(function (n, i) { out[i].name = n; });
  report(1);
  return { parts: out, stats: stats };
}
