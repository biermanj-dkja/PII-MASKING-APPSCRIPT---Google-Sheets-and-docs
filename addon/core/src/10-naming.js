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
