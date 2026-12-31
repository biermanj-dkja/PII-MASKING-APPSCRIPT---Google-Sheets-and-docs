// Masking a whole file: many tables and texts, one set of labels.
// Based on maskStructured in app.js. Changed for the add-ons: several parts share one key builder
// and one dictionary, tab names are planned, and a preflight stops the run before anything is masked.
//
// source = { parts: [part] }
//   table: { id, name, hidden, kind: 'table', rows, headerIndex (-1 for no header row), columnTypes,
//            formats, values, writeAsText, problems }
//   text:  { id, name, hidden, kind: 'text', blocks: [{ id, text, where }], problems }
// rows, formats and values are whole-tab grids of the same shape. See INTERFACE.md.

/** The working form of one source part. */
function readPart(p, index) {
  if (!p || (p.kind !== 'table' && p.kind !== 'text')) throw new Error('Internal error: part ' + index + ' has no known kind.');
  if (p.id === undefined || p.id === null) throw new Error('Internal error: part ' + index + ' has no id.');
  if (p.kind === 'text') {
    return {
      id: p.id, name: p.name, hidden: !!p.hidden, kind: 'text', hasHeader: false, headerIndex: -1, droppedAbove: 0,
      headers: [''], width: 1, types: ['free'], rows: p.blocks.map(function (b) { return [b.text == null ? '' : String(b.text)]; }),
      where: p.blocks.map(function (b) { return b.where || ''; }), problems: p.problems || [], blocks: p.blocks
    };
  }
  const h = p.headerIndex;
  if (!Number.isInteger(h) || h < -1 || h >= Math.max(p.rows.length, 1)) throw new Error('Internal error: part ' + index + ' has no confirmed header row.');
  let width = 0;
  for (let r = Math.max(h, 0); r < p.rows.length; r++) if (p.rows[r].length > width) width = p.rows[r].length;
  const headerRow = h >= 0 ? (p.rows[h] || []) : [];
  const headers = [];
  for (let c = 0; c < width; c++) headers.push(headerRow[c] == null ? '' : String(headerRow[c]));
  const asText = new Set(p.writeAsText || []);
  const cellAt = function (grid, r, c) { const row = grid && grid[h + 1 + r]; return row ? row[c] : undefined; };
  return {
    id: p.id, name: p.name, hidden: !!p.hidden, kind: 'table', hasHeader: h >= 0, headerIndex: h, droppedAbove: Math.max(h, 0),
    headers: headers, width: width, types: (p.columnTypes || []).slice(0, Math.max(width, (p.columnTypes || []).length)),
    rows: p.rows.slice(h + 1), problems: p.problems || [], writeAsText: asText,
    formatAt: function (r, c) { return cellAt(p.formats, r, c); },
    valueAt: function (r, c) { return cellAt(p.values, r, c); }
  };
}

/** Finds text that already looks like a label, in every cell that would be in the output. */
function labelLikePlaces(part) {
  const places = [];
  const look = function (v, r, c) {
    if (isBlank(v)) return;
    LABEL_LIKE_RE.lastIndex = 0;
    const text = String(v);
    let m;
    while ((m = LABEL_LIKE_RE.exec(text)) !== null) {
      const x = contextOf(text, m.index, m.index + m[0].length);
      places.push({ row: r, col: c, where: placeText(part, r, c), before: x.before, match: x.match, after: x.after });
    }
  };
  for (let c = 0; c < part.width; c++) {
    if (part.types[c] === 'remove') continue;
    look(part.headers[c], ROW_HEADER, c);
    for (let r = 0; r < part.rows.length; r++) look(part.rows[r][c], r, c);
  }
  return places;
}

const CELL_ERROR_RE = /^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!|SPILL!|CALC!|GETTING_DATA)$/i;
const CELL_LOADING_RE = /^(?:Loading|Calculating)\s*(?:\.\.\.|…)$/i;
const SHORTENED_NUMBER_RE = /^-?\d+(?:[.,]\d+)?E[+-]?\d+$/i;

/**
 * Everything that must stop a run before masking. Returns { stops: [{ kind, partId, partName, message, places }] }.
 * kind: 'part' (the caller could not read something), 'types', 'label-like', 'cell-error', 'cell-loading',
 *       'shortened-number', 'no-known-values', 'nothing-to-mask'
 */
async function preflight(source, options, onProgress) {
  const opts = options || {};
  const stops = [];
  const parts = source.parts.map(readPart);
  const ids = new Set();
  const stop = function (part, kind, message, places) {
    stops.push({ kind: kind, partId: part ? part.id : null, partName: part ? part.name : '', message: message, count: places ? places.length : 0, places: (places || []).slice(0, PLACES_SHOWN) });
  };
  if (!parts.length) stop(null, 'nothing-to-mask', 'There is nothing to mask in this file.');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (ids.has(part.id)) throw new Error('Internal error: two parts have the same id.');
    ids.add(part.id);
    const tab = 'Tab "' + part.name + '"';
    part.problems.forEach(function (x) { stop(part, 'part', tab + ' can\'t be processed safely: ' + x.message, x.where ? [{ where: x.where }] : []); });
    const badTypes = [];
    for (let c = 0; c < Math.max(part.width, part.types.length); c++) if (c >= part.width || !COLUMN_TYPE_SET.has(part.types[c])) badTypes.push({ col: c, where: 'column ' + columnLetter(c) });
    if (badTypes.length) stop(part, 'types', tab + ' needs a confirmed type for every column.', badTypes);
    const errors = [];
    const loading = [];
    const shortened = [];
    if (part.kind === 'table') {
      const check = function (v, r, c) {
        if (isBlank(v)) return;
        const text = String(v).trim();
        const place = { row: r, col: c, where: placeText(part, r, c), match: text };
        if (CELL_ERROR_RE.test(text)) errors.push(place);
        else if (CELL_LOADING_RE.test(text)) loading.push(place);
        else if (r >= 0 && part.types[c] !== 'keep' && SHORTENED_NUMBER_RE.test(text) &&
          (part.valueAt(r, c) === undefined || typeof part.valueAt(r, c) === 'number')) shortened.push(place);
      };
      for (let c = 0; c < part.width; c++) {
        if (part.types[c] === 'remove') continue;
        check(part.headers[c], ROW_HEADER, c);
        for (let r = 0; r < part.rows.length; r++) check(part.rows[r][c], r, c);
      }
    }
    const listed = function (n) { return plural(n, 'cell', 'cells'); };
    if (errors.length) stop(part, 'cell-error', tab + ' has ' + listed(errors.length) + ' showing an error. Fix them in the original, or remove those columns.', errors);
    if (loading.length) stop(part, 'cell-loading', tab + ' has ' + listed(loading.length) + ' still loading. Wait until they finish, then start again.', loading);
    if (shortened.length) {
      stop(part, 'shortened-number', tab + ' has ' + listed(shortened.length) + ' where a long number is shortened (like 1.23E+11), so different values could get the same label. ' +
        'In the original, format those columns as Plain text or as a number with 0 decimal places, or set them to "Keep as-is" or "Remove column entirely".', shortened);
    }
    const labelLike = labelLikePlaces(part);
    if (labelLike.length) {
      stop(part, 'label-like', tab + ' already contains text that looks like a placeholder label (like First-1 or ID-4) in ' + plural(labelLike.length, 'place', 'places') +
        '. Masking it would make restoring unclear. It may already be a masked file.', labelLike);
    }
    if (onProgress) onProgress((i + 1) / parts.length);
    await nextTick();
  }
  // A document has no columns, so the values to look for must come from somewhere else.
  const known = (opts.reuseEntries || []).length + (opts.extraWords || []).length + (opts.knownValues || []).length +
    (opts.rosters || []).length + (opts.everywhere || []).length;
  if (parts.length && parts.every(function (p) { return p.kind === 'text'; }) && !known) {
    stop(null, 'no-known-values', 'Choose the names and IDs to look for first: a project key, a roster, or a typed list.');
  }
  return { stops: stops };
}

/** Collects structured values and full names from tables, and full-name phrases for free text. */
function ValueCollector(builder) {
  this.builder = builder;
  this.phrases = new Map(); // phrase text -> [{ type, value } or null for each word piece]
}

ValueCollector.prototype.addPhrase = function (parts) {
  let text = '';
  const pieces = [];
  for (let i = 0; i < parts.length; i++) {
    const n = atomsOf(parts[i].text).length;
    for (let j = 0; j < n; j++) pieces.push(parts[i].type ? { type: parts[i].type, value: parts[i].text } : null);
    text += parts[i].text;
  }
  const atoms = atomsOf(text);
  if (atoms.length < 2 || atoms.length !== pieces.length) return;
  const trimmed = text.slice(atoms[0].start, atoms[atoms.length - 1].end);
  if (!this.phrases.has(trimmed)) this.phrases.set(trimmed, pieces);
};

ValueCollector.prototype.addFullNamePhrases = function (segs) {
  this.addPhrase(segs);
  // "Smith, Joe" is also written "Joe Smith" in free text.
  const typed = segs.map(function (s, i) { return s.type ? i : -1; }).filter(function (i) { return i >= 0; });
  if (typed.length < 2 || segs[typed[0]].type !== 'last') return;
  const firstIdx = typed.filter(function (i) { return segs[i].type === 'first'; });
  const lastIdx = typed.filter(function (i) { return segs[i].type === 'last'; });
  if (!firstIdx.length || !lastIdx.length) return;
  const firstPart = segs.slice(firstIdx[0], firstIdx[firstIdx.length - 1] + 1);
  const lastPart = segs.slice(lastIdx[0], lastIdx[lastIdx.length - 1] + 1);
  this.addPhrase(firstPart.concat([{ text: ' ', type: null }], lastPart));
};

/** A full name from a cell or a typed list. `how` is 'see' (counts spellings) or 'ensure' (adds only if new). */
ValueCollector.prototype.addFullName = function (value, how) {
  const segs = splitFullName(value);
  for (let s = 0; s < segs.length; s++) if (segs[s].type) this.builder[how](segs[s].type, segs[s].text);
  this.addFullNamePhrases(segs);
};

ValueCollector.prototype.collectTable = async function (part, progress) {
  const firstCols = [];
  const lastCols = [];
  for (let c = 0; c < part.width; c++) {
    if (part.types[c] === 'first') firstCols.push(c);
    else if (part.types[c] === 'last') lastCols.push(c);
  }
  const total = part.rows.length;
  for (let start = 0; start < total; start += CHUNK_ROWS) {
    const end = Math.min(total, start + CHUNK_ROWS);
    for (let r = start; r < end; r++) {
      const row = part.rows[r];
      for (let c = 0; c < part.width; c++) {
        const t = part.types[c];
        const v = row[c];
        if (isBlank(v)) continue;
        if (SINGLE_VALUE_TYPES.has(t)) this.builder.see(t, v);
        else if (t === 'full') this.addFullName(v, 'see');
      }
      for (let i = 0; i < firstCols.length; i++) {
        for (let j = 0; j < lastCols.length; j++) {
          const fv = row[firstCols[i]];
          const lv = row[lastCols[j]];
          if (isBlank(fv) || isBlank(lv)) continue;
          const f = displayForm(fv);
          const l = displayForm(lv);
          this.addPhrase([{ text: f, type: 'first' }, { text: ' ', type: null }, { text: l, type: 'last' }]);
          this.addPhrase([{ text: l, type: 'last' }, { text: ', ', type: null }, { text: f, type: 'first' }]);
        }
      }
    }
    progress(end - start);
    await nextTick();
  }
};

/** The matching context for a list of key entries (used for names, labels, and rechecks). */
function maskContext(entries, emailDomain) {
  const dict = new ValueDictionary();
  entries.forEach(function (e) { dict.addEntry(e); });
  return { dict: dict, keyIndex: buildKeyIndex(entries), emailDomain: emailDomain || DEFAULT_EMAIL_DOMAIN, isCsv: false };
}

/**
 * Masks every part of a source and runs the leak check on the result.
 * options (all optional):
 *   reuseEntries   entries of the project's unlocked key; their labels and originals are kept
 *   extraWords     [{ type, text }] from parseExtraWords
 *   knownValues    [{ type, text }] from parseKnownValues; type may also be 'full'
 *   rosters        table parts whose values are looked for but which are not part of the output
 *   everywhere     [{ type, text }] values the user chose to mask everywhere
 *   splitGroups    Set of merge-group ids the user un-merged
 *   reviewChoices  Map(place id -> checked) for free-text places the user changed
 *   neutralNames   Set of part ids whose tab name the user made neutral
 *   labelMemory    freshLabelMemory(), kept while the same source is open, so labels stay put
 *   emailDomain, isCsv
 * Throws UserError (with .stops) when preflight finds a reason to stop.
 */
async function maskSource(source, options, onProgress) {
  requireSecureRandom();
  const opts = options || {};
  const report = onProgress || function () {};
  const pre = await preflight(source, opts, function (f) { report(f * 0.1); });
  if (pre.stops.length) {
    const err = new UserError(pre.stops.map(function (s) { return s.message; }).join('\n'));
    err.stops = pre.stops;
    throw err;
  }
  return maskChecked(source, opts, report);
}

/** maskSource after preflight. Only maskSource and the tests of the original rules call it. */
async function maskChecked(source, opts, report) {
  const emailDomain = opts.emailDomain || DEFAULT_EMAIL_DOMAIN;
  if (!EMAIL_DOMAIN_RE.test(emailDomain)) throw new UserError('The placeholder email domain isn\'t valid. Use something like masked.example.');
  const reuseEntries = opts.reuseEntries || [];
  const extraWords = opts.extraWords || [];
  const knownValues = opts.knownValues || [];
  const everywhere = opts.everywhere || [];
  const reviewChoices = opts.reviewChoices || new Map();
  const parts = source.parts.map(readPart);
  const rosters = (opts.rosters || []).map(readPart);
  let totalRows = 0;
  parts.concat(rosters).forEach(function (p) { totalRows += p.rows.length; });
  const step = function (from, to) {
    let done = 0;
    return function (n) { done += n; report(from + (to - from) * Math.min(1, totalRows ? done / totalRows : 1)); };
  };

  // Pass 1: values from every tab, before any free text is scanned on any tab.
  const builder = new KeyBuilder(emailDomain, opts.splitGroups, reuseEntries);
  const collector = new ValueCollector(builder);
  const collected = step(0.1, 0.3);
  const tables = parts.concat(rosters).filter(function (p) { return p.kind === 'table'; });
  for (let i = 0; i < tables.length; i++) await collector.collectTable(tables[i], collected);
  extraWords.concat(knownValues, everywhere).forEach(function (x) {
    if (x.type === 'full') collector.addFullName(x.text, 'ensure');
    else builder.ensure(x.type, x.text);
  });
  builder.assignLabels(opts.labelMemory);

  const entries = builder.entries();
  const entryByLabel = new Map();
  entries.forEach(function (e) { entryByLabel.set(e.label, e); });
  const entryFor = function (type, value) { return entryByLabel.get(builder.labelFor(type, value)) || null; };
  // Added in chunks, so a key with many thousands of entries doesn't pause the panel.
  const dict = new ValueDictionary();
  for (let start = 0; start < entries.length; start += CHUNK_ROWS) {
    const end = Math.min(entries.length, start + CHUNK_ROWS);
    for (let i = start; i < end; i++) dict.addEntry(entries[i]);
    await nextTick();
  }
  collector.phrases.forEach(function (pieces, text) {
    dict.add(text, pieces.map(function (p) { return p ? entryFor(p.type, p.value) : null; }));
  });

  // Pass 2: the output. Free-text cells are filled in by applyFreeTextChoices.
  const stats = {
    rowsProcessed: 0, cellsMasked: 0, freeReplaced: 0, freeLeft: 0, everywhereReplaced: 0,
    uniquePerType: builder.usedPerType(), reusedEntries: reuseEntries.length, newEntries: entries.length - reuseEntries.length
  };
  const free = { occ: [], cells: [] };
  const masked = step(0.3, 0.7);
  const outParts = [];
  for (let pi = 0; pi < parts.length; pi++) {
    outParts.push(await maskPart(parts[pi], pi, { builder: builder, dict: dict, reviewChoices: reviewChoices, free: free, stats: stats }, masked));
  }

  if (everywhere.length) {
    const everyDict = new ValueDictionary();
    everywhere.forEach(function (x) {
      const list = x.type === 'full' ? splitFullName(x.text).filter(function (s) { return s.type; }) : [x];
      list.forEach(function (v) { const e = entryFor(v.type, v.text); if (e) everyDict.addEntry(e); });
    });
    outParts.forEach(function (p) { maskEverywhere(p, everyDict, stats); });
  }

  const result = {
    parts: outParts,
    names: [],
    entries: entries,
    mergeGroups: builder.mergeGroups(),
    emailDomain: emailDomain,
    isCsv: !!opts.isCsv,
    dict: dict,
    keyIndex: buildKeyIndex(entries),
    free: free,
    exempt: new Map(),
    leak: null,
    stats: stats
  };
  result.names = planTabNames(parts, result, opts.neutralNames);
  outParts.forEach(function (p, i) {
    p.name = result.names[i].newName;
    p.neutralName = result.names[i].status === 'neutral';
  });
  applyFreeTextChoices(result);
  result.leak = await runLeakCheck(leakContext(result), function (f) { report(0.7 + f * 0.3); });
  return result;
}

/** The output of one part. Free-text matches are added to the shared list. */
async function maskPart(part, pi, shared, progress) {
  const keptCols = [];
  for (let c = 0; c < part.width; c++) if (part.types[c] !== 'remove') keptCols.push(c);
  const outTypes = keptCols.map(function (c) { return part.types[c]; });
  const builder = shared.builder;
  const total = part.rows.length;
  const outRows = new Array(total);
  for (let start = 0; start < total; start += CHUNK_ROWS) {
    const end = Math.min(total, start + CHUNK_ROWS);
    for (let r = start; r < end; r++) {
      const row = part.rows[r];
      const out = new Array(keptCols.length);
      for (let k = 0; k < keptCols.length; k++) {
        const c = keptCols[k];
        const t = outTypes[k];
        const v = row[c] == null ? '' : String(row[c]);
        out[k] = v;
        if (t === 'keep' || isBlank(v)) continue;
        if (t === 'free') {
          findFreeText(v, pi, r, c, k, shared);
          continue;
        }
        shared.stats.cellsMasked++;
        if (t === 'full') {
          out[k] = splitFullName(v).map(function (s) { return s.type ? builder.labelFor(s.type, s.text) : s.text; }).join('');
        } else {
          out[k] = builder.labelFor(t, v);
        }
      }
      outRows[r] = out;
    }
    progress(end - start);
    await nextTick();
  }
  shared.stats.rowsProcessed += total;
  const out = {
    id: part.id,
    sourceName: part.name,
    name: '',
    hidden: part.hidden,
    kind: part.kind,
    hasHeader: part.hasHeader,
    droppedAbove: part.droppedAbove,
    outHeader: keptCols.map(function (c) { return part.headers[c]; }),
    outRows: outRows,
    outTypes: outTypes,
    outInputCols: keptCols,
    where: part.where || null,
    maskedColumns: keptCols.filter(function (c) { return part.types[c] !== 'keep'; }).map(function (c) { return { column: c, type: part.types[c] }; }),
    keptColumns: part.kind === 'table' ? keptCols.filter(function (c) { return part.types[c] === 'keep'; }) : [],
    removedColumns: part.types.map(function (t, c) { return t === 'remove' ? c : -1; }).filter(function (c) { return c >= 0; }),
    /**
     * Where an output cell may copy its value and number format from: { row, col } in the source
     * grid (0-based), or null when it must be written as plain text.
     */
    copyFrom: function (r, k) {
      const c = keptCols[k];
      if (part.kind !== 'table' || (outTypes[k] !== 'keep' && outTypes[k] !== 'free') || part.writeAsText.has(c)) return null;
      const before = r < 0 ? part.headers[c] : part.rows[r][c];
      const after = r < 0 ? out.outHeader[k] : outRows[r][k];
      if (after !== (before == null ? '' : String(before))) return null;
      return { row: part.headerIndex + 1 + r, col: c };
    },
    keptCell: function (r, k) {
      if (!out.copyFrom(r, k)) return null;
      return { format: part.formatAt(r, keptCols[k]), value: part.valueAt(r, keptCols[k]) };
    }
  };
  return out;
}

function findFreeText(text, pi, r, c, k, shared) {
  const free = shared.free;
  const from = free.occ.length;
  findMatches(text, null, shared.dict).forEach(function (m) {
    if (m.kind !== 'value') return;
    const cls = classifyValueMatch(text, m);
    const id = [pi, r, c, m.start, m.end].join('|');
    free.occ.push({
      id: id, part: pi, row: r, col: c, outCol: k, start: m.start, end: m.end, text: m.text,
      replacement: cls.replacement, entry: cls.entry, confidence: cls.confidence, reason: cls.reason,
      defaultChecked: cls.checked, checked: shared.reviewChoices.has(id) ? shared.reviewChoices.get(id) : cls.checked
    });
  });
  if (free.occ.length > from) free.cells.push({ part: pi, row: r, col: c, outCol: k, input: text, from: from, to: free.occ.length });
}

/** "Mask it everywhere": also replaces these values in columns kept as-is and in the header row. */
function maskEverywhere(part, everyDict, stats) {
  const replace = function (v, inHeader) {
    if (isBlank(v)) return v;
    const text = String(v);
    let s = '';
    let pos = 0;
    findMatches(text, null, everyDict).forEach(function (m) {
      if (m.kind !== 'value') return;
      const cls = classifyValueMatch(text, m);
      if (!cls.checked && !inHeader) return; // left for the leak check to report
      s += text.slice(pos, m.start) + cls.replacement;
      pos = m.end;
      stats.everywhereReplaced++;
    });
    return s + text.slice(pos);
  };
  for (let k = 0; k < part.outHeader.length; k++) part.outHeader[k] = replace(part.outHeader[k], true);
  for (let k = 0; k < part.outTypes.length; k++) {
    if (part.outTypes[k] !== 'keep') continue;
    for (let r = 0; r < part.outRows.length; r++) part.outRows[r][k] = replace(part.outRows[r][k], false);
  }
}

/**
 * Writes the free-text cells from the current checkboxes. Checked places get their labels;
 * unchecked places stay and are remembered, so the leak check knows the user reviewed them.
 * Each text block also gets `edits`: what to replace, in positions of the original text.
 */
function applyFreeTextChoices(result) {
  const exempt = new Map();
  result.stats.freeReplaced = 0;
  result.stats.freeLeft = 0;
  result.parts.forEach(function (p) { if (p.kind === 'text') p.edits = p.outRows.map(function () { return []; }); });
  result.free.cells.forEach(function (cell) {
    const part = result.parts[cell.part];
    let s = '';
    let pos = 0;
    const spans = [];
    for (let i = cell.from; i < cell.to; i++) {
      const o = result.free.occ[i];
      s += cell.input.slice(pos, o.start);
      if (o.checked) {
        s += o.replacement;
        result.stats.freeReplaced++;
        if (part.edits) part.edits[cell.row].push({ start: o.start, end: o.end, text: o.replacement });
      } else {
        spans.push([s.length, s.length + o.text.length]);
        s += o.text;
        result.stats.freeLeft++;
      }
      pos = o.end;
    }
    part.outRows[cell.row][cell.outCol] = s + cell.input.slice(pos);
    if (spans.length) exempt.set(cell.part + '|' + cell.row + '|' + cell.outCol, spans);
  });
  result.exempt = exempt;
}

function leakContext(result) {
  return {
    parts: result.parts, dict: result.dict, keyIndex: result.keyIndex, exempt: result.exempt,
    emailDomain: result.emailDomain, isCsv: result.isCsv, currentYear: new Date().getFullYear()
  };
}

/** After "Apply checked": rewrites the free-text cells and runs the leak check again. */
async function reapplyFreeText(result, onProgress) {
  applyFreeTextChoices(result);
  result.leak = await runLeakCheck(leakContext(result), onProgress);
  return result;
}

/**
 * A fingerprint of everything the review was based on. Take it when the source is read for review
 * and again just before writing; if they differ, stop and ask for a fresh review. Keep it in the
 * panel only: it is made from the real content.
 */
async function fingerprintSource(source) {
  return sha256Hex(JSON.stringify(source.parts.map(function (p) {
    return [p.id, p.name, !!p.hidden, p.kind, p.rows || null, p.formats || null, p.values || null,
      (p.blocks || []).map(function (b) { return [b.id, b.text]; }), p.problems || []];
  })));
}

/** The grid one masked tab should hold: the header row (if any), then the data rows. */
function expectedGrid(part) {
  return part.hasHeader ? [part.outHeader].concat(part.outRows) : part.outRows;
}

/**
 * After writing: compares the file read back with what was reviewed, then runs the leak check on
 * what was read. actual: [{ name, hidden, rows }] (or { name, blocks: [{ text }] }), in order.
 * Returns { ok, differences: [text], leak }. A run is complete only when ok is true.
 */
async function verifyOutput(result, actual) {
  const differences = [];
  if (actual.length !== result.parts.length) differences.push('The masked file has ' + plural(actual.length, 'tab', 'tabs') + ' instead of ' + result.parts.length + '.');
  const n = Math.min(actual.length, result.parts.length);
  const readParts = [];
  for (let i = 0; i < n; i++) {
    const want = result.parts[i];
    const got = actual[i];
    if (got.name !== want.name) differences.push('Tab ' + (i + 1) + ' has a different name.');
    if (got.hidden !== undefined && !!got.hidden !== want.hidden) differences.push('Tab ' + (i + 1) + ' is ' + (got.hidden ? 'hidden' : 'not hidden') + ', unlike the original.');
    const rows = got.rows || got.blocks.map(function (b) { return [b.text]; });
    const grid = expectedGrid(want);
    let count = 0;
    let first = '';
    for (let r = 0; r < Math.max(rows.length, grid.length); r++) {
      const a = rows[r] || [];
      const b = grid[r] || [];
      for (let c = 0; c < Math.max(a.length, b.length); c++) {
        if (String(a[c] == null ? '' : a[c]) === String(b[c] == null ? '' : b[c])) continue;
        count++;
        if (!first) first = want.kind === 'text' ? 'paragraph ' + (r + 1) : columnLetter(c) + (r + 1);
      }
    }
    if (count) differences.push('Tab ' + (i + 1) + ' has ' + plural(count, 'cell', 'cells') + ' that differ from what was reviewed (first: ' + first + ').');
    const width = want.outTypes.length;
    const full = rows.map(function (row) { const x = row.slice(); while (x.length < width) x.push(''); return x; });
    readParts.push(Object.assign({}, want, {
      name: got.name,
      neutralName: want.neutralName && got.name === want.name,
      outHeader: want.hasHeader ? (full[0] || want.outHeader.map(function () { return ''; })) : want.outHeader,
      outRows: want.hasHeader ? full.slice(1) : full,
      keptCell: null
    }));
  }
  const leak = await runLeakCheck(Object.assign(leakContext(result), { parts: readParts }));
  return { ok: differences.length === 0 && leak.blockers.length === 0, differences: differences, leak: leak };
}

/**
 * The leak check on a masked file as it is now, before a download or after editing.
 * parts: [{ id, name, hidden, kind, rows or blocks }]; the first row of a table counts as its header
 * unless hasHeader is false. options: { entries (from the unlocked key; without them only general
 * patterns can be checked), emailDomain }.
 */
async function recheckOutput(parts, options) {
  const opts = options || {};
  const ctx = maskContext(opts.entries || [], opts.emailDomain);
  const checked = parts.map(function (p) {
    const isText = p.kind === 'text';
    const rows = isText ? p.blocks.map(function (b) { return [b.text]; }) : p.rows;
    const hasHeader = !isText && p.hasHeader !== false && rows.length > 0;
    let width = 0;
    rows.forEach(function (r) { if (r.length > width) width = r.length; });
    const cols = Array.from({ length: width }, function (_, c) { return c; });
    return {
      id: p.id, name: p.name, kind: isText ? 'text' : 'table', hasHeader: hasHeader, droppedAbove: 0,
      outHeader: cols.map(function (c) { return hasHeader && rows[0][c] != null ? rows[0][c] : ''; }),
      outRows: hasHeader ? rows.slice(1) : rows,
      outTypes: cols.map(function () { return isText ? 'free' : 'keep'; }),
      outInputCols: cols,
      where: isText ? p.blocks.map(function (b) { return b.where || ''; }) : null,
      keptCell: p.formats || p.values ? function (r, k) {
        const at = function (grid) { const row = grid && grid[hasHeader ? r + 1 : r]; return row ? row[k] : undefined; };
        return { format: at(p.formats), value: at(p.values) };
      } : null
    };
  });
  return runLeakCheck(Object.assign(ctx, { parts: checked, exempt: new Map(), currentYear: new Date().getFullYear() }));
}

/** The leak check on loose text: a document title, link addresses, people chips, image descriptions. */
function checkStrings(items, ctx) {
  const c = ctx || maskContext([]);
  const out = [];
  items.forEach(function (x) {
    if (isBlank(x.text)) return;
    const text = String(x.text);
    inspectText(text, { type: 'keep', isData: false }, c).forEach(function (f) {
      const at = contextOf(text, f.start, f.end);
      out.push({ cat: f.cat, kind: f.kind, value: f.value, type: f.type, where: x.where || '', before: at.before, match: at.match, after: at.after });
    });
  });
  return out;
}

/**
 * Whether the user may go on.
 * stage 'create': no blocker may remain on any tab, whatever the user ticks.
 * stage 'recheck': a file edited after masking is not locked, but every blocker must be reviewed
 *   one by one (state.reviewed holds their ids).
 * state: { warningsReviewed, unappliedChanges, reviewed: Set }. Returns { allowed, reasons }.
 */
function downloadGate(leak, stage, state) {
  const s = state || {};
  const reasons = [];
  if (stage !== 'create' && stage !== 'recheck') throw new Error('Internal error: unknown stage.');
  if (!leak) return { allowed: false, reasons: ['Mask the file first.'] };
  if (s.unappliedChanges) reasons.push('Press "Apply checked" so the masked file matches what you chose.');
  if (stage === 'create' && leak.blockers.length) {
    reasons.push('Fix every possible leak listed as a blocker first. ' + plural(leak.blockers.length, 'blocker is', 'blockers are') + ' left.');
  }
  if (stage === 'recheck') {
    const left = leak.blockers.filter(function (b) { return !(s.reviewed && s.reviewed.has(b.id)); }).length;
    if (left) reasons.push('Review each possible leak first. ' + plural(left, 'is', 'are') + ' left.');
  }
  if (!s.warningsReviewed) reasons.push('Tick "I have reviewed the warnings above" first.');
  return { allowed: reasons.length === 0, reasons: reasons };
}

/**
 * Reads a typed list of people and IDs for a document. Like the "Extra words" box, with three more
 * tags: Name: (a full name), ID:, and Email:. Returns [{ type, text }].
 */
function parseKnownValues(text) {
  const out = [];
  String(text || '').split(/\r\n|\r|\n/).forEach(function (line, i) {
    const m = /^\s*(name|full name|id|email)\s*:(.*)$/i.exec(line);
    if (!m) {
      try {
        out.push.apply(out, parseExtraWords(line));
      } catch (e) {
        throw e instanceof UserError ? new UserError(e.message.replace('Line 1 of "Extra words to mask"', 'Line ' + (i + 1) + ' of the list')
          .replace('First:, Last:, or Other:', 'Name:, First:, Last:, ID:, Email:, or Other:')) : e;
      }
      return;
    }
    const value = displayForm(m[2]);
    const where = 'Line ' + (i + 1) + ' of the list';
    if (!/[\p{L}\p{N}]/u.test(value)) throw new UserError(where + ' has a tag but no word after it.');
    if (value.length > EXTRA_WORD_MAX_LENGTH) throw new UserError(where + ' is longer than ' + EXTRA_WORD_MAX_LENGTH + ' characters. Put one name or ID on each line.');
    if (findLabelMatches(value, null).length) throw new UserError(where + ' looks like a placeholder label (like First-1). Placeholder labels can\'t be masked again.');
    const tag = m[1].toLowerCase();
    out.push({ type: /name/.test(tag) ? 'full' : tag, text: value });
  });
  const seen = new Set();
  return out.filter(function (x) {
    const k = x.type + '\u0000' + matchKey(x.text);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
