// The leak check: blockers and warnings, across every part (tab or document tab) at once.
// The rules and their order come from app.js. Changed for the add-ons: several parts, part names,
// number formats, values hidden behind a number format, and text that is not in a table.

const ROW_HEADER = -1;
const ROW_NAME = -2;     // the tab name itself

Object.assign(WARNING_KIND_TEXT, {
  format: 'Words inside a number format that may be personal information'
});

/**
 * Everything the leak check finds in one piece of text, in order. Every match is judged on its
 * own: a label in the text does not make the rest of it safe.
 * where: { type: column type, isData: false for headers and names, exempt: [[start, end]] }
 * ctx:   { dict, keyIndex, emailDomain, isCsv }
 * Returns [{ cat: 'blocker'|'warning', kind, value, type, start, end }].
 */
function inspectText(text, where, ctx) {
  const out = [];
  const isData = where.isData;
  const exempt = where.exempt || [];
  const labelSpans = [];
  const taken = [];
  function blocker(kind, value, type, s0, s1) { out.push({ cat: 'blocker', kind: kind, value: value, type: type, start: s0, end: s1 }); }
  function warning(kind, s0, s1) { out.push({ cat: 'warning', kind: kind, value: '', type: '', start: s0, end: s1 }); }
  function isTaken(s0, s1) { return overlapsAny(taken, s0, s1) || overlapsAny(labelSpans, s0, s1); }

  // In a .csv, text that starts like a formula could run when the file is opened. Only a warning.
  if (ctx.isCsv && neutralizeFormula(text) !== text) warning('formula', 0, 1);

  findMatches(text, ctx.keyIndex, ctx.dict).forEach(function (m) {
    if (m.kind !== 'value') {
      labelSpans.push([m.start, m.end]);
      return;
    }
    taken.push([m.start, m.end]);
    if (exempt.some(function (sp) { return sp[0] === m.start && sp[1] === m.end; })) return;
    const cls = classifyValueMatch(text, m);
    if (cls.checked || !isData) blocker('original', cls.entry.original, cls.entry.type, m.start, m.end);
    else warning('name-word', m.start, m.end);
  });

  let e;
  LEAK_EMAIL_RE.lastIndex = 0;
  while ((e = LEAK_EMAIL_RE.exec(text)) !== null) {
    const s0 = e.index;
    const s1 = s0 + e[0].length;
    if (overlapsAny(taken, s0, s1)) continue;
    // A label email is not a leak: one with this masking's domain, or one that is a label in the
    // key exactly (a reused key's email labels can have another domain).
    if (overlapsAny(labelSpans, s0, s1) &&
      (isLabelEmail(e[0], ctx.emailDomain) || (ctx.keyIndex && ctx.keyIndex.has(e[0].toLowerCase())))) continue;
    taken.push([s0, s1]);
    blocker('email', e[0], 'email', s0, s1);
  }
  LEAK_SSN_RE.lastIndex = 0;
  while ((e = LEAK_SSN_RE.exec(text)) !== null) {
    const s0 = e.index;
    const s1 = s0 + e[0].length;
    if (isTaken(s0, s1) || !isPossibleSsn(e[1], e[3], e[4])) continue;
    taken.push([s0, s1]);
    blocker('ssn', e[0], 'id', s0, s1);
  }

  // Headers and names get the warnings below whatever their type; masked data columns don't.
  if (isData && where.type !== 'keep' && where.type !== 'free') return out;

  // Each place is reported once, under the first kind that finds it.
  function warnSpan(kind, s0, s1) {
    if (s1 <= s0 || isTaken(s0, s1)) return;
    taken.push([s0, s1]);
    warning(kind, s0, s1);
  }
  LEAK_PHONE_RE.lastIndex = 0;
  while ((e = LEAK_PHONE_RE.exec(text)) !== null) warnSpan('phone', e.index, e.index + e[0].length);
  LEAK_ADDRESS_RE.lastIndex = 0;
  while ((e = LEAK_ADDRESS_RE.exec(text)) !== null) warnSpan('address', e.index, e.index + e[0].length);
  LEAK_DOB_RE.lastIndex = 0;
  while ((e = LEAK_DOB_RE.exec(text)) !== null) warnSpan('birthdate', e.index + e[1].length, e.index + e[1].length + e[2].length);
  LEAK_ID_CUE_RE.lastIndex = 0;
  while ((e = LEAK_ID_CUE_RE.exec(text)) !== null) warnSpan('id-cue', e.index + e[1].length, e.index + e[1].length + e[2].length);
  LEAK_TITLE_RE.lastIndex = 0;
  while ((e = LEAK_TITLE_RE.exec(text)) !== null) {
    const s0 = e.index + e[1].length;
    let s1 = s0 + e[2].length;
    if (isTaken(s0, s1)) continue;
    // Include a second capitalized word when it is not a label or already reported.
    if (e[4]) {
      const t0 = s1 + e[3].length;
      const t1 = t0 + e[4].length;
      if (!isTaken(t0, t1)) s1 = t1;
    }
    warnSpan('title-name', s0, s1);
  }
  // Digit strings of 5 or more characters (not the digits after a decimal point).
  LEAK_DIGITS_RE.lastIndex = 0;
  while ((e = LEAK_DIGITS_RE.exec(text)) !== null) {
    const s0 = e.index;
    const s1 = s0 + e[0].length;
    if (isTaken(s0, s1)) continue;
    if (s0 >= 2 && text.charAt(s0 - 1) === '.' && /[0-9]/.test(text.charAt(s0 - 2))) continue;
    warning('digits', s0, s1);
  }
  // Capitalized words that are common names.
  LEAK_WORD_RE.lastIndex = 0;
  while ((e = LEAK_WORD_RE.exec(text)) !== null) {
    const w = e[0];
    if (w.length < 2 || !isCapitalized(w)) continue;
    const s0 = e.index;
    const s1 = s0 + w.length;
    const key = nameListKey(w);
    if (!NAME_LIST_FIRST.has(key) && !NAME_LIST_LAST.has(key)) continue;
    if (isTaken(s0, s1)) continue;
    if (COMMON_WORD_NAMES.has(key) && atSentenceStart(text, s0)) continue;
    if (MONTH_NAME_WORDS.has(key) && (!isData || looksLikeMonth(text, s0, s1))) continue;
    warning('name-list', s0, s1);
  }
  return out;
}

/**
 * The fixed text inside a number format, such as "Joe" in 0" Joe". Each run of quoted text,
 * escaped characters, currency text and plain punctuation is joined, so a name written one
 * escaped letter at a time is still found. Returns the runs that hold a letter or digit.
 */
function formatLiterals(format) {
  const runs = [];
  let run = '';
  const s = String(format || '');
  function flush() {
    if (/[\p{L}\p{N}]/u.test(run)) runs.push(run.trim());
    run = '';
  }
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (ch === '"') {
      const end = s.indexOf('"', i + 1);
      run += s.slice(i + 1, end === -1 ? s.length : end);
      i = end === -1 ? s.length : end;
    } else if (ch === '\\') {
      run += s.charAt(++i);
    } else if (ch === '_' || ch === '*') {
      i++; // the next character only sets a width or a fill
    } else if (ch === '[') {
      const end = s.indexOf(']', i + 1);
      const inside = s.slice(i + 1, end === -1 ? s.length : end);
      // [$text-409] shows its text; [Red], [h] and [>=100] show nothing fixed.
      if (inside.charAt(0) === '$') run += inside.slice(1).replace(/-[0-9A-Fa-f]*$/, '');
      i = end === -1 ? s.length : end;
    } else if (/[ $\-+/():!^&'~{}<>=,.1-9]/.test(ch)) {
      run += ch;
    } else {
      flush(); // a digit placeholder, a date code, or the start of another section
    }
  }
  flush();
  return runs;
}

/**
 * The leak check over every part.
 * ctx: { parts, dict, keyIndex, exempt: Map('part|row|col' -> spans), emailDomain, isCsv, currentYear,
 *        collect: optional array that gets every finding }
 * part: { id, name, kind, hasHeader, outHeader, outRows, outTypes, outInputCols, droppedAbove, where,
 *         keptCell(r, k) -> { format, value } when the cell keeps its own value and format, else null }
 * Returns { blockers, warnings, blockerCount, warningCount }.
 *   blocker: { id, kind: 'original'|'email'|'ssn'|'format'|'hidden-value', value, type, part, partId, partName,
 *              outCol, col, count, places }   (outCol and col are -1 for a tab name)
 *   warning: { part, partId, partName, outCol, col, kinds: [{ kind, text, count, detail, examples }], headerValues }
 */
async function runLeakCheck(ctx, onProgress) {
  const report = onProgress || function () {};
  const blockerMap = new Map();
  const warnMap = new Map();
  let totalRows = 0;
  let doneRows = 0;
  ctx.parts.forEach(function (p) { totalRows += p.outRows.length; });

  for (let pi = 0; pi < ctx.parts.length; pi++) {
    const part = ctx.parts[pi];
    const width = part.outTypes.length;
    const formatSeen = new Map();
    const colStats = [];
    for (let k = 0; k < width; k++) {
      colStats.push({ nonBlank: 0, whole: 0, lengths: new Map(), unique: new Set(), phone: null, address: null, oldDates: 0, names: 0, parent: null });
    }

    const colOf = function (k) { return k < 0 ? -1 : part.outInputCols[k]; };
    const placeOf = function (r, k, text, start, end) {
      const c = contextOf(text, start, end);
      return { row: r, fileRow: fileRowOf(part, r), where: placeText(part, r, colOf(k)), before: c.before, match: c.match, after: c.after };
    };
    const add = function (f, r, k, text) {
      if (ctx.collect) ctx.collect.push({ cat: f.cat, kind: f.kind, p: pi, r: r, k: k, start: text == null ? -1 : f.start, end: text == null ? -1 : f.end });
      if (f.cat === 'blocker') {
        const id = [f.kind, matchKey(f.value), pi, k].join('\u0000');
        let g = blockerMap.get(id);
        if (!g) {
          g = { id: id, kind: f.kind, value: f.value, type: f.type, part: pi, partId: part.id, partName: part.name, outCol: k, col: colOf(k), count: 0, places: [] };
          blockerMap.set(id, g);
        }
        g.count++;
        if (g.places.length < BLOCKER_EXAMPLES) g.places.push(placeOf(r, k, text, f.start, f.end));
        return;
      }
      const wid = pi + '|' + k;
      let wc = warnMap.get(wid);
      if (!wc) {
        wc = { part: pi, partId: part.id, partName: part.name, outCol: k, col: colOf(k), kinds: new Map(), headerValues: [] };
        warnMap.set(wid, wc);
      }
      let w = wc.kinds.get(f.kind);
      if (!w) {
        w = { kind: f.kind, text: WARNING_KIND_TEXT[f.kind], count: 0, detail: f.detail || '', examples: [] };
        wc.kinds.set(f.kind, w);
      }
      w.count++;
      if (text == null) return;
      if (r < 0 && f.kind !== 'format') {
        headerValuesToMask(f.kind, text, f.start, f.end).forEach(function (v) {
          if (!wc.headerValues.some(function (x) { return x.type === v.type && x.text === v.text; })) wc.headerValues.push(v);
        });
      }
      if (w.examples.length < LEAK_EXAMPLES) w.examples.push(placeOf(r, k, text, f.start, f.end));
    };
    const scan = function (text, r, k) {
      const isData = r >= 0;
      const where = { type: k < 0 ? 'keep' : part.outTypes[k], isData: isData, exempt: isData ? ctx.exempt.get(pi + '|' + r + '|' + k) : null };
      inspectText(text, where, ctx).forEach(function (f) { add(f, r, k, text); });
    };
    // A kept cell also carries its number format and its full value, which its text may not show.
    const scanKept = function (text, r, k) {
      const kept = part.keptCell ? part.keptCell(r, k) : null;
      if (!kept) return;
      if (kept.format) {
        let found = formatSeen.get(kept.format);
        if (!found) {
          found = [];
          formatLiterals(kept.format).forEach(function (run) {
            inspectText(run, { type: 'keep', isData: false }, ctx).forEach(function (f) { found.push({ f: f, run: run }); });
          });
          formatSeen.set(kept.format, found);
        }
        found.forEach(function (x) {
          add({ cat: x.f.cat, kind: 'format', value: x.run, type: x.f.type, start: x.f.start, end: x.f.end }, r, k, x.run);
        });
      }
      if (text.trim() === '' && !isBlank(kept.value)) {
        const hidden = String(kept.value);
        add({ cat: 'blocker', kind: 'hidden-value', value: hidden, type: 'other', start: 0, end: hidden.length }, r, k, hidden);
        return;
      }
      if (typeof kept.value === 'number' && Number.isInteger(kept.value) && ctx.dict) {
        const full = String(kept.value);
        if (full === text.trim()) return;
        const m = findMatches(full, null, ctx.dict)[0];
        if (m && m.start === 0 && m.end === full.length) {
          const entry = classifyValueMatch(full, m).entry;
          add({ cat: 'blocker', kind: 'hidden-value', value: entry.original, type: entry.type, start: 0, end: full.length }, r, k, full);
        }
      }
    };
    const collectColumnStats = function (v, k) {
      if (part.outTypes[k] !== 'keep') return;
      const st = colStats[k];
      const s = String(v).trim();
      st.nonBlank++;
      if (/^[0-9]+$/.test(s)) {
        st.whole++;
        st.lengths.set(s.length, (st.lengths.get(s.length) || 0) + 1);
        st.unique.add(s);
      }
      if (!st.phone && PHONE_RE.test(s)) st.phone = s;
      if (!st.address && ADDRESS_RE.test(s)) st.address = s;
      const y = dateYear(s);
      if (y !== null && y >= ctx.currentYear - 100 && y <= ctx.currentYear - 3) st.oldDates++;
      if (looksLikePersonName(s)) st.names++;
      if (!st.parent && PARENT_WORDS_RE.test(s)) st.parent = s;
    };

    // A neutral name ("Tab 3") is the tool's own, so its number is not compared with short IDs.
    if (!isBlank(part.name) && !part.neutralName) scan(String(part.name), ROW_NAME, -1);
    for (let k = 0; k < width; k++) {
      if (!isBlank(part.outHeader[k])) {
        scan(String(part.outHeader[k]), ROW_HEADER, k);
        scanKept(String(part.outHeader[k]), ROW_HEADER, k);
      }
    }
    const rows = part.outRows.length;
    for (let start = 0; start < rows; start += CHUNK_ROWS) {
      const end = Math.min(rows, start + CHUNK_ROWS);
      for (let r = start; r < end; r++) {
        const row = part.outRows[r];
        for (let k = 0; k < width; k++) {
          const v = row[k];
          if (isBlank(v)) {
            scanKept('', r, k); // a format such as ;;; can hide a value
            continue;
          }
          scan(String(v), r, k);
          scanKept(String(v), r, k);
          collectColumnStats(v, k);
        }
      }
      doneRows += end - start;
      report(doneRows / totalRows);
      await nextTick();
    }

    for (let k = 0; k < width; k++) {
      if (part.outTypes[k] !== 'keep') continue;
      const st = colStats[k];
      if (st.nonBlank >= 3 && st.whole >= Math.max(3, st.nonBlank * 0.8)) {
        let bestLen = 0;
        let bestCount = 0;
        st.lengths.forEach(function (count, len) { if (count > bestCount) { bestCount = count; bestLen = len; } });
        if (bestLen >= ID_LIKE_MIN_DIGITS && bestCount >= st.whole * 0.8 && st.unique.size >= st.whole * 0.9) {
          add({ cat: 'warning', kind: 'id-column' }, ROW_HEADER, k, null);
        }
      }
      const hw = headerWords(part.outHeader[k]);
      const reasons = UNSELECTED_HEADER_HINTS.filter(function (h) { return h[1].test(hw); }).map(function (h) { return h[0]; });
      const why = reasons.length ? ['its header'] : [];
      const contents = [];
      if (st.nonBlank > 0 && st.names >= st.nonBlank * 0.5) contents.push('names');
      if (st.phone) contents.push('phone numbers');
      if (st.nonBlank > 0 && st.oldDates >= st.nonBlank * 0.5) contents.push('birthdates');
      if (st.address) contents.push('addresses');
      if (st.parent) contents.push('parent or guardian information');
      contents.forEach(function (c) { if (reasons.indexOf(c) === -1) reasons.push(c); });
      if (contents.length) why.push('its contents');
      if (reasons.length) {
        const subject = why.join(' and ');
        add({
          cat: 'warning', kind: 'unselected',
          detail: subject.charAt(0).toUpperCase() + subject.slice(1) + (why.length > 1 ? ' look like ' : ' looks like ') + reasons.join(', ') + '.'
        }, ROW_HEADER, k, null);
      }
    }
  }

  const blockers = Array.from(blockerMap.values());
  let blockerCount = 0;
  blockers.forEach(function (g) { blockerCount += g.count; });
  let warningCount = 0;
  const warnings = Array.from(warnMap.values()).sort(function (a, b) { return (a.part - b.part) || (a.outCol - b.outCol); }).map(function (wc) {
    const kinds = Array.from(wc.kinds.values());
    kinds.forEach(function (w) { warningCount += w.count; });
    return Object.assign({}, wc, { kinds: kinds });
  });
  return { blockers: blockers, warnings: warnings, blockerCount: blockerCount, warningCount: warningCount };
}

/** The row number the user sees in the source for output row r (-1 is the header row). */
function fileRowOf(part, r) {
  if (r === ROW_NAME) return 0;
  return part.hasHeader === false ? r + 1 : fileRowNumber(part.droppedAbove || 0, r);
}

/** "B7" in a table, the caller's own description in a document, or "tab name". */
function placeText(part, r, c) {
  if (r === ROW_NAME) return 'tab name';
  if (part.kind === 'text') return (part.where && part.where[r]) || 'Paragraph ' + (r + 1);
  return columnLetter(c) + fileRowOf(part, r);
}
