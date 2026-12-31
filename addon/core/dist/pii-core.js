/* PiiCore: shared masking and key logic. Built by addon/core/build.js from addon/core/src; do not edit.
 * MIT License. Adapted parts: see THIRD-PARTY-NOTICES.md (Redactor and Shush, both MIT). */
(function (root) {
'use strict';

// ===== 01-constants.js =====
// Constants. Values and patterns come from the browser app (app.js).

const KEY_FORMAT_NAME = 'pii-mask-unmask-key';
const PROTECTION_NONE = 'none';
const PROTECTION_PASSPHRASE = 'passphrase';

const KDF_ITERATIONS = 600000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MIN_PASSPHRASE_CODE_POINTS = 12;

// UTC date-time exactly as Date.prototype.toISOString writes it.
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
// Standard base64 with correct "=" padding and nothing else (no spaces, no line breaks).
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const MSG_RANDOM_UNAVAILABLE = 'This browser can\'t generate the secure random numbers this tool needs, so masking is turned off. Try an up-to-date version of Chrome or Edge.';
// Changed for the add-ons: every key is protected, so there is no way to mask without encryption.
const MSG_ENCRYPTION_UNAVAILABLE = 'Passphrase protection is unavailable in this browser, so project keys can\'t be made or opened. Try an up-to-date version of Chrome or Edge.';
const MSG_UNLOCK_FAILED = 'This key couldn\'t be unlocked. Either the passphrase is wrong, or the key file has been changed or damaged.';
const MSG_PROTOTYPE_KEY = 'This key came from an early test version of this tool, which used a format that is no longer supported. It can\'t be used. Mask the original file again to make a new key.';
const MSG_PASSPHRASE_SPACE_HINT = 'Your passphrase starts or ends with a space. Spaces count, so you\'ll need to type it exactly the same way every time.';
const MSG_PASSPHRASE_TOO_SHORT = 'The passphrase must be at least 12 characters long.';
const MSG_PASSPHRASE_MISMATCH = 'The two passphrases don\'t match. Type the same passphrase in both boxes, exactly the same way.';
const MSG_REVIEW_REMINDER = 'Small groups, unique traits, and school names can still help identify someone. The leak check finds likely PII but cannot guarantee none remains.';
const AI_INSTRUCTIONS = 'This file uses placeholder labels instead of real names and IDs (for example First-1, Last-1, ID-1, Email-1@masked.example). Keep every placeholder exactly as written, including the hyphen and number. Keep the ID column in any table you return. Do not invent new placeholders or change their numbers.';

// Text in the source that already looks like a label.
const LABEL_LIKE_RE = /(?<![\p{L}\p{M}\p{N}])(?:first|last|id|email|other)-[0-9]+/giu;
const PLACES_SHOWN = 10;           // places listed by name when something stops a run

const LABEL_TYPES = ['first', 'last', 'id', 'email', 'other'];
const LABEL_PREFIX = { first: 'First', last: 'Last', id: 'ID', email: 'Email', other: 'Other' };

const COLUMN_TYPES = [
  { value: 'keep', text: 'Keep as-is' },
  { value: 'first', text: 'First name' },
  { value: 'last', text: 'Last name' },
  { value: 'full', text: 'Full name' },
  { value: 'id', text: 'ID number (any kind)' },
  { value: 'email', text: 'Email' },
  { value: 'free', text: 'Free text (scan for PII)' },
  { value: 'remove', text: 'Remove column entirely' }
];
const COLUMN_TYPE_SET = new Set(COLUMN_TYPES.map(function (t) { return t.value; }));

// Column types whose whole cell is one value in the key.
const SINGLE_VALUE_TYPES = new Set(['first', 'last', 'id', 'email']);

const DEFAULT_EMAIL_DOMAIN = 'masked.example';
const CHUNK_ROWS = 2000;          // rows processed before letting the panel breathe
const HEADER_SCAN_ROWS = 20;      // header auto-detect looks at this many rows

// Name suffixes kept unchanged inside full names (compared without the period, any case).
const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii']);
// A "word" in a name: letters/marks/digits, with apostrophes allowed inside (O'Brien).
const NAME_WORD_RE = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
// Two words joined by exactly one hyphen form a hyphenated name.
const HYPHEN_ONLY_RE = /^[-‐]$/;

const EMAIL_DOMAIN_RE = /^(?=.{3,100}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const EXTRA_WORD_MAX_LENGTH = 100;
const LEAK_EXAMPLES = 3;            // examples shown per warning
const BLOCKER_EXAMPLES = 3;         // places shown per blocker group
const ID_LIKE_MIN_DIGITS = 5;

// A restored cell starting with "-" is left alone only when it is a plain number like -5 or -3.2.
const PLAIN_NUMBER_RE = /^-?(?:\d+\.?\d*|\.\d+)$/;
const CONTEXT_CHARS = 20;         // characters shown on each side of a match in the review

// ===== 02-util.js =====
// Small helpers, browser abilities, and secure randomness.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

/** An error whose message is written for the user, in plain language. */
function UserError(message) {
  this.name = 'UserError';
  this.message = message;
}
UserError.prototype = Object.create(Error.prototype);
UserError.prototype.constructor = UserError;

function nextTick() {
  return new Promise(function (resolve) { setTimeout(resolve, 0); });
}

function isBlank(v) {
  return v == null || String(v).trim() === '';
}

/** The spelling we store: Unicode-normalized, trimmed, inner spaces collapsed. */
function displayForm(v) {
  return String(v).normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** The comparison form: same as displayForm but ignoring capitalization. */
function normalizeValue(v) {
  return displayForm(v).toLowerCase();
}

function todayISO() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + mm + '-' + dd;
}

function defaultProjectLabel() {
  return 'masked-' + todayISO();
}

/** Turns a project label into a safe file name part. Returns '' if nothing usable is left. */
function sanitizeForFilename(label) {
  // The matching code is never cut off, however long the label is.
  const code = fileCodeOf(label);
  if (code) return sanitizeForFilename(withoutFileCode(label)) + '_code-' + code;
  return String(label)
    .normalize('NFC')
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 60);
}

// ---------- Matching code ----------
// Four random characters shown in file names so a person can see which files belong together.
// Letters and digits that look alike are left out, and so are vowels, so a code never spells a
// word. The code is only a visual cue; it is not a unique ID.
const FILE_CODE_CHARS = '34679CDFGHJKMNPQRTVWXY';
const FILE_CODE_RE = /_code-([A-Z0-9]{4})$/;

function makeFileCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += FILE_CODE_CHARS.charAt(randomInt(FILE_CODE_CHARS.length));
  return s;
}

/** The matching code at the end of a project label, or '' (keys made before step 9 have none). */
function fileCodeOf(label) {
  const m = FILE_CODE_RE.exec(String(label));
  return m ? m[1] : '';
}

function withoutFileCode(label) {
  return String(label).replace(FILE_CODE_RE, '');
}

function flattenSpaces(s) {
  return s.replace(/[\r\n\t]+/g, ' ');
}

function columnLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

// ---------- Browser abilities ----------
// Changed for the add-ons: read from the environment, with no page to update. Tests can replace them.
const caps = detectCapabilities(typeof globalThis !== 'undefined' ? globalThis : {});

function detectCapabilities(env) {
  const c = env && env.crypto;
  return {
    random: !!(c && typeof c.getRandomValues === 'function'),
    // Node has no isSecureContext; a browser always does, and it must be true there.
    encryption: !!(env && env.isSecureContext !== false && c && c.subtle)
  };
}

function requireSecureRandom() {
  if (!caps.random) throw new UserError(MSG_RANDOM_UNAVAILABLE);
}

function requireEncryption() {
  if (!caps.encryption) throw new UserError(MSG_ENCRYPTION_UNAVAILABLE);
}

// ---------- Secure randomness ----------
// Only crypto.getRandomValues is used. If it is unavailable, these functions refuse to
// work; nothing ever falls back to Math.random.

/** n bytes from the browser's secure random number generator. */
function randomBytes(n) {
  requireSecureRandom();
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

/** Uniform random integer in [0, n). */
function randomInt(n) {
  requireSecureRandom();
  if (n <= 1) return 0;
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  let x;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % n;
}

/** Fisher–Yates shuffle in place. */
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function makeLabel(type, number, emailDomain) {
  if (type === 'email') return 'Email-' + number + '@' + emailDomain;
  return LABEL_PREFIX[type] + '-' + number;
}

/** Returns the label number, or NaN if the label doesn't fit its type's pattern. */
function labelNumber(type, label) {
  const re = type === 'email'
    ? /^Email-([1-9][0-9]*)@[a-z0-9.-]+$/i
    : new RegExp('^' + LABEL_PREFIX[type] + '-([1-9][0-9]*)$');
  const m = re.exec(label);
  return m ? parseInt(m[1], 10) : NaN;
}

// ===== 03-table.js =====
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

// ===== 04-labels.js =====
// Collecting values and giving each one a label.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

function splitGroupId(type, norm) {
  return type + '\u0000' + norm;
}

/**
 * Collects the values seen during masking and gives each one a label.
 * Spellings that differ only by capitalization or spaces share one record,
 * unless the user un-merged that group (splitGroups), in which case each exact
 * spelling gets its own record.
 */
function KeyBuilder(emailDomain, splitGroups, reuseEntries) {
  this.emailDomain = emailDomain;
  // A copy, so groups that a reused key already keeps apart can be added without changing the user's choices.
  this.splitGroups = new Set(splitGroups || []);
  this.lockedGroups = new Set(); // groups a reused key already lists as separate values; they can't be merged
  this.records = {};
  this.seq = 0;
  for (let i = 0; i < LABEL_TYPES.length; i++) this.records[LABEL_TYPES[i]] = new Map();
  if (reuseEntries && reuseEntries.length) this.seed(reuseEntries);
}

/**
 * Key reuse (spec "Placeholder labels" and Mode 1 "Reuse an existing key"): every entry of the
 * reused key becomes a record that keeps its label and its original, so earlier masked files
 * still restore the same way. A value in this file that matches one of them (ignoring
 * capitalization and spaces, as usual) gets that label; new values get new labels, numbered on
 * from the highest existing number for each type. Spellings a reused key already lists as
 * separate entries (such as "Joe" and "JOE") stay separate.
 */
KeyBuilder.prototype.seed = function (entries) {
  const self = this;
  const perGroup = new Map();
  entries.forEach(function (e) {
    const id = splitGroupId(e.type, displayForm(e.original).toLowerCase());
    perGroup.set(id, (perGroup.get(id) || 0) + 1);
  });
  perGroup.forEach(function (n, id) {
    if (n > 1) {
      self.lockedGroups.add(id);
      self.splitGroups.add(id);
    }
  });
  const seenForms = new Map();
  entries.forEach(function (e) {
    const form = displayForm(e.original);
    const k = self.recordKey(e.type, form);
    const formId = e.type + '\u0000' + k;
    if (seenForms.has(formId)) {
      throw new UserError('This key can\'t be reused, because two of its entries (' + seenForms.get(formId) + ' and ' + e.label +
        ') stand for the same value written with different spaces. The key may have been edited. Use the key as it was downloaded, or mask without reusing it.');
    }
    seenForms.set(formId, e.label);
    self.records[e.type].set(k, {
      type: e.type,
      norm: form.toLowerCase(),
      counts: new Map(),
      order: self.seq++,
      label: e.label,
      reused: { original: e.original, variants: (e.variants || [e.original]).slice() }
    });
  });
};

KeyBuilder.prototype.recordKey = function (type, form) {
  const norm = form.toLowerCase();
  if (this.splitGroups.has(splitGroupId(type, norm))) return norm + '\u0001' + form;
  return norm;
};

KeyBuilder.prototype.see = function (type, raw) {
  const form = displayForm(raw);
  if (form === '') return;
  const k = this.recordKey(type, form);
  let rec = this.records[type].get(k);
  if (!rec) {
    rec = { type: type, norm: form.toLowerCase(), counts: new Map(), order: this.seq++, label: null };
    this.records[type].set(k, rec);
  }
  rec.counts.set(form, (rec.counts.get(form) || 0) + 1);
};

/** Adds a value only if the key doesn't have it yet (so it never changes an existing value's spellings). */
KeyBuilder.prototype.ensure = function (type, raw) {
  const form = displayForm(raw);
  if (form === '') return;
  if (!this.records[type].has(this.recordKey(type, form))) this.see(type, raw);
};

KeyBuilder.prototype.maxNumber = function (type) {
  let max = 0;
  this.records[type].forEach(function (rec) {
    if (rec.label) {
      const n = labelNumber(type, rec.label);
      if (n > max) max = n;
    }
  });
  return max;
};

/**
 * The label numbers given out so far for the loaded file (build step 8), so a value keeps its
 * label when the file is masked again. Without this, a masked file downloaded before a leak fix
 * and a key downloaded after it would restore the wrong names. It is kept only in this tab's memory.
 *   numbers: "type, value" -> number     max: the highest number used so far for each type
 *   originals: "type, number" -> the original that label stands for. It never changes, even if
 *              another spelling becomes more common later. Only a reused key's label can replace it.
 */
function freshLabelMemory() {
  return { numbers: new Map(), originals: new Map(), max: {} };
}

/**
 * Gives every new value a label. A value that already had one while this file was loaded gets
 * the same number again. Other numbers are new: after the highest number used so far, and
 * handed out in shuffled order, not row order. A number never goes to a different value, and
 * its label keeps the original it first stood for.
 */
KeyBuilder.prototype.assignLabels = function (memory) {
  const mem = memory || freshLabelMemory();
  const self = this;
  LABEL_TYPES.forEach(function (type) {
    const used = new Set();
    self.records[type].forEach(function (rec) { if (rec.label) used.add(labelNumber(type, rec.label)); });
    // Changed for the add-ons: the highest number in the reused key. A remembered number at or
    // below it is not used again, because an older key may have given it to someone else.
    const floor = self.maxNumber(type);
    const fresh = [];
    // The number remembered under a name, but only if its label still stands for this value.
    // (It may not, if a reused key took the number over. An un-merged value must match exactly.)
    function remembered(name, rec, k) {
      const n = mem.numbers.get(type + '\u0000' + name);
      if (n === undefined) return undefined;
      const form = displayForm(mem.originals.get(type + '\u0000' + n));
      return k === (k === rec.norm ? form.toLowerCase() : form.toLowerCase() + '\u0001' + form) ? n : undefined;
    }
    self.records[type].forEach(function (rec, k) {
      if (rec.label) return;
      let n = remembered(k, rec, k);
      // Just un-merged: the spelling the shared label stood for keeps that label.
      if (n === undefined && k !== rec.norm) n = remembered(rec.norm, rec, k);
      if (n === undefined || used.has(n) || n <= floor) {
        fresh.push(rec);
        return;
      }
      used.add(n);
      rec.label = makeLabel(type, n, self.emailDomain);
    });
    shuffle(fresh);
    let next = Math.max(self.maxNumber(type), mem.max[type] || 0) + 1;
    fresh.forEach(function (rec) { rec.label = makeLabel(type, next++, self.emailDomain); });
    mem.max[type] = next - 1;
    self.records[type].forEach(function (rec, k) {
      if (rec.reused && rec.counts.size === 0) return; // only in the reused key, not in this file
      const n = labelNumber(type, rec.label);
      const id = type + '\u0000' + n;
      mem.numbers.set(type + '\u0000' + k, n);
      if (rec.reused || !mem.originals.has(id)) mem.originals.set(id, canonicalOf(rec));
      else rec.original = mem.originals.get(id);
    });
  });
};

KeyBuilder.prototype.labelFor = function (type, raw) {
  const form = displayForm(raw);
  const rec = this.records[type].get(this.recordKey(type, form));
  if (!rec || !rec.label) throw new Error('Internal error: a value was not found in the key while masking.');
  return rec.label;
};

function canonicalOf(rec) {
  if (rec.reused) return rec.reused.original; // a reused key's original never changes
  if (rec.original) return rec.original; // set when this file was masked before: it never changes either
  let best = null;
  let bestCount = -1;
  rec.counts.forEach(function (count, form) { // Map keeps first-seen order, so ties go to the first spelling seen
    if (count > bestCount) { best = form; bestCount = count; }
  });
  return best;
}

/**
 * Every spelling of a record with how often this file has it: [{ form, count, label, fromKey }].
 * For a reused key's entry, the spellings it already lists come first (count 0 if this file
 * doesn't have them), then any new spellings from this file. For a label given out in an
 * earlier masking of this file, its original comes first (count 0 if no longer masked).
 */
function spellingsOf(rec) {
  const out = [];
  const have = new Set();
  if (rec.reused) {
    rec.reused.variants.forEach(function (v) {
      if (have.has(v)) return;
      have.add(v);
      out.push({ form: v, count: rec.counts.get(v) || 0, label: rec.label, fromKey: true });
    });
  } else if (rec.original) {
    have.add(rec.original);
    out.push({ form: rec.original, count: rec.counts.get(rec.original) || 0, label: rec.label, fromKey: false });
  }
  rec.counts.forEach(function (count, form) {
    if (have.has(form)) return;
    have.add(form);
    out.push({ form: form, count: count, label: rec.label, fromKey: false });
  });
  return out;
}

/** How many entries this masking used, per type: new values plus reused entries this file has. */
KeyBuilder.prototype.usedPerType = function () {
  const out = {};
  const self = this;
  LABEL_TYPES.forEach(function (t) {
    out[t] = 0;
    self.records[t].forEach(function (rec) { if (!rec.reused || rec.counts.size > 0) out[t]++; });
  });
  return out;
};

/** Key entries: { type, label, original (canonical spelling), variants }. Sorted by type, then number. */
KeyBuilder.prototype.entries = function () {
  const out = [];
  for (let i = 0; i < LABEL_TYPES.length; i++) {
    const type = LABEL_TYPES[i];
    const list = [];
    this.records[type].forEach(function (rec) {
      list.push({
        type: type,
        label: rec.label,
        original: canonicalOf(rec),
        variants: spellingsOf(rec).map(function (sp) { return sp.form; })
      });
    });
    // Each label's number is read once before sorting (fast with 100,000 entries).
    const numbered = list.map(function (e) { return { e: e, n: labelNumber(type, e.label) }; });
    numbered.sort(function (a, b) { return a.n - b.n; });
    for (let j = 0; j < numbered.length; j++) out.push(numbered[j].e);
  }
  return out;
};

/**
 * Groups to show on the review screen: values seen with more than one spelling.
 * merged: true  -> the spellings share one label (user can un-merge)
 * merged: false -> the user un-merged them; each spelling has its own label
 */
KeyBuilder.prototype.mergeGroups = function () {
  const groups = [];
  const self = this;
  for (let i = 0; i < LABEL_TYPES.length; i++) {
    const type = LABEL_TYPES[i];
    const splitByNorm = new Map();
    this.records[type].forEach(function (rec) {
      if (self.splitGroups.has(splitGroupId(type, rec.norm))) {
        if (!splitByNorm.has(rec.norm)) splitByNorm.set(rec.norm, []);
        splitByNorm.get(rec.norm).push(rec);
        return;
      }
      // Entries of a reused key that this file doesn't use are not shown.
      if (rec.reused && rec.counts.size === 0) return;
      const spellings = spellingsOf(rec);
      if (spellings.length > 1) {
        groups.push({ id: splitGroupId(type, rec.norm), type: type, merged: true, canonical: canonicalOf(rec), spellings: spellings, order: rec.order, reused: !!rec.reused, locked: false });
      }
    });
    splitByNorm.forEach(function (recs, norm) {
      if (!recs.some(function (rec) { return rec.counts.size > 0; })) return;
      recs.sort(function (a, b) { return a.order - b.order; });
      const spellings = recs.map(function (rec) {
        const form = rec.counts.size ? rec.counts.keys().next().value : displayForm(rec.reused.original);
        return { form: form, count: rec.counts.get(form) || 0, label: rec.label, fromKey: !!rec.reused };
      });
      const id = splitGroupId(type, norm);
      groups.push({
        id: id, type: type, merged: false, canonical: null, spellings: spellings, order: recs[0].order,
        reused: recs.some(function (rec) { return !!rec.reused; }), locked: self.lockedGroups.has(id)
      });
    });
  }
  groups.sort(function (a, b) {
    const t = LABEL_TYPES.indexOf(a.type) - LABEL_TYPES.indexOf(b.type);
    return t !== 0 ? t : a.order - b.order;
  });
  return groups;
};

// ===== 05-keyfile.js =====
// Project keys: format version 2, reading version 1, validation, and passphrase encryption.
// The checks on entries and base64, the encryption settings and the wording come from app.js.
//
// Version 2 (the only version written here):
//   { format, version: 2, protection: "passphrase", projectId, keyVersion, projectLabel,
//     created, updated, iterations, salt, iv, ciphertext }
//   additional authenticated data: UTF-8 bytes of JSON.stringify of
//     [format, version, protection, projectId, keyVersion, projectLabel, created, updated, iterations, salt]
// Version 1 (read only): as in the browser app, with or without a passphrase.
// The passphrase is used exactly as typed and is never stored.

const KEY_FORMAT_VERSION = 2;
const KEY_FIELDS_V1_COMMON = ['format', 'version', 'protection', 'projectLabel', 'created', 'updated'];
const KEY_ONLY_IN_NONE = ['entries'];
const KEY_ONLY_IN_PASSPHRASE = ['iterations', 'salt', 'iv', 'ciphertext'];
const KEY_FIELDS_V2 = ['format', 'version', 'protection', 'projectId', 'keyVersion', 'projectLabel', 'created', 'updated', 'iterations', 'salt', 'iv', 'ciphertext'];
const PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT_LABEL_MAX = 100;

const KEY_DAMAGED = 'This key file is damaged or has been changed, so it can\'t be used. ';

/** True if the label fits its type's pattern (for emails, the part after @ must be a valid domain). */
function isValidLabel(type, label) {
  if (typeof label !== 'string' || !(labelNumber(type, label) > 0)) return false;
  if (type === 'email') return EMAIL_DOMAIN_RE.test(label.slice(label.indexOf('@') + 1));
  return true;
}

/**
 * Key validation (spec "Key validation"): every entry has a valid type, a label matching
 * that type's pattern, and a non-empty original; no label is used twice; no original is
 * listed under two labels within a type (compared exactly, because un-merged spellings
 * such as "Joe" and "JOE" are separate entries). Returns clean copies. Throws UserError.
 */
function validateKeyEntries(list) {
  const out = [];
  const labels = new Set();
  const originals = new Map();
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const where = ' (Entry ' + (i + 1) + '.)';
    if (!e || typeof e !== 'object' || LABEL_TYPES.indexOf(e.type) === -1) {
      throw new UserError(KEY_DAMAGED + 'An entry has an unknown type.' + where);
    }
    if (!isValidLabel(e.type, e.label)) {
      throw new UserError(KEY_DAMAGED + 'An entry has a label that doesn\'t fit its type.' + where);
    }
    if (typeof e.original !== 'string' || e.original.trim() === '') {
      throw new UserError(KEY_DAMAGED + 'An entry has no original value.' + where);
    }
    if (e.variants !== undefined && (!Array.isArray(e.variants) || e.variants.some(function (v) { return typeof v !== 'string'; }))) {
      throw new UserError(KEY_DAMAGED + 'An entry has an unreadable list of spellings.' + where);
    }
    const lowerLabel = e.label.toLowerCase();
    if (labels.has(lowerLabel)) {
      throw new UserError(KEY_DAMAGED + 'Two entries use the same label (' + e.label + ').');
    }
    labels.add(lowerLabel);
    const origKey = e.type + '\u0000' + e.original;
    if (originals.has(origKey)) {
      throw new UserError(KEY_DAMAGED + 'The same value is listed under two labels (' + originals.get(origKey) + ' and ' + e.label + ').');
    }
    originals.set(origKey, e.label);
    out.push({
      type: e.type,
      label: e.label,
      original: e.original,
      variants: Array.isArray(e.variants) ? e.variants.slice() : [e.original]
    });
  }
  return out;
}

/** Lookup table for matching: lowercase label -> key entry. */
function buildKeyIndex(entries) {
  const index = new Map();
  entries.forEach(function (e) { index.set(e.label.toLowerCase(), e); });
  return index;
}

// ============================================================

function hasOwn(obj, name) {
  return Object.prototype.hasOwnProperty.call(obj, name);
}

function keyDamaged(detail) {
  return new UserError(KEY_DAMAGED + detail);
}

/** Bytes -> standard base64 text. */
function base64FromBytes(bytes) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(s);
}

/**
 * Standard base64 text -> bytes, or null if the text is not strictly valid: only the
 * standard alphabet, correct "=" padding, no spaces, line breaks, or other characters,
 * and written the one exact way this tool writes it.
 */
function bytesFromStrictBase64(text) {
  if (typeof text !== 'string' || !STRICT_BASE64_RE.test(text)) return null;
  let bin;
  try {
    bin = atob(text);
  } catch (e) {
    return null;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (base64FromBytes(out) !== text) return null;
  return out;
}

/** True for a UTC date-time written exactly as Date.prototype.toISOString writes it. */
function isIsoUtc(v) {
  if (typeof v !== 'string' || !ISO_UTC_RE.test(v)) return false;
  const d = new Date(v);
  return !isNaN(d.getTime()) && d.toISOString() === v;
}

/** A random project ID, written as a lowercase UUID. */
function makeProjectId() {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = hexOf(b);
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

function isProjectId(v) {
  return typeof v === 'string' && PROJECT_ID_RE.test(v);
}

function isKeyVersion(v) {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

function hexOf(bytes) {
  return Array.from(bytes).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
}

async function sha256Hex(text) {
  requireEncryption();
  return hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

/** The additional authenticated data for either version. */
function keyAadBytes(k) {
  const fields = k.version === 1
    ? [k.format, k.version, k.protection, k.projectLabel, k.created, k.updated, k.iterations, k.salt]
    : [k.format, k.version, k.protection, k.projectId, k.keyVersion, k.projectLabel, k.created, k.updated, k.iterations, k.salt];
  return new TextEncoder().encode(JSON.stringify(fields));
}

/**
 * A fingerprint of a version 2 key file that does not depend on spacing or field order:
 * the SHA-256 of JSON.stringify of its 12 values in the documented order.
 */
async function keyDigest(textOrObject) {
  const obj = keyObjectOf(textOrObject);
  parseKeyFile(obj);
  if (obj.version !== KEY_FORMAT_VERSION) throw new Error('Internal error: only version 2 keys have a digest.');
  return sha256Hex(JSON.stringify(KEY_FIELDS_V2.map(function (f) { return obj[f]; })));
}

// Counts key derivations, so tests can prove that a damaged key is rejected before any runs.
const cryptoStats = { derivations: 0 };

function cryptoFailure(e) {
  if (e && e.name === 'NotSupportedError') {
    caps.encryption = false;
    return new UserError(MSG_ENCRYPTION_UNAVAILABLE);
  }
  return null;
}

/** The iteration count is always this tool's own; a number read from a key file is never used. */
async function deriveAesKey(passphrase, saltBytes) {
  requireEncryption();
  if (typeof passphrase !== 'string') throw new Error('Internal error: the passphrase is not text.');
  cryptoStats.derivations++;
  try {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: KDF_ITERATIONS },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch (e) {
    throw cryptoFailure(e) || e;
  }
}

function keyObjectOf(textOrObject) {
  if (typeof textOrObject !== 'string') return textOrObject;
  try {
    return JSON.parse(textOrObject);
  } catch (e) {
    return null;
  }
}

/**
 * Every check that needs no passphrase, in the browser app's order. Runs before a passphrase is
 * asked for and before any key derivation. Accepts the file's text or its parsed object.
 * The fields returned are only claims until unlockKey succeeds.
 */
function parseKeyFile(textOrObject) {
  const obj = keyObjectOf(textOrObject);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.format !== KEY_FORMAT_NAME) {
    throw new UserError('This doesn\'t look like a key file from this tool. Choose the key file (its name ends in .pmkey.json) that was made when the data was masked.');
  }
  if (obj.version !== 1 && obj.version !== KEY_FORMAT_VERSION) {
    throw new UserError('This key file was made by a different version of this tool, so it can\'t be read here.');
  }
  if (!hasOwn(obj, 'protection')) throw new UserError(MSG_PROTOTYPE_KEY);

  const v2 = obj.version === KEY_FORMAT_VERSION;
  const protection = obj.protection;
  if (v2 && protection !== PROTECTION_PASSPHRASE) {
    throw keyDamaged('Its "protection" setting must be exactly "passphrase". Keys in this format are always protected.');
  }
  if (protection !== PROTECTION_NONE && protection !== PROTECTION_PASSPHRASE) {
    throw keyDamaged('Its "protection" setting is not one this tool knows. It must be exactly "none" or "passphrase".');
  }
  const open = protection === PROTECTION_NONE;
  const required = v2 ? KEY_FIELDS_V2 : KEY_FIELDS_V1_COMMON.concat(open ? KEY_ONLY_IN_NONE : KEY_ONLY_IN_PASSPHRASE);
  const foreign = (open ? KEY_ONLY_IN_PASSPHRASE : KEY_ONLY_IN_NONE).filter(function (f) { return hasOwn(obj, f); });
  if (foreign.length) {
    throw keyDamaged(open
      ? 'It says it is not protected by a passphrase, but it also contains encryption data (' + foreign.join(', ') + '). It will not be read as an unprotected key.'
      : 'It says it is protected by a passphrase, but it also contains a readable list of labels ("entries"). It will not be read as an unprotected key.');
  }
  const missing = required.filter(function (f) { return !hasOwn(obj, f); });
  if (missing.length) throw keyDamaged('A required part is missing: ' + missing.join(', ') + '.');
  const extra = Object.keys(obj).filter(function (f) { return required.indexOf(f) === -1; });
  if (extra.length) {
    throw keyDamaged('It contains ' + (extra.length === 1 ? 'a part' : 'parts') + ' this tool doesn\'t recognize: ' + extra.join(', ') + '. ' +
      'A key saved by this tool contains only the parts its format needs, so an extra part means the file was edited or made by another program, and the tool can\'t tell what it was meant to do.');
  }
  if (v2 && !isProjectId(obj.projectId)) throw keyDamaged('Its project ID is not written correctly.');
  if (v2 && !isKeyVersion(obj.keyVersion)) throw keyDamaged('Its key version is not a whole number of 1 or more.');
  if (typeof obj.projectLabel !== 'string') throw keyDamaged('Its project label is not text.');
  if (v2 && (obj.projectLabel.trim() === '' || obj.projectLabel.length > PROJECT_LABEL_MAX)) {
    throw keyDamaged('Its project label is empty or too long.');
  }
  if (!isIsoUtc(obj.created)) throw keyDamaged('The date and time it was made ("created") is not written correctly.');
  if (!isIsoUtc(obj.updated)) throw keyDamaged('The date and time it was last saved ("updated") is not written correctly.');

  const parsed = {
    version: obj.version,
    protection: protection,
    projectId: v2 ? obj.projectId : null,
    keyVersion: v2 ? obj.keyVersion : null,
    projectLabel: obj.projectLabel,
    created: obj.created,
    updated: obj.updated
  };
  if (open) {
    if (!Array.isArray(obj.entries)) throw keyDamaged('The list of labels ("entries") is not a list.');
    parsed.entries = obj.entries;
    return parsed;
  }

  if (typeof obj.iterations !== 'number' || obj.iterations !== KDF_ITERATIONS) {
    throw keyDamaged('Its "iterations" setting is not 600000, the only value this tool uses.');
  }
  const names = {
    salt: 'The "salt" (part of the encryption data)',
    iv: 'The "iv" (part of the encryption data)',
    ciphertext: 'The encrypted data ("ciphertext")'
  };
  Object.keys(names).forEach(function (f) {
    parsed[f] = bytesFromStrictBase64(obj[f]);
    if (!parsed[f]) throw keyDamaged(names[f] + ' is not written as valid base64 text. It may have extra spaces, line breaks, or other characters.');
  });
  if (parsed.salt.length !== SALT_BYTES) {
    throw keyDamaged('The "salt" is ' + plural(parsed.salt.length, 'byte', 'bytes') + ' long. It must be exactly ' + SALT_BYTES + ' bytes.');
  }
  if (parsed.iv.length !== IV_BYTES) {
    throw keyDamaged('The "iv" is ' + plural(parsed.iv.length, 'byte', 'bytes') + ' long. It must be exactly ' + IV_BYTES + ' bytes.');
  }
  if (parsed.ciphertext.length < TAG_BYTES) {
    throw keyDamaged('The encrypted data ("ciphertext") is only ' + plural(parsed.ciphertext.length, 'byte', 'bytes') + ' long, too short to be a real key (at least ' + TAG_BYTES + ' bytes).');
  }
  parsed.aad = keyAadBytes(obj);
  return parsed;
}

/**
 * Decrypts (which also checks the authenticated fields and the IV) and validates the entries.
 * Never tries another protection mode. `expected` ({ projectId, keyVersion }, both optional) is
 * what the project record says this file should be.
 */
async function unlockKey(parsed, passphrase, expected) {
  if (expected && expected.projectId !== undefined && parsed.projectId !== expected.projectId) {
    throw new UserError('This key belongs to a different project, so it was not used.');
  }
  if (expected && expected.keyVersion !== undefined && parsed.keyVersion !== expected.keyVersion) {
    throw new UserError('This is not the key version the project expects (found ' + (parsed.keyVersion || 'none') + ', expected ' + expected.keyVersion + '), so it was not used.');
  }
  let rawEntries;
  if (parsed.version === 1 && parsed.protection === PROTECTION_NONE) {
    rawEntries = parsed.entries;
  } else {
    requireEncryption();
    if (typeof passphrase !== 'string' || passphrase === '') throw new UserError('Please type the passphrase for this key.');
    let plain;
    try {
      const key = await deriveAesKey(passphrase, parsed.salt);
      plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: parsed.iv, additionalData: parsed.aad, tagLength: TAG_BYTES * 8 }, key, parsed.ciphertext);
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw cryptoFailure(e) || new UserError(MSG_UNLOCK_FAILED);
    }
    try {
      rawEntries = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
    } catch (e) {
      rawEntries = null;
    }
    if (!Array.isArray(rawEntries)) throw keyDamaged('Its unlocked contents are not a list of labels.');
  }
  const entries = validateKeyEntries(rawEntries);
  return {
    version: parsed.version,
    protection: parsed.protection,
    projectId: parsed.projectId,
    keyVersion: parsed.keyVersion,
    projectLabel: parsed.projectLabel,
    created: parsed.created,
    updated: parsed.updated,
    entries: entries,
    index: buildKeyIndex(entries)
  };
}

async function loadKey(textOrObject, passphrase, expected) {
  return unlockKey(parseKeyFile(textOrObject), passphrase, expected);
}

/** Length is counted in Unicode code points; both entries are compared exactly as typed. */
function checkNewPassphrase(passphrase, confirmation) {
  const p = typeof passphrase === 'string' ? passphrase : '';
  const c = typeof confirmation === 'string' ? confirmation : '';
  let error = '';
  if (Array.from(p).length < MIN_PASSPHRASE_CODE_POINTS) error = MSG_PASSPHRASE_TOO_SHORT;
  else if (p !== c) error = MSG_PASSPHRASE_MISMATCH;
  return { ok: error === '', error: error, spaceHint: /^\s|\s$/.test(p) ? MSG_PASSPHRASE_SPACE_HINT : '' };
}

/**
 * A project key only grows. Throws if `next` drops an entry or a spelling, changes what a label
 * stands for, or gives a new value a number at or below the highest one already used.
 * Returns the number of added entries.
 */
function checkKeyGrowth(previous, next) {
  const refuse = function (why) {
    return new UserError('The new key was not made, because ' + why + '. The earlier key is unchanged. Unlock the latest key and review the file again.');
  };
  const nextByLabel = buildKeyIndex(next);
  const highest = {};
  LABEL_TYPES.forEach(function (t) { highest[t] = 0; });
  const known = new Set();
  previous.forEach(function (p) {
    const label = p.label.toLowerCase();
    known.add(label);
    highest[p.type] = Math.max(highest[p.type], labelNumber(p.type, p.label));
    const n = nextByLabel.get(label);
    if (!n) throw refuse(p.label + ' would be missing from it');
    if (n.type !== p.type || n.label !== p.label || n.original !== p.original) throw refuse(p.label + ' would stand for something else');
    const have = new Set(n.variants);
    if (p.variants.some(function (v) { return !have.has(v); })) throw refuse('a known spelling for ' + p.label + ' would be missing from it');
  });
  next.forEach(function (n) {
    if (!known.has(n.label.toLowerCase()) && labelNumber(n.type, n.label) <= highest[n.type]) {
      throw refuse(n.label + ' would reuse an older number');
    }
  });
  return next.length - previous.length;
}

/**
 * Builds and checks the next encrypted key version. Nothing is saved here.
 * options: previous (latest key file, text or object) or importKey (an unlocked version 1 key),
 *          or neither for an empty project; projectId, keyVersion, projectLabel, entries, passphrase.
 */
async function buildNextKey(options) {
  requireSecureRandom();
  requireEncryption();
  if (options.previous && options.importKey) throw new Error('Internal error: choose previous or importKey, not both.');
  let base = null;
  if (options.previous) {
    base = await loadKey(options.previous, options.passphrase, options.projectId ? { projectId: options.projectId } : null);
    if (base.version !== KEY_FORMAT_VERSION) throw new Error('Internal error: pass a version 1 key as importKey.');
  } else {
    const c = checkNewPassphrase(options.passphrase, options.passphrase);
    if (!c.ok) throw new UserError(c.error);
  }
  const entries = validateKeyEntries(options.entries);
  const known = base ? base.entries : (options.importKey ? options.importKey.entries : []);
  const added = checkKeyGrowth(known, entries);

  const projectId = base ? base.projectId : (options.projectId || makeProjectId());
  if (!isProjectId(projectId)) throw new Error('Internal error: the project ID is not a lowercase UUID.');
  const keyVersion = options.keyVersion === undefined ? (base ? base.keyVersion + 1 : 1) : options.keyVersion;
  if (!isKeyVersion(keyVersion) || (base && keyVersion <= base.keyVersion)) {
    throw new Error('Internal error: the key version must be a whole number above the previous one.');
  }
  const projectLabel = base ? base.projectLabel : String(options.projectLabel == null ? '' : options.projectLabel).normalize('NFC').trim();
  if (projectLabel === '' || projectLabel.length > PROJECT_LABEL_MAX) {
    throw new UserError('Give the project a name of 1 to ' + PROJECT_LABEL_MAX + ' characters.');
  }

  const now = new Date().toISOString();
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const obj = {
    format: KEY_FORMAT_NAME,
    version: KEY_FORMAT_VERSION,
    protection: PROTECTION_PASSPHRASE,
    projectId: projectId,
    keyVersion: keyVersion,
    projectLabel: projectLabel,
    created: base ? base.created : now,
    updated: now,
    iterations: KDF_ITERATIONS,
    salt: base64FromBytes(salt),
    iv: base64FromBytes(iv),
    ciphertext: ''
  };
  const aes = await deriveAesKey(options.passphrase, salt);
  const params = { name: 'AES-GCM', iv: iv, additionalData: keyAadBytes(obj), tagLength: TAG_BYTES * 8 };
  const plainText = JSON.stringify(entries);
  try {
    const ct = await crypto.subtle.encrypt(params, aes, new TextEncoder().encode(plainText));
    obj.ciphertext = base64FromBytes(new Uint8Array(ct));
    // Prove that what will be saved opens again before anyone relies on it.
    const parsed = parseKeyFile(obj);
    const back = await crypto.subtle.decrypt(Object.assign({}, params, { additionalData: parsed.aad, iv: parsed.iv }), aes, parsed.ciphertext);
    if (new TextDecoder('utf-8').decode(back) !== plainText) throw new Error('Internal error: the new key did not read back.');
  } catch (e) {
    throw cryptoFailure(e) || e;
  }
  return {
    object: obj,
    text: JSON.stringify(obj, null, 2),
    digest: await keyDigest(obj),
    projectId: projectId,
    keyVersion: keyVersion,
    projectLabel: projectLabel,
    entryCount: entries.length,
    addedCount: added
  };
}

/** Checks a key read back from Drive: the same file as the one built, and it opens. */
async function verifySavedKey(options) {
  let same = false;
  try {
    same = (await keyDigest(options.saved)) === options.built.digest;
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
  }
  if (!same) throw new UserError('The key saved in Drive is not the same as the one this panel made, so no masked file was created. Please try again.');
  return loadKey(options.saved, options.passphrase, { projectId: options.built.projectId, keyVersion: options.built.keyVersion });
}

/** Entries that only the newer key has: with the older key, these labels stay as labels. */
function labelsAddedSince(olderEntries, newerEntries) {
  const have = buildKeyIndex(olderEntries);
  return newerEntries.filter(function (e) { return !have.has(e.label.toLowerCase()); });
}

function keyFileName(projectLabel, keyVersion) {
  return (sanitizeForFilename(projectLabel) || 'project') + '_v' + String(keyVersion).padStart(4, '0') + '.pmkey.json';
}

// ===== 06-match.js =====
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

// ===== 07-freetext.js =====
// Free text: how sure a match is, and what replaces it.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

const TYPE_ORDER = ['first', 'last', 'other', 'id', 'email'];
const NAME_TYPES = new Set(['first', 'last', 'other']);
// Words that end a sentence-like phrase only when they are not an abbreviation ("Ms. Lee").
const TITLE_ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'mx', 'dr', 'st', 'jr', 'sr', 'prof']);

const LOOK_REASON_TEXT = {
  common: 'also an everyday word',
  case: 'different capital letters',
  accent: 'different accents',
  both: 'both a first and a last name in your file'
};

/** True when the text before `pos` is empty or ends a sentence (". ", "! ", a line break, ...). */
function atSentenceStart(text, pos) {
  let i = pos - 1;
  while (i >= 0) {
    const ch = text.charAt(i);
    if (ch === '\n' || ch === '\r') return true;
    if (/\s/.test(ch) || '"\'“‘([{-–—•*>'.indexOf(ch) !== -1) {
      i--;
      continue;
    }
    break;
  }
  if (i < 0) return true;
  const ch = text.charAt(i);
  if (ch === '!' || ch === '?' || ch === ':' || ch === ';') return true;
  if (ch === '.') {
    const m = /(\p{L}+)\.$/u.exec(text.slice(Math.max(0, i - 6), i + 1));
    return !(m && TITLE_ABBREVIATIONS.has(m[1].toLowerCase()));
  }
  return false;
}

function isSingleItem(item) {
  return item.entries.length === 1 && item.atomEntries.every(function (e) { return e === item.entries[0]; });
}

/** Picks which dictionary spelling a match stands for. Exact spelling first, then first names before last names. */
function pickItem(m) {
  const exact = m.text.normalize('NFC');
  let best = null;
  let bestScore = Infinity;
  const singleTypes = new Set();
  m.items.forEach(function (it) {
    const single = isSingleItem(it);
    if (single) singleTypes.add(it.entries[0].type);
    const score = (it.text === exact ? 0 : 100) + (single ? 10 : 0) + TYPE_ORDER.indexOf(it.entries[0].type);
    if (score < bestScore) {
      best = it;
      bestScore = score;
    }
  });
  return { item: best, ambiguous: singleTypes.has('first') && singleTypes.has('last') };
}

/** The masked text for a match: each piece's label in place of the value, separators and suffixes kept. */
function replacementText(text, item) {
  const atoms = atomsOf(text);
  if (atoms.length !== item.atomEntries.length) throw new Error('Internal error: a match does not line up with its value.');
  let out = '';
  let pos = 0;
  let i = 0;
  while (i < atoms.length) {
    const e = item.atomEntries[i];
    let j = i;
    if (e) while (j + 1 < atoms.length && item.atomEntries[j + 1] === e) j++;
    out += text.slice(pos, atoms[i].start) + (e ? e.label : text.slice(atoms[i].start, atoms[j].end));
    pos = atoms[j].end;
    i = j + 1;
  }
  return out + text.slice(pos);
}

function isProperCase(text, item) {
  const t = text.normalize('NFC');
  // Lowercase is never "proper", even when the file also spells the name that way ("joe ").
  if (t === t.toLowerCase() && t !== t.toUpperCase()) return false;
  if (t === item.text) return true;
  if (isSingleItem(item) && (item.entries[0].variants || []).indexOf(t) !== -1) return true;
  return atomsOf(t).every(function (a) { return /^\p{N}+$/u.test(a.text) || isTitleOrAllCaps(a.text); });
}

/**
 * Decides how sure the tool is about a value match (spec "Free text columns"):
 *   auto  (checked)   Title Case or ALL CAPS known names, exact IDs, emails
 *   look  (checked)   lowercase or odd capital letters, accent variants, first/last ambiguity
 *   look  (unchecked) names that are also everyday words, when lowercase or starting a sentence
 * Returns { item, entry, replacement, confidence, checked, reason }.
 */
function classifyValueMatch(cellText, m) {
  const picked = pickItem(m);
  const item = picked.item;
  const entry = item.entries[0];
  const single = isSingleItem(item);
  const type = entry.type;
  let confidence = 'auto';
  let checked = true;
  let reason = '';
  const lower = m.text === m.text.toLowerCase() && m.text !== m.text.toUpperCase();
  if (single && NAME_TYPES.has(type) && COMMON_WORD_NAMES.has(foldKey(matchKey(m.text))) &&
      (lower || atSentenceStart(cellText, m.start))) {
    confidence = 'look';
    checked = false;
    reason = 'common';
  } else if (m.folded) {
    confidence = 'look';
    reason = 'accent';
  } else if (single && type === 'email') {
    confidence = 'auto';
  } else if (single && type === 'id') {
    if (m.text.normalize('NFC') !== item.text && (entry.variants || []).indexOf(m.text.normalize('NFC')) === -1) {
      confidence = 'look';
      reason = 'case';
    }
  } else if (!isProperCase(m.text, item)) {
    confidence = 'look';
    reason = 'case';
  } else if (single && picked.ambiguous) {
    confidence = 'look';
    reason = 'both';
  }
  return {
    item: item,
    entry: entry,
    replacement: replacementText(m.text, item),
    confidence: confidence,
    checked: checked,
    reason: reason
  };
}

// ---------- "Extra words to mask" box ----------

const EXTRA_WORD_TAGS = { first: 'first', 'first name': 'first', last: 'last', 'last name': 'last', other: 'other' };

/**
 * Reads the "Extra words to mask" box: one entry per line, tagged with "First:", "Last:",
 * or "Other:" at the start of the line (lines without a tag are Other).
 * Returns [{ type, text }]. Throws UserError with a plain-language message.
 */
function parseExtraWords(text) {
  const out = [];
  const seen = new Set();
  const lines = String(text || '').split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '') continue;
    const where = 'Line ' + (i + 1) + ' of "Extra words to mask"';
    let type = 'other';
    let word = line;
    const m = /^([\p{L} ]{1,12}):(.*)$/u.exec(line);
    if (m) {
      const tag = m[1].trim().toLowerCase().replace(/\s+/g, ' ');
      if (EXTRA_WORD_TAGS[tag]) {
        type = EXTRA_WORD_TAGS[tag];
        word = m[2].trim();
      } else if (/^\p{L}+$/u.test(tag)) {
        throw new UserError(where + ' starts with "' + m[1].trim() + ':", which is not a tag this tool knows. Start the line with First:, Last:, or Other:, or leave the tag off to use Other.');
      }
    }
    if (word === '') throw new UserError(where + ' has a tag but no word after it.');
    if (word.length > EXTRA_WORD_MAX_LENGTH) throw new UserError(where + ' is longer than ' + EXTRA_WORD_MAX_LENGTH + ' characters. Put one name or word on each line.');
    if (!/[\p{L}\p{N}]/u.test(word)) throw new UserError(where + ' has no letters or numbers in it.');
    if (findLabelMatches(word, null).length) {
      throw new UserError(where + ' looks like a placeholder label (like First-1). Placeholder labels can\'t be masked again.');
    }
    const k = type + '\u0000' + matchKey(word);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: type, text: displayForm(word) });
  }
  return out;
}

// ===== 08a-patterns.js =====
// Leak-check patterns.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

// The email pattern and the Social Security number rule are adapted from Redactor
// (https://github.com/its30NA/redactor), MIT License, Copyright (c) 2026 Sina Kashani.
// Redactor's email pattern, unchanged:
const LEAK_EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}/g;
// Redactor's SSN shape (ddd-dd-dddd) with spaces also allowed (the same separator twice),
// not part of a longer word or number.
const LEAK_SSN_RE = /(?<![\p{L}\p{N}_])(?<!\p{N}-)([0-9]{3})([- ])([0-9]{2})\2([0-9]{4})(?![\p{L}\p{N}_])(?!-\p{N})/gu;
const LEAK_DIGITS_RE = /(?<![0-9])[0-9]{5,}(?![0-9])/g;
const LEAK_WORD_RE = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
const LABEL_EMAIL_RE = /^email-[1-9][0-9]*@(.+)$/i;

const MONTH_NAME_WORDS = new Set(['may', 'june', 'april', 'august']);
const MONTH_CONTEXT_WORDS = new Set(['in', 'of', 'by', 'on', 'until', 'till', 'since', 'during', 'before', 'after', 'early', 'late', 'mid', 'this', 'next', 'last', 'every', 'each', 'from', 'through']);

/** Redactor's US SSN rule: area not 000, 666 or 9xx; group not 00; serial not 0000. */
function isPossibleSsn(area, group, serial) {
  return !(area === '000' || area === '666' || area.charAt(0) === '9' || group === '00' || serial === '0000');
}

function isLabelEmail(email, emailDomain) {
  const m = LABEL_EMAIL_RE.exec(email);
  return !!m && m[1].toLowerCase() === String(emailDomain || '').toLowerCase();
}

/** "May" or "June" used as a month (next to a number, or after "in", "by", ...). */
function looksLikeMonth(text, start, end) {
  if (/[0-9]/.test(text.slice(Math.max(0, start - 4), end + 5))) return true;
  const prev = /(\p{L}+)[^\p{L}]*$/u.exec(text.slice(Math.max(0, start - 20), start));
  return !!(prev && MONTH_CONTEXT_WORDS.has(prev[1].toLowerCase()));
}

function overlapsAny(spans, start, end) {
  for (let i = 0; i < spans.length; i++) if (spans[i][0] < end && start < spans[i][1]) return true;
  return false;
}

function nameListKey(word) {
  return foldKey(matchKey(word)).replace(/'/g, '');
}

function isCapitalized(word) {
  const c = word.charAt(0);
  return c !== c.toLowerCase();
}

const UNSELECTED_HEADER_HINTS = [
  ['names', /\b(name|names|first|last|surname|nickname|student|teacher|staff)\b/],
  ['emails', /\b(e ?mail|emails)\b/],
  ['ID numbers', /\b(id|ids|number|no|num|lasid|sasid|ssid|ssn|social)\b/],
  ['phone numbers', /\b(phone|phones|cell|mobile|tel|telephone)\b/],
  ['birthdates', /\b(birth|birthday|birthdate|dob|born|age)\b/],
  ['addresses', /\b(address|street|city|zip|postal|apt|residence)\b/],
  ['parent or guardian information', /\b(parent|parents|guardian|guardians|mother|father|mom|dad|emergency|contact|family|household)\b/]
];
// Phone numbers and street addresses. The column check uses them to describe a kept column;
// the warnings below also look for them inside every text cell. The idea of looking for these
// (and for the cue-word birthdates, short IDs, and titles below) inside sentences came from
// Shush (https://github.com/adityaarsharma/shush), MIT License, Copyright (c) 2026 Aditya
// Sharma and Shush contributors. The patterns themselves are written for this tool.
// A US phone number: optional +1, a 3-digit area code (in brackets or followed by a
// separator), then 3 and 4 digits with a separator. Not part of a longer word or number.
const PHONE_RE = /(?<![\p{L}\p{N}_+-])(?:\+?1[ .-]?)?(?:\([0-9]{3}\) ?|[0-9]{3}[ .-])[0-9]{3}[ .-][0-9]{4}(?![\p{L}\p{N}_])(?!-\p{N})/u;
const LEAK_PHONE_RE = new RegExp(PHONE_RE.source, 'gu');
const ADDRESS_RE = /(?<![0-9])[0-9]{1,6}\s+(?:[NSEW]\.?\s+)?\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)*\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Ct|Court|Way|Pl|Place|Ter|Terrace|Cir|Circle|Pkwy|Parkway|Hwy|Highway)\b/u;
const LEAK_ADDRESS_RE = new RegExp(ADDRESS_RE.source, 'gu');
// A birthdate: a date right after DOB, date of birth, birthdate, birthday, or born
// (optionally followed by ":", "is", "was", "on", or "in"). Group 1 is the cue, group 2 the date.
const MONTH_WORDS_SRC = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const LEAK_DOB_RE = new RegExp(
  '(?<![\\p{L}\\p{N}])((?:D\\.?O\\.?B\\.?|date\\s+of\\s+birth|birth\\s?date|birthday|born)(?:\\s*[:#-]\\s*|\\s+(?:is|was|on|in)\\s+|\\s+))' +
  '([0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}[/.-][0-9]{1,2}(?:[/.-][0-9]{2,4})?|' +
  MONTH_WORDS_SRC + '\\s+[0-9]{1,2}(?:st|nd|rd|th)?(?:,?\\s+[0-9]{4})?|' +
  '[0-9]{1,2}(?:st|nd|rd|th)?\\s+' + MONTH_WORDS_SRC + '(?:,?\\s+[0-9]{4})?)' +
  '(?![\\p{L}\\p{N}])', 'giu');
// A short ID: 3 or more digits right after ID, ID#, student number, PIN, or lunch number.
// Group 1 is the cue, group 2 the number.
const LEAK_ID_CUE_RE = /(?<![\p{L}\p{N}])((?:ID|PIN|student\s+(?:number|no\.?|#)|lunch\s+(?:number|no\.?|#|PIN|code))(?:\s*(?:#|no\.?|number))?\s*[:#]?\s*)([0-9]{3,})(?![\p{L}\p{N}_])(?![.,][0-9])/giu;
// A title (Mr., Mrs., Ms., Mx., Dr., Coach) followed by one or two capitalized words.
// Group 1 is the title and space, group 2 the first word, group 3 an optional second word.
const LEAK_TITLE_RE = /(?<![\p{L}\p{N}])((?:Mrs|Mr|Ms|Mx|Dr)\.?\s+|Coach\s+)(\p{Lu}[\p{L}\p{M}]*(?:['’-][\p{L}\p{M}]+)*)(?:(\s+)(\p{Lu}[\p{L}\p{M}]*(?:['’-][\p{L}\p{M}]+)*))?/gu;
const PARENT_WORDS_RE = /\b(mom|dad|mother|father|guardian|parent|grandma|grandpa|grandmother|grandfather|stepmom|stepdad|stepmother|stepfather)\b/i;
const DATE_RE = /^(?:([0-9]{4})-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}\/[0-9]{1,2}\/([0-9]{4}|[0-9]{2}))$/;

function headerWords(h) {
  return String(h || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function dateYear(v) {
  const m = DATE_RE.exec(String(v).trim());
  if (!m) return null;
  let y = parseInt(m[1] || m[2], 10);
  if (!m[1] && m[2].length === 2) y += y > 50 ? 1900 : 2000;
  return y;
}

function looksLikePersonName(v) {
  const s = displayForm(v);
  if (s.length > 40) return false;
  const words = s.split(/[ ,]+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  let known = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!/^\p{L}[\p{L}\p{M}'’.-]*$/u.test(w) || !isCapitalized(w)) return false;
    const k = nameListKey(w.replace(/\.$/, ''));
    if (NAME_LIST_FIRST.has(k) || NAME_LIST_LAST.has(k)) known++;
  }
  return known > 0;
}

/** Spreadsheet row number shown to the user for data row r (or the header row when r < 0). */
function fileRowNumber(droppedAbove, r) {
  return r < 0 ? droppedAbove + 1 : droppedAbove + 2 + r;
}

function contextOf(text, start, end) {
  const a = Math.max(0, start - CONTEXT_CHARS);
  const b = Math.min(text.length, end + CONTEXT_CHARS);
  return {
    before: (a > 0 ? '…' : '') + flattenSpaces(text.slice(a, start)),
    match: flattenSpaces(text.slice(start, end)),
    after: flattenSpaces(text.slice(end, b)) + (b < text.length ? '…' : '')
  };
}

const WARNING_KIND_TEXT = {
  digits: 'Numbers with 5 or more digits',
  'name-list': 'Capitalized words that are common first names or surnames',
  'name-word': 'Words that match a name in your file but may be ordinary words (left as they are)',
  phone: 'Phone numbers',
  address: 'Street addresses',
  birthdate: 'Dates after a birthday word (such as DOB, birthday, or born)',
  'id-cue': 'Numbers after "ID", "PIN", "student number", or "lunch number"',
  'title-name': 'Names after a title (Mr., Mrs., Ms., Mx., Dr., or Coach)',
  formula: 'Text that starts like a formula (with =, +, -, or @). It was not changed, but a spreadsheet program could run it when the masked file is opened. To avoid that, save your file as .xlsx and mask that copy: there, text is never run as a formula',
  'id-column': 'Looks like an ID column: mostly unique whole numbers with the same number of digits (5 or more)',
  unselected: 'Kept as-is, but it may hold personal information'
};

// Words that often follow a name in a header ("John Score") and are not part of the name.
const HEADER_PLAIN_WORDS = new Set(('absences attendance average avg behavior class column comments count course data date days email final goal goals ' +
  'grade grades group homework id level math minutes name names notes number percent period phone points progress project quiz rank reading ' +
  'report room school science score scores section semester status student teacher team term test time total week writing year').split(' '));

/**
 * What "Mask it everywhere" masks for a warning found in a header: [{ type, text }].
 * For a name, the capitalized words next to it are included, because half a name can still
 * identify someone and the other half may not be on the built-in name lists.
 */
function headerValuesToMask(kind, text, start, end) {
  const found = text.slice(start, end);
  if (kind === 'formula') return [];
  if (kind === 'digits' || kind === 'id-cue') return [{ type: 'id', text: found }];
  if (kind !== 'name-list' && kind !== 'title-name') return [{ type: 'other', text: found }];
  const words = [];
  const re = new RegExp(LEAK_WORD_RE.source, 'gu');
  let e;
  while ((e = re.exec(text)) !== null) words.push({ text: e[0], start: e.index, end: e.index + e[0].length });
  function joined(a, b) { return /^(?:\s+|\.\s*|-)$/.test(text.slice(a.end, b.start)); }
  function couldBeName(w) { return isCapitalized(w.text) && !HEADER_PLAIN_WORDS.has(w.text.toLowerCase()) && !/^(?:Mrs|Mr|Ms|Mx|Dr|Coach)$/i.test(w.text); }
  let from = words.findIndex(function (w) { return w.end > start; });
  let to = from;
  while (to + 1 < words.length && words[to + 1].start < end) to++;
  const listedFirst = NAME_LIST_FIRST.has(nameListKey(words[from].text));
  while (to + 1 < words.length && to - from < 2 && joined(words[to], words[to + 1]) && couldBeName(words[to + 1])) to++;
  // A surname from the list: the word before it is probably the first name.
  if (kind === 'name-list' && !listedFirst && from > 0 && joined(words[from - 1], words[from]) && couldBeName(words[from - 1])) from--;
  const run = words.slice(from, to + 1);
  if (run.length === 1) {
    const isFirst = kind === 'name-list' && listedFirst;
    return [{ type: isFirst ? 'first' : 'last', text: run[0].text }];
  }
  return run.map(function (w, i) { return { type: i === 0 ? 'first' : 'last', text: w.text }; });
}

// ===== 08b-leakcheck.js =====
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

// ===== 09-names.js =====
// Built-in name lists.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".


// Common given names and surnames reflecting a diverse US school population, written in
// lowercase without accents. These are lists of names, not people.
// 1133 first names
const NAME_LIST_FIRST = new Set((
  'aaliyah aarav aaron abby abdiel abdul abdullah abel abena abigail abraham abril ada adaeze adam adan ' +
  'addison adebayo adele adeline adeola aditi aditya adrian adriana adrianna adriel ahmad ahmed ahn aidan aiden ' +
  'aileen aisha aissatou aiyana akash akeem akira alan alana alani alayna albert alberto alden alec alejandra ' +
  'alejandro alessandra alex alexa alexander alexandra alexandria alexia alexis alfonso alfredo ali alice alicia alina alisha ' +
  'alison alissa aliyah allen allison alma alondra alyssa amadou amanda amani amara amari amaya amber amelia ' +
  'amina aminata amir amira amy ana anahi analia ananya anastasia anaya anderson andre andrea andres andrew ' +
  'andy angel angela angelica angelina angelo anika anil anita anjali ann anna annabelle annie anthony antoine ' +
  'antonio anya april arabella araceli aracely archer ariana ariel arjun armando arnav aron arturo aryan asher ' +
  'ashley ashton asia aspen athena aubree aubrey audrey august augustus aurora austin autumn ava avery axel ' +
  'aya ayaan ayanna ayden ayesha ayush azalea bailey bao barbara barrett beatrice beatriz beau bella ben ' +
  'benjamin bennett bianca bilal binh blake blessing bobby bonnie bradley brady brandon braxton brayden brenda brendan ' +
  'brenna brian briana brianna bridget brielle brittany brody brooke brooklyn bruce bruno bryan bryce brylee bryson ' +
  'byron cade caden caitlyn caleb callie calvin camden cameron camila camille camilo camryn candace cara carl ' +
  'carla carlos carly carmen carolina caroline carson carter casey cassandra cassidy catalina catherine cayden cecilia cedric ' +
  'celeste cesar chance chandler charlene charles charlie charlotte chase chelsea chen cheyenne chidi chinedu chioma chloe ' +
  'chris christian christina christopher ciara ciaran cindy claire clara clarence clarissa claudia clayton clint cody colby ' +
  'cole colin colton connor conrad consuelo cooper cora corey cristian cristina cruz crystal cuong curtis cynthia ' +
  'cyrus dahlia daisy dakota dalia dallas damian damien damon dana daniel daniela danielle danny dante daphne ' +
  'darius darnell darren david dawson dayana dean deandre deborah declan deepa deja delaney delilah demetrius denise ' +
  'denisha denzel derek derrick desiree destiny devansh devin devon dexter diamond diana diego dillon divya dmitri ' +
  'dominic dominique donovan dorothy douglas drake duc dulce dung dylan eamon easton eden edgar edith eduardo ' +
  'edward edwin elaine eleanor elena eli elias elijah elisa elise eliza elizabeth ella elliana ellie elliot ' +
  'elliott eloise elsa ember emeka emerson emery emilia emiliano emilio emily emma emmanuel emmett enrique eric ' +
  'erica erik erin ernesto esme esmeralda esperanza esteban estelle esther estrella ethan eun eva evan evangeline ' +
  'evelyn everett ezekiel ezra fabian fadi faith fang farah farid fatima fatimah fatou fausto felicity felipe ' +
  'felix fernanda fernando finley finn fiona fletcher folake francesca francisco frankie freddy frederick freya gabriel gabriela ' +
  'gabriella gael gage garrett gavin gemma genesis genevieve george georgia gerald gerardo giana gianna gideon gilbert ' +
  'gillian gina giovanni giselle gloria gonzalo grace gracie graciela graham grant grayson gregory greta griffin guadalupe ' +
  'guillermo gustavo gwendolyn hadi hadley hai hailey hala haley hamza hana hanh hannah harley harmony harper ' +
  'harrison harry haruto harvey hassan hayden hazel heather hector heidi helen henry hezekiah hiba hieu hina ' +
  'hoa holly hong hope hudson hugo hui hung hunter huong hye ian ibrahim ifeoma ignacio igor ' +
  'imani india ingrid irene iris isaac isabel isabella isabelle isaiah ishaan ishita isla ismael israel itzayana ' +
  'itzel ivan ivy jabari jace jacinto jack jackson jacob jacqueline jada jaden jadyn jaime jake jakob ' +
  'jalen jamal james jamie jamila jamison jana janae jane janelle janessa janet janiya jared jasmine jason ' +
  'jasper javier jaxon jaxson jay jayden jayla jaylen jaylin jayson jazmin jean jeffrey jenna jennifer jeremiah ' +
  'jeremy jermaine jerome jesse jessica jesus ji jian jie jillian jimena jimmy jin joanna joaquin jocelyn ' +
  'joel joey johan john johnny jonah jonathan joon jordan jordyn jorge jose josefina joseph josephine joshua ' +
  'josiah josie journey joy juan juanita jude judith julia julian juliana julie juliet julio julius jun ' +
  'june justice justin kade kai kaia kaiden kailey kaitlyn kaito kalani kaleb kali kamari kamila kara ' +
  'kareem karen karim karina karla karter kasey kassandra kate katelyn katherine kathleen kathryn katie katya kavya ' +
  'kayden kayla kaylee keanu keegan keith kelly kelsey kendall kendra kenji kennedy kenneth kenta kenzie kevin ' +
  'khadija khaled khalil khanh kiara kimberly king kingston kira koa kobe kofi krish krishna kristen kwabena ' +
  'kwame kyla kyle kylie kyra kyung lachlan laila lainey lakshmi lamar lan lana lance landon laura ' +
  'lauren layal layla leah leen lei leila leilani leland lena leo leon leonardo leslie leticia levi ' +
  'lexi li liam lila liliana lillian lily lin lina lincoln linda lindsey ling linh lionel logan ' +
  'lola london long lorenzo louis luca lucas lucia lucy luis luka luke luna lupita lydia lyla ' +
  'mackenzie maddox madeline madelyn madison mae maggie mahina mahmoud mai makana makayla malachi malcolm malia malik ' +
  'mallory manuel mara marco marcus margaret maria mariah mariam mariama mariana marie mario marisela marisol marissa ' +
  'mark marley marquis martin marvin mary mason mateo matthew maurice max maximo maxwell maya mckenzie meera ' +
  'megan mei melanie melissa melody mercedes meredith mia micah michael michelle miguel mikayla mikhail mila milagros ' +
  'miles min ming minh mio miranda miriam mohamed mohammed molly monica morgan moses moussa muhammad mustafa ' +
  'my mya myles na nadia nam naomi nasir natalia natalie natasha nathan nathaniel nayeli neha nehemiah ' +
  'nevaeh ngoc nguyet nia niamh nicholas nicole nikhil nina nkechi noah noel noelani nolan nora norah ' +
  'nour nova oakley obinna octavio oisin oksana olga oliver olivia oluwaseun omar orion oscar ousmane owen ' +
  'padraig paige paisley paloma pamela paola parker patricia patrick paul paula payton pedro penelope peter peyton ' +
  'philip phoenix phuong ping piper pooja pranav precious presley preston priscilla priya qiang quang quentin quinn ' +
  'rachel rafael rahul raiden raj rajesh rami ramon randy rania raquel raul raven ravi ray rayan ' +
  'raymond reagan rebecca reem reese regina reid remy ren renee reuben rhys ricardo richard riku riley ' +
  'river robert roberto robin rocco rocio rodrigo rohan roman romeo ronald rosa rosalie rosario rose rowan ' +
  'ruby rudy rui russell ruth ryan ryder rylee saanvi sabrina sadie sakura salim salma salvador samantha ' +
  'samara sami samir samuel sandra sanjay santiago santino sara sarah sasha savannah sawyer scarlett sean sebastian ' +
  'selena seo serena sergei sergio seth seung shane shania shawn shelby shreya siddharth sienna sierra silas ' +
  'simon simone siobhan skylar sneha sofia soledad soo sophia sophie sora spencer stella stephanie stephen sterling ' +
  'steven summer sung suresh svetlana sydney sylvia tabitha talia tamara tanner tanvi tao tariq tatiana tatum ' +
  'taylor teagan terrance terrell tessa thanh thao thea theo theodore thi thomas thu thuy tiana tiffany ' +
  'timothy titus tobias tomas tony trang travis trent trevor trinity tristan troy tuan tucker tunde tuyet ' +
  'tyler tyrone tyson uriel valentina valeria valerie vanessa varun vera veronica vicente victor victoria vihaan vikram ' +
  'vincent violet vivian vladimir vy wade walker walter warren waylon wei wesley weston whitney william willow ' +
  'woo wyatt xavier xia xiao ximena xin xochitl yahir yamileth yan yang yara yaretzi yasmin yaw ' +
  'yeon yesenia ying yolanda yoon young youssef yu yui yuki yulia yun yusuf yuto yvette zachary ' +
  'zaid zainab zaire zane zara zariah zayden zeinab zhen zhi zion zoe zoey'
).split(' '));
// 1183 surnames
const NAME_LIST_LAST = new Set((
  'abbott abdullah abubakar acevedo acosta adams adeyemi adkins agarwal aguilar aguirre ahmadi ahmed ahn akana alexander ' +
  'alfaro ali allen allison alvarado alvarez andersen anderson andrade andrews anthony archer arellano arias armstrong arnold ' +
  'arroyo asante ashley atkins atkinson austin avalos avery avila ayala ayers aziz ba bailey baker baldwin ' +
  'ball ballard banerjee bangura banks barajas barber barker barnes barnett barr barrera barrett barron barry bartlett ' +
  'barton bass bates bauer bautista baxter bean beard beasley beck becker bell bello beltran bender benitez ' +
  'benjamin bennett benson bentley benton berg berger bernal bernard berry bhatt bianchi bishop black blackburn blackwell ' +
  'blair blake blanchard blankenship blevins boateng bond bonilla booker boone booth bose bowen bowers bowman boyd ' +
  'boyer boyle bradford bradley bradshaw brady brandt braun bravo brennan brewer bridges briggs brock brooks brown ' +
  'browning bruce bruno bryan bryant buchanan buck buckley bui bullock burch burgess burke burnett burns burton ' +
  'bush butler byrd cabrera cai cain calderon caldwell calhoun callahan camacho cameron campbell campos cannon cano ' +
  'cantrell cantu cao cardenas carey carlson carpenter carr carrillo carroll carson carter casey castaneda castillo castro ' +
  'cervantes chambers chan chandler chang chapman charles chase chatterjee chaudhary chavez chen cherry cho choi chopra ' +
  'christensen christian chung cisneros cisse clark clarke clay clayton clements cline cobb cochran coffey cohen cole ' +
  'coleman collier collins colombo colon combs compton conley conner conrad conteh conti contreras conway cook cooper ' +
  'copeland cordova corona correa cortes cortez costa cox craig crane crawford crosby cross cruz cuevas cummings ' +
  'cunningham curry curtis dalton dang daniel daniels das daugherty davenport david davidson davila davis dawson day ' +
  'dean decker dejesus delacruz delarosa deleon delgado deng dennis desai diallo diaz dickerson dickson dillon dinh ' +
  'dixon do dodson doherty dominguez donaldson dong donovan dorsey dougherty douglas doyle drake duarte dubois dudley ' +
  'duffy duke duncan dunlap dunn duong duran durham dyer eaton edwards elliott ellis ellison enriquez erickson ' +
  'eriksson escobar esparza espinosa espinoza esposito esquivel estes estrada evans everett eze farah farley farmer farrell ' +
  'faulkner felix feng ferguson fernandez fields figueroa finley fischer fisher fitzgerald fitzpatrick fleming fletcher flores flowers ' +
  'floyd flynn foley ford foster fowler fox francis franco frank franklin frazier frederick freeman friedman frost ' +
  'fry frye fuentes fuller gaines galindo gallagher gallegos gallo galvan gao garcia gardner garner garrett garrison ' +
  'garza gates gentry george ghosh gibbs gibson gilbert giles gill gillespie gilmore glass glenn glover golden ' +
  'gomez gonzales gonzalez goodman goodwin gordon gould graham grant graves gray greco green greene greer gregory ' +
  'griffin griffith grimes gross guerra guerrero guevara guo gupta gutierrez guzman ha haddad hahn hale haley ' +
  'hall hamilton hammond hampton han hancock hanna hansen hanson hardin harding hardy harmon harper harrell harrington ' +
  'harris harrison hart hartman harvey hassan hawkins hayashi hayden hayes haynes he heath hebert henderson hendricks ' +
  'hendrix henry hensley henson herman hernandez herrera herring hess hester hickman hicks higgins hill hines hinton ' +
  'ho hobbs hodge hodges hoffman hoffmann hogan holland holloway holmes holt hong hood hoover hopkins horn ' +
  'horne horton hosseini houston howard howe howell hu huang hubbard huber hudson huerta huff huffman hughes ' +
  'hull humphrey hunt hunter hurley hurst hussein hutchinson huynh hwang ibarra ibrahim ingram inoue ito ivanov ' +
  'iyer jackson jacobs jacobson james jang jaramillo jarvis jefferson jenkins jennings jensen jiang jimenez johansson johns ' +
  'johnson johnston jones jordan joseph joshi juarez jung kahale kahananui kamakana kamara kamau kane kang kapoor ' +
  'karimi kato kaur kavanagh kealoha keawe keita keith keller kelley kelly kemp kennedy kent kerr khan ' +
  'khoury kim kimura king kirby kirk klein kline knapp knight knox kobayashi koch kone koroma kowalczyk ' +
  'kowalski kramer krueger kumar kuznetsov kwon lam lamb lambert landry lane lang lara larsen larson laurent ' +
  'lawrence lawson le leach leal leblanc lee lefebvre leon leonard lester levy lewis li liang lim ' +
  'lin lindqvist lindsey little liu livingston lloyd logan long lopez love lowe lowery lozano lu lucas ' +
  'lucero lugo luna luo luu ly lynch lynn lyons ma macdonald macias mack madden maddox magana ' +
  'mahmoud mahoney mai maldonado malhotra malone mann manning mansour marin marino marks marquez marsh marshall martin ' +
  'martinez mason massey mata mathews mathis matsumoto matthews maxwell may mayer maynard mayo mays mbeki mcbride ' +
  'mccall mccann mccarthy mccarty mcclain mcclure mcconnell mccormick mccoy mccullough mcdaniel mcdonald mcdowell mcfarland mcgee mcgrath ' +
  'mcguire mcintosh mcintyre mckay mckee mckenzie mckinney mclaughlin mclean mcmahon mcmillan mcpherson meadows medina medrano mehta ' +
  'mejia melendez melton mendez mendoza menon mensah mercado merritt meyer meyers meza michael middleton miles miller ' +
  'mills miranda mitchell mohammadi molina monroe montes montgomery montoya moody moon moore mora morales moran moreau ' +
  'moreno morgan morozov morris morrison morrow morse morton moses mosley moss moyer mueller mukherjee mullen muller ' +
  'mullins munoz murillo murphy murray mwangi myers nair nakamura nakoa nash nasser nava navarro ndiaye neal ' +
  'nelson neumann newman newton ngo nguyen nichols nicholson nielsen nixon noble nolan norman norris norton novak ' +
  'novikov nowak nunez nwosu obi obrien ocallaghan ochoa oconnell oconnor odhiambo odom odonnell oh okafor okonkwo ' +
  'oliver olsen olson oneal oneil oneill orozco orr ortega ortiz osborne otieno owen owens owusu pace ' +
  'pacheco padilla page palacios palmer pan park parker parks parra parrish parsons patel patrick patterson patton ' +
  'paul payne pearson peck pedersen pena peng pennington peralta perez perkins perry peters petersen peterson petrov ' +
  'pham phan phelps phillips pierce pillai pineda pittman pitts pollard ponce poole pope popov porter portillo ' +
  'potter potts powell powers pratt preston price prince proctor pruitt pugh quinn quintana quintero rahimi rahman ' +
  'ramirez ramos ramsey randall randolph rangel rao rasmussen ray raymond reddy reed reese reeves reid reilly ' +
  'reyes reyna reynolds rhodes ricci rice rich richard richards richardson richmond richter riley rios rivas rivera ' +
  'rivers roach robbins roberson roberts robertson robinson robles rocha rodgers rodriguez rogers rojas rollins roman romano ' +
  'romero rosales rosario rosas rose ross rossi roth rowe rowland roy rubio ruiz rush russell russo ' +
  'ryan said saito salas salazar saleh salgado salinas sampson sanchez sanders sandoval sanford santana santiago santos ' +
  'sasaki saunders savage sawyer schaefer schmidt schmitt schneider schroeder schultz schulz schwartz scott sellers seo serrano ' +
  'sexton shaffer shah shannon sharma sharp shaw shelton shepard shepherd sheppard sherman shields shimizu shin short ' +
  'sierra silva simmons simon simpson sims singh singleton skinner sloan smirnov smith snow snyder sokolov solis ' +
  'solomon song sosa soto sow sparks spears spence spencer stafford stanley stanton stark steele stein stephens ' +
  'stephenson stevens stevenson stewart stokes stone stout strickland strong stuart suarez sullivan summers sun sutton suzuki ' +
  'swanson sweeney takahashi tanaka tang tanner tapia tate taylor terrell terry thomas thompson thornton tian todd ' +
  'torres toure townsend tran traore travis trejo trevino trinh trujillo truong tucker turner tyler underwood valdez ' +
  'valencia valentine valenzuela vance vang vargas vasquez vaughan vaughn vazquez vega velasquez velazquez velez ventura verma ' +
  'villa villalobos villanueva villarreal villegas vincent vo volkov vu vuong wade wagner walker wall wallace waller ' +
  'walls walsh walter walters walton wang ward ware warner warren washington watanabe waters watkins watson watts ' +
  'weaver webb weber webster weeks weiss welch wells west wheeler whitaker white whitehead whitney wiggins wilcox ' +
  'wiley wilkerson wilkins wilkinson williams williamson willis wilson winters wise wisniewski wolf wolfe wong wood woodard ' +
  'woods woodward wright wu wyatt xiao xie xiong xu yamada yamamoto yang yates yoder yoon york ' +
  'yoshida young yu yuan yusuf zamora zavala zeng zhang zheng zhou zhu zimmerman zimmermann zuniga'
).split(' '));
// 360 names that are also common English words
const COMMON_WORD_NAMES = new Set((
  'ace amber an angel april archer art ash aspen august autumn baker bandit banks basil bay ' +
  'bear bell best bill birch bishop black blaze bliss blue bob bond bonnie booker boss brandy ' +
  'briar brook brooks brown buck bud buddy bush buster candy cannon carpenter carter case cash cedar ' +
  'champ chance chandler charity chase cherry chip church clay cliff cole colt cook cooper coral cosmo ' +
  'crew cross crystal daisy dale dash dawn day deacon dean deb deck destiny do don dot ' +
  'dove drake drew duke dusty earl early easter eve faith fancy fern field fields finch fisher ' +
  'fleet fletcher flora ford forest fowler fox frank free frost fuller gage gale gardener gem ginger ' +
  'glass glen glory gold goldie good grace grant gray green grey gross guy ha hale hall ' +
  'han happy harbor hardy harmony hart hawk hazel heath heather hill ho holly honey honor hope ' +
  'horn house hung hunt hunter iris ivy jack jade jasper jay jewel jolly journey joy joyful ' +
  'judge june juniper justice kang kind king kit knight knox lady lake lamb lane lark laurel ' +
  'le legend li liberty lily lin little long lord love lu lucky ma magnolia mai major ' +
  'march marigold mark marks marsh marshall mason max may meadows melody mercy merit merry miles miller ' +
  'mills misty moss mount my myrtle nam nash nick noble north nova oak olive opal pace ' +
  'page paige park parks pat patience pearl pebble peck penny pepper pierce pike piper plant pope ' +
  'poppy porter potter power precious price prince princess prudence rain rains ranger raven ray rebel reed ' +
  'reeves reign rhodes rice rich rider river rivers rob robin rock rocky rod rose rosie rowe ' +
  'ruby ruger rush rusty sable saffron sage sailor saint sandy sawyer scooter scout serenity sexton sharp ' +
  'shepard shepherd ship short silver sky small snow song sonny south spark sparkle sparrow spear spring ' +
  'star stark sterling steward stone storm story strong sue summer sunny sunshine sweet swift tang tank ' +
  'tanner taylor thorn tiger tom topaz trinity trixie true tucker turner unique vale velvet verity vine ' +
  'violet wade walker walls ward ware weaver wells west white wild wilder will willow winter wise ' +
  'wolf wood woods wren wynn young zen ziggy'
).split(' '));

// ===== 10-naming.js =====
// Safe names for tabs and files. New for the add-ons.

const TAB_NAME_MAX = 31;                          // Excel's limit; Google Sheets allows more
const TAB_NAME_BAD_RE = /[:\\/?*[\]]/g;           // not allowed in an Excel tab name
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
const OUTPUT_ID_CHARS = 24;                       // about 107 random bits

function hasLabelLike(text) {
  LABEL_LIKE_RE.lastIndex = 0;
  return LABEL_LIKE_RE.test(text);
}

/** Characters Excel refuses become "-", and the ends are tidied. */
function excelSafeName(name) {
  return displayForm(String(name).replace(CONTROL_RE, ' ').replace(TAB_NAME_BAD_RE, '-')).replace(/^[' ]+|[' ]+$/g, '');
}

function cutTo(text, max) {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--; // never cut a character in half
  return text.slice(0, end).trim().replace(/'+$/, '');
}

/** Replaces every known value in a short text with its label. */
function maskKnownValues(text, ctx) {
  let out = '';
  let pos = 0;
  let count = 0;
  findMatches(text, ctx.keyIndex, ctx.dict).forEach(function (m) {
    if (m.kind !== 'value') return;
    out += text.slice(pos, m.start) + classifyValueMatch(text, m).replacement;
    pos = m.end;
    count++;
  });
  return { text: out + text.slice(pos), count: count };
}

function hasFindings(text, ctx) {
  return inspectText(text, { type: 'keep', isData: false }, Object.assign({}, ctx, { isCsv: false })).length > 0;
}

/**
 * One safe tab name, before it is made unique: { name, status, reason }.
 *   kept      no likely PII and already valid
 *   adjusted  no likely PII; changed only to be valid
 *   masked    known values replaced with labels
 *   neutral   "Tab 3", because the name may still identify someone or can't be made valid
 */
function safeTabName(original, position, ctx, forceNeutral) {
  const raw = String(original == null ? '' : original);
  const neutral = function (reason) { return { name: 'Tab ' + position, status: 'neutral', reason: reason }; };
  if (forceNeutral) return neutral('You chose a neutral name.');
  const clean = excelSafeName(raw);
  if (clean === '') return neutral('The name has no usable characters.');
  if (hasLabelLike(raw) || hasLabelLike(clean)) return neutral('The name already looks like a placeholder label.');
  const masked = maskKnownValues(clean, ctx);
  // The untouched name is checked too, because changing characters could hide a phone number.
  const rawOther = inspectText(raw, { type: 'keep', isData: false }, ctx).some(function (f) { return f.kind !== 'original'; });
  if (rawOther || hasFindings(masked.text, ctx)) return neutral('The name may contain personal information.');
  if (masked.count) {
    if (masked.text.length > TAB_NAME_MAX) return neutral('The masked name is longer than Excel allows.');
    return { name: masked.text, status: 'masked', reason: 'Known values were replaced with their labels.' };
  }
  let name = cutTo(clean, TAB_NAME_MAX);
  if (name.toLowerCase() === 'history') name += ' tab'; // Excel reserves this name
  if (name === '' || hasFindings(name, ctx)) return neutral('The name can\'t be shortened safely.');
  if (name === raw) return { name: name, status: 'kept', reason: '' };
  return { name: name, status: 'adjusted', reason: 'Changed so the name also works in Excel.' };
}

/** A name not in `used` (ignoring capital letters), adding " (2)" and so on. Adds it to `used`. */
function uniqueName(name, used) {
  let out = name;
  for (let n = 2; used.has(out.normalize('NFC').toLowerCase()); n++) {
    const suffix = ' (' + n + ')';
    out = cutTo(name, TAB_NAME_MAX - suffix.length) + suffix;
  }
  used.add(out.normalize('NFC').toLowerCase());
  return out;
}

/**
 * Safe, unique names for every part, in order. Names that stay as they are get first choice.
 * Returns [{ partId, oldName, newName, status, reason }].
 */
function planTabNames(parts, ctx, neutralIds) {
  const forced = neutralIds || new Set();
  const used = new Set();
  const plan = parts.map(function (p, i) { return safeTabName(p.name, i + 1, ctx, forced.has(p.id)); });
  const names = new Array(plan.length);
  ['kept', 'adjusted', 'masked', 'neutral'].forEach(function (status) {
    plan.forEach(function (x, i) {
      if (x.status !== status) return;
      // Cutting a masked name to make room for " (2)" could change a label, so it goes neutral.
      if (status === 'masked' && used.has(x.name.toLowerCase()) && x.name.length + 5 > TAB_NAME_MAX) {
        x.name = 'Tab ' + (i + 1);
        x.status = 'renamed';
        x.reason = 'Another tab has the same masked name.';
      }
      names[i] = uniqueName(x.name, used);
    });
  });
  return parts.map(function (p, i) {
    const changed = names[i] !== plan[i].name;
    return {
      partId: p.id,
      oldName: p.name,
      newName: names[i],
      status: plan[i].status === 'renamed' ? 'neutral' : (plan[i].status === 'kept' && changed ? 'adjusted' : plan[i].status),
      reason: plan[i].reason || (changed ? 'Another tab has the same name.' : '')
    };
  });
}

/** Valid, unique names for restored tabs. These may hold real names again. */
function planRestoredNames(names) {
  const used = new Set();
  return names.map(function (n, i) {
    let name = cutTo(excelSafeName(n), TAB_NAME_MAX) || 'Tab ' + (i + 1);
    if (name.toLowerCase() === 'history') name += ' tab';
    return uniqueName(name, used);
  });
}

/**
 * A project label that is safe in a file name and in the readable part of a key file.
 * ctx (from maskContext) adds the project's known values. A label with likely PII is replaced
 * by a neutral one. Returns { label, changed, reason }.
 */
function checkProjectLabel(label, ctx) {
  const c = ctx || maskContext([]);
  const text = excelSafeName(label == null ? '' : label);
  const fallback = defaultProjectLabel();
  if (text === '' || sanitizeForFilename(text) === '') return { label: fallback, changed: true, reason: 'The project name was empty.' };
  if (hasLabelLike(text) || hasFindings(text, c) || hasFindings(String(label), c)) {
    return { label: fallback, changed: true, reason: 'The project name may contain personal information, so a neutral name is used.' };
  }
  const cut = cutTo(text, 60);
  if (hasFindings(cut, c)) return { label: fallback, changed: true, reason: 'The project name can\'t be shortened safely, so a neutral name is used.' };
  return { label: cut, changed: cut !== label, reason: cut !== label ? 'The project name was tidied so it works in file names.' : '' };
}

/** A random ID for one output file. It is separate from the project ID and reveals nothing. */
function makeOutputId() {
  let s = '';
  for (let i = 0; i < OUTPUT_ID_CHARS; i++) s += FILE_CODE_CHARS.charAt(randomInt(FILE_CODE_CHARS.length));
  return s;
}

/** The masked file's name, without an extension. Pass a label that went through checkProjectLabel. */
function maskedFileName(projectLabel, code, outputId) {
  return (sanitizeForFilename(projectLabel) || 'masked') + '_code-' + code + '_' + outputId + '_MASKED';
}

function restoredFileName(projectLabel, code) {
  return (sanitizeForFilename(projectLabel) || 'unmasked') + (code ? '_code-' + code : '') + '_RESTORED';
}

// ===== 11-mask.js =====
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

// ===== 12-unmask.js =====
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

// ===== 99-exports.js =====
// The public interface. See INTERFACE.md.

const PiiCore = {
  UserError: UserError,
  capabilities: function () { return { random: caps.random, encryption: caps.encryption }; },
  messages: {
    randomUnavailable: MSG_RANDOM_UNAVAILABLE, encryptionUnavailable: MSG_ENCRYPTION_UNAVAILABLE,
    unlockFailed: MSG_UNLOCK_FAILED, reviewReminder: MSG_REVIEW_REMINDER, aiInstructions: AI_INSTRUCTIONS
  },
  COLUMN_TYPES: COLUMN_TYPES,
  LOOK_REASON_TEXT: LOOK_REASON_TEXT,
  WARNING_KIND_TEXT: WARNING_KIND_TEXT,

  // Project keys
  makeProjectId: makeProjectId, isProjectId: isProjectId,
  checkNewPassphrase: checkNewPassphrase, parseKeyFile: parseKeyFile, unlockKey: unlockKey, loadKey: loadKey,
  buildNextKey: buildNextKey, verifySavedKey: verifySavedKey, keyDigest: keyDigest,
  labelsAddedSince: labelsAddedSince, keyFileName: keyFileName,

  // Tables
  detectHeaderRow: detectHeaderRow, suggestColumnType: suggestColumnType, columnLetter: columnLetter,

  // Masking and review
  parseExtraWords: parseExtraWords, parseKnownValues: parseKnownValues, freshLabelMemory: freshLabelMemory,
  preflight: preflight, maskSource: maskSource, reapplyFreeText: reapplyFreeText, fingerprintSource: fingerprintSource,
  expectedGrid: expectedGrid, verifyOutput: verifyOutput, recheckOutput: recheckOutput,
  maskContext: maskContext, checkStrings: checkStrings, downloadGate: downloadGate,

  // Names
  checkProjectLabel: checkProjectLabel, makeFileCode: makeFileCode, makeOutputId: makeOutputId,
  maskedFileName: maskedFileName, restoredFileName: restoredFileName,

  // Restoring
  scanForUnmask: scanForUnmask, keyMayNotMatch: keyMayNotMatch, buildUnmaskGroups: buildUnmaskGroups,
  describeUnmaskItem: describeUnmaskItem, applyUnmask: applyUnmask
};

if (typeof module === 'object' && module.exports) module.exports = PiiCore;
else root.PiiCore = PiiCore;
})(typeof globalThis !== 'undefined' ? globalThis : this);
