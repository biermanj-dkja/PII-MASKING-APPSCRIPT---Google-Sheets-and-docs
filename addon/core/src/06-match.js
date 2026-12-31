// The one shared matching function.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

// ---------- The shared matching function ----------

const PREFIX_TO_TYPE = { first: 'first', last: 'last', id: 'id', email: 'email', other: 'other' };

// The part after @ in an email label (like "masked.example"). It never ends with a dot,
// so a period at the end of a sentence is not swallowed.
const LABEL_DOMAIN_PATTERN = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+';

// Anything shaped like a label: the exact form (First-1) or a near-variant (First 1, First_1,
// First1), in any capitalization, not followed by another digit. This is the tool's own fixed
// pattern; text from files or from the key is never turned into a pattern.
const LABEL_SCAN_RE = new RegExp(
  '(?:(email)([-_ ]?)([0-9]+)@(' + LABEL_DOMAIN_PATTERN + ')|(first|last|id|other)([-_ ]?)([0-9]+))(?!\\p{N})',
  'giu'
);
// For the "not preceded by a letter or digit" rule.
const ENDS_WITH_LETTER_OR_DIGIT_RE = /[\p{L}\p{M}\p{N}]$/u;

function isTitleOrAllCaps(word) {
  const upper = word.toUpperCase();
  if (word === upper) return true;
  return word.charAt(0) === upper.charAt(0) && word.slice(1) === word.slice(1).toLowerCase();
}

// ---------- Values to find: names, IDs, emails, and extra words from the key ----------

// A "word piece" for value matching: letters (with accents) and digits. Apostrophes,
// hyphens, dots, @ and spaces separate pieces, so "O'Brien" is two pieces, "Joe's" starts
// with the piece "Joe", and an email is several pieces.
const ATOM_RE = /[\p{L}\p{M}\p{N}]+/gu;

/** Comparison form: NFC, lowercase, runs of spaces as one space, curly apostrophes and dash look-alikes made plain. */
function matchKey(s) {
  return String(s).normalize('NFC').toLowerCase()
    .replace(/[’‘ʼ`]/g, '\'')
    .replace(/[‐‑‒–]/g, '-')
    .replace(/\s+/g, ' ');
}

/** The comparison form with accents removed ("josé" -> "jose"). */
function foldKey(key) {
  return key.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
}

function atomsOf(s) {
  const out = [];
  ATOM_RE.lastIndex = 0;
  let m;
  while ((m = ATOM_RE.exec(s)) !== null) out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
}

/**
 * The set of values the shared matching function looks for. Each item is one spelling:
 * { text, atomEntries: [key entry (or null) for each word piece], entries: [distinct entries] }.
 * A single value (like "Joe" or "a.lee@school.example.edu") has the same entry for every piece.
 * A full name ("Joe Smith") has a first-name entry and a last-name entry, so it is found as one
 * match before its single words (longest match first). Values are only ever compared as text:
 * nothing from a file or from the key is turned into a pattern.
 */
function ValueDictionary() {
  this.exact = new Map();       // comparison form -> [item]
  this.folded = new Map();      // comparison form without accents -> [item]
  this.firstAtoms = new Map();  // comparison form of the first piece (with and without accents) -> most pieces
  this.size = 0;
}

ValueDictionary.prototype.add = function (text, atomEntries) {
  const atoms = atomsOf(text);
  if (atoms.length === 0 || atoms.length !== atomEntries.length) return;
  const key = matchKey(text);
  const fold = foldKey(key);
  const list = this.exact.get(key) || [];
  const entries = [];
  atomEntries.forEach(function (e) { if (e && entries.indexOf(e) === -1) entries.push(e); });
  if (entries.length === 0) return;
  // The same spelling with the same pieces is stored once.
  for (let i = 0; i < list.length; i++) {
    if (list[i].text === text && list[i].atomEntries.map(labelOf).join('\u0000') === atomEntries.map(labelOf).join('\u0000')) return;
  }
  const item = { text: text, key: key, atomEntries: atomEntries, entries: entries };
  list.push(item);
  this.exact.set(key, list);
  const flist = this.folded.get(fold) || [];
  flist.push(item);
  this.folded.set(fold, flist);
  const first = matchKey(atoms[0].text);
  const n = atoms.length;
  [first, foldKey(first)].forEach(function (k) {
    if ((this.firstAtoms.get(k) || 0) < n) this.firstAtoms.set(k, n);
  }, this);
  this.size++;
};

/** Adds every spelling of a key entry (its original and each variant). */
ValueDictionary.prototype.addEntry = function (entry) {
  const spellings = [entry.original].concat(entry.variants || []);
  const seen = new Set();
  spellings.forEach(function (sp) {
    const t = displayForm(sp);
    if (t === '' || seen.has(t)) return;
    seen.add(t);
    const n = atomsOf(t).length;
    const atomEntries = [];
    for (let i = 0; i < n; i++) atomEntries.push(entry);
    this.add(t, atomEntries);
  }, this);
};

function labelOf(e) {
  return e ? e.label : '';
}

/** Spans of text shaped like an email address (LEAK_EMAIL_RE, the pattern from Redactor). */
function emailSpans(s) {
  const out = [];
  if (s.indexOf('@') === -1) return out;
  LEAK_EMAIL_RE.lastIndex = 0;
  let m;
  while ((m = LEAK_EMAIL_RE.exec(s)) !== null) out.push([m.index, m.index + m[0].length]);
  return out;
}

/**
 * Finds the values of a dictionary in a text, never inside or across a label. Inside an
 * email address only the whole address can match, so a name is never masked inside an
 * address that is not in the key (that would leave an address no one could fix).
 */
function findValueMatches(s, labels, dict) {
  const out = [];
  const atoms = atomsOf(s);
  const emails = emailSpans(s);
  let li = 0;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    while (li < labels.length && labels[li].end <= a.start) li++;
    if (li < labels.length && labels[li].start < a.end) continue; // inside a label
    const inEmail = emails.filter(function (sp) { return sp[0] <= a.start && a.start < sp[1]; })[0];
    if (inEmail && inEmail[0] !== a.start) continue; // only a whole address can match here
    const k1 = matchKey(a.text);
    const most = Math.max(dict.firstAtoms.get(k1) || 0, dict.firstAtoms.get(foldKey(k1)) || 0);
    if (!most) continue;
    const limit = Math.min(most, atoms.length - i);
    let chosen = null;
    for (let n = limit; n >= 1 && !chosen; n--) {
      const last = atoms[i + n - 1];
      if (li < labels.length && labels[li].start < last.end) continue; // would run into a label
      const span = s.slice(a.start, last.end);
      const key = matchKey(span);
      let items = dict.exact.get(key);
      let folded = false;
      if (!items) {
        items = dict.folded.get(foldKey(key));
        folded = !!items;
      }
      if (items && inEmail && last.end !== inEmail[1]) items = null; // part of an address
      if (items) chosen = { start: a.start, end: last.end, text: span, kind: 'value', items: items, folded: folded, pieces: n };
    }
    if (chosen) {
      out.push(chosen);
      i += chosen.pieces - 1;
    }
  }
  return out;
}

/**
 * THE shared matching function (spec "Matching rules"), used by unmasking, free-text
 * masking, and the leak check.
 * - Scans the text once, left to right. Matches never overlap, and replaced text is never
 *   re-scanned (replacing happens later, from these positions).
 * - Literal matching only: values are compared as text, never turned into patterns.
 * - Longest match first: a whole email label is one match, never part of it; a full name
 *   ("Joe Smith") is one match before its single words.
 * - Label boundaries: not preceded by a letter or digit, not followed by a digit
 *   (so First-1 never matches inside First-12 or MyFirst-1; "First-1's" does match).
 * - Value boundaries are Unicode-aware: accented letters are letters, so "José" is never
 *   found inside "Josée"; apostrophes and hyphens separate pieces, so "Joe's" and
 *   "Smith-Jones" are found.
 *
 * keyIndex (lowercase label -> entry) says which labels are in the key; dict (optional) is the
 * ValueDictionary of values to find. Labels are found first, and a value is never matched
 * inside a label.
 * Returns [{ start, end, text, kind, ... }] sorted by position. kind is:
 *   'exact'   - written as a label (any capitalization) and the label is in the key
 *   'variant' - "First 1", "First_1" or "First1" style, and First-1 is in the key
 *   'unknown' - written as a label but not in the key (left unchanged)
 *   'value'   - a value from dict; `items` are the dictionary spellings it matched, and
 *               `folded` is true when it matched only after removing accents
 * A near-variant whose label is not in the key is ordinary text and is not returned.
 */
function findMatches(text, keyIndex, dict) {
  const found = findLabelMatches(text, keyIndex);
  if (!dict || dict.size === 0) return found;
  const s = text == null ? '' : String(text);
  // Near-variants ("First 1") are only labels when they are in the key; any label-shaped
  // text blocks value matching inside it.
  const values = findValueMatches(s, found, dict);
  if (values.length === 0) return found;
  return found.concat(values).sort(function (a, b) { return a.start - b.start; });
}

function findLabelMatches(text, keyIndex) {
  const found = [];
  const s = text == null ? '' : String(text);
  if (s === '') return found;
  const re = LABEL_SCAN_RE;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    const start = m.index;
    if (start > 0 && ENDS_WITH_LETTER_OR_DIGIT_RE.test(s.slice(Math.max(0, start - 2), start))) {
      re.lastIndex = start + 1;
      continue;
    }
    const isEmail = m[1] !== undefined;
    const prefix = isEmail ? m[1] : m[5];
    const sep = isEmail ? m[2] : m[6];
    const digits = isEmail ? m[3] : m[7];
    const type = PREFIX_TO_TYPE[prefix.toLowerCase()];
    if (!type) continue; // unusual Unicode look-alike letters; not a label
    const exactForm = (LABEL_PREFIX[type] + '-' + digits + (isEmail ? '@' + m[4] : '')).toLowerCase();
    const entry = keyIndex ? keyIndex.get(exactForm) : undefined;
    const match = { start: start, end: start + m[0].length, text: m[0], kind: '', entry: entry || null, precheck: false };
    if (sep === '-') {
      match.kind = entry ? 'exact' : 'unknown';
      match.precheck = !!entry;
    } else if (entry) {
      match.kind = 'variant';
      match.precheck = isTitleOrAllCaps(prefix);
    } else {
      continue;
    }
    found.push(match);
  }
  return found;
}
