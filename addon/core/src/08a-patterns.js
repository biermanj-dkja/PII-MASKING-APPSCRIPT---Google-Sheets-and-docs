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
