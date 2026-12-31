/** Errors, hashing and small checks. */

/** An error whose message is safe to show to the user. */
function pmuError_(code, message, details) {
  var e = new Error(message);
  e.pmuCode = code;
  e.pmuDetails = details || null;
  return e;
}

function utf8Bytes_(text) {
  return Utilities.newBlob('').setDataFromString(text, 'UTF-8').getBytes();
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function randomHex_() {
  return Utilities.getUuid().replace(/-/g, '').toLowerCase();
}

/** Four characters without look-alikes. A visual cue only, never an identifier. */
function makeMatchingCode_() {
  var alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var hex = sha256Hex_(Utilities.getUuid() + Utilities.getUuid());
  var code = '';
  for (var i = 0; i < 4; i++) code += alphabet[parseInt(hex.substr(i * 8, 8), 16) % alphabet.length];
  return code;
}

function now_() { return new Date().toISOString(); }

function isHex_(v, length) {
  return typeof v === 'string' && v.length === length && /^[0-9a-f]+$/.test(v);
}
function isProjectId_(v) { return typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v); }
function isDigest_(v) { return isHex_(v, 64); }
function isFileId_(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{10,200}$/.test(v); }
function isWhole_(v, min) { return typeof v === 'number' && Math.floor(v) === v && v >= min && v <= 9007199254740991; }
function isIsoTime_(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return false;
  var d = new Date(v);
  return !isNaN(d.getTime()) && d.toISOString() === v;
}

function need_(condition, what) {
  if (!condition) throw pmuError_('bad-request', 'The add-on sent an incomplete or invalid request (' + what + '). Nothing was changed.');
}

/** True when obj is a plain object with exactly these fields. */
function hasExactly_(obj, fields) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  var keys = Object.keys(obj);
  return keys.length === fields.length && fields.every(function (f) { return Object.prototype.hasOwnProperty.call(obj, f); });
}

/** Makes a label safe as part of a file name. Drive allows more, but these files are also downloaded. */
function fileNamePart_(label) {
  var s = String(label).replace(/[\u0000-\u001f\\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, 60).join('') || 'project';
}

/** Cuts text to at most maxBytes of UTF-8, without splitting a character. */
function cutToBytes_(text, maxBytes) {
  var out = '', used = 0, chars = Array.from(String(text));
  for (var i = 0; i < chars.length; i++) {
    var n = utf8Bytes_(chars[i]).length;
    if (used + n > maxBytes) break;
    out += chars[i];
    used += n;
  }
  return out;
}
