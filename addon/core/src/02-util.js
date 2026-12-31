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
