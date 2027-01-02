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
