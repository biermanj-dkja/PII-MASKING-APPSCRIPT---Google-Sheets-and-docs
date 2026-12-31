// Column headers, column type suggestions.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

function countNonEmpty(row) {
  let n = 0;
  for (let i = 0; i < row.length; i++) if (!isBlank(row[i])) n++;
  return n;
}

/** Guesses which row holds the column names (0-based). */
function detectHeaderRow(allRows, onlyRowsThisLong) {
  const limit = Math.min(allRows.length, HEADER_SCAN_ROWS);
  const counts = [];
  let max = 0;
  for (let i = 0; i < limit; i++) {
    const c = countNonEmpty(allRows[i]);
    counts.push(c);
    if (c > max) max = c;
  }
  if (max === 0) return 0;
  const need = Math.max(1, Math.ceil(max * 0.8));
  for (let i = 0; i < limit; i++) {
    if (onlyRowsThisLong ? (allRows[i].length !== onlyRowsThisLong || counts[i] < onlyRowsThisLong * 0.8) : counts[i] < need) continue;
    const cells = allRows[i].filter(function (v) { return !isBlank(v); });
    const textLike = cells.filter(function (v) { return !/^[\s\d.,$%/:+-]+$/.test(v); }).length;
    if (textLike >= cells.length / 2) return i;
  }
  return onlyRowsThisLong ? -1 : 0;
}

function columnDisplayName(headers, c) {
  const h = displayForm(headers[c] || '');
  return h === '' ? '(no header)' : h;
}

/** Suggests a column type from its header text. The user must still confirm. */
function suggestColumnType(header) {
  const h = String(header || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!h) return 'keep';
  if (/\b(school|class|course|district|building|file|project|team|group|program|period|section|room|grade|subject)\b/.test(h) &&
      !/\b(student|first|last|full)\b/.test(h)) {
    return 'keep';
  }
  if (/\be ?mail\b/.test(h)) return 'email';
  if (/\b(comments?|notes?|narratives?|observations?|feedback|remarks?|reflections?|anecdotal|concerns?)\b/.test(h)) return 'free';
  if (/^(first|fname|given|forename)$/.test(h) || /\b(first|given|fore|preferred) ?names?\b/.test(h)) return 'first';
  if (/^(last|lname|surname|family)$/.test(h) || /\b(last|family|sur) ?names?\b/.test(h) || /\bsurname\b/.test(h)) return 'last';
  if (/\bphone\b/.test(h)) return 'keep';
  if (/\b(id|ids|lasid|sasid|ssid|nsid|ssn|oen)\b/.test(h) || /\b(student|staff|employee) ?(number|no|num)\b/.test(h)) return 'id';
  if (/\bnames?\b/.test(h) || /^(student|teacher|staff|employee|parent|guardian)$/.test(h)) return 'full';
  return 'keep';
}

// ---------- Full names ----------

/**
 * Splits a full-name cell into segments: { text, type } where type is
 * 'first', 'last', or null (kept as-is: spaces, punctuation, suffixes).
 * - "Last, First" (a comma with a name after it): words before the comma are last names,
 *   names after it are first names.
 * - "First Last": the first name gets a first-name label; every other word gets a last-name label.
 * - A hyphenated first name ("Mary-Kate") is one first name with one label.
 *   Hyphenated last-name parts ("Smith-Jones") are separate words.
 * - Suffixes Jr., Sr., II, III are kept unchanged.
 */
function splitFullName(value) {
  const words = [];
  NAME_WORD_RE.lastIndex = 0;
  let m;
  while ((m = NAME_WORD_RE.exec(value)) !== null) {
    words.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  if (words.length === 0) return [{ text: value, type: null }];

  // Group words joined by a single hyphen.
  const groups = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const g = groups[groups.length - 1];
    if (g && HYPHEN_ONLY_RE.test(value.slice(g.end, w.start))) {
      g.words.push(w);
      g.end = w.end;
    } else {
      groups.push({ words: [w], start: w.start, end: w.end, type: null, suffix: false });
    }
  }
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    g.suffix = groups.length > 1 && g.words.length === 1 && NAME_SUFFIXES.has(g.words[0].text.toLowerCase());
  }

  const comma = value.indexOf(',');
  const lastFirst = comma !== -1 &&
    groups.some(function (g) { return !g.suffix && g.start < comma; }) &&
    groups.some(function (g) { return !g.suffix && g.start > comma; });

  let firstAssigned = false;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.suffix) continue;
    if (lastFirst) {
      g.type = g.start < comma ? 'last' : 'first';
    } else if (!firstAssigned) {
      g.type = 'first';
      firstAssigned = true;
    } else {
      g.type = 'last';
    }
  }

  const segs = [];
  let pos = 0;
  function push(start, end, type) {
    if (end > start) segs.push({ text: value.slice(start, end), type: type });
  }
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.type === 'first') {
      push(pos, g.start, null);
      push(g.start, g.end, 'first');
      pos = g.end;
    } else if (g.type === 'last') {
      for (let k = 0; k < g.words.length; k++) {
        const w = g.words[k];
        push(pos, w.start, null);
        push(w.start, w.end, 'last');
        pos = w.end;
      }
    }
  }
  push(pos, value.length, null);
  return segs;
}
