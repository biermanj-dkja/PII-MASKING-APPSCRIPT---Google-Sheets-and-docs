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
