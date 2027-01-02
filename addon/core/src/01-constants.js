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
