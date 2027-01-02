// Test helpers: loads the core with its internal names, and the original app without a page.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const build = require('../build.js');

const ORIGINAL = path.join(__dirname, '..', '..', '..', 'original-app');
const INTERNALS = ('displayForm normalizeValue isBlank sanitizeForFilename fileCodeOf withoutFileCode randomInt randomBytes shuffle makeLabel ' +
  'labelNumber LABEL_TYPES DEFAULT_EMAIL_DOMAIN splitFullName KeyBuilder canonicalOf matchKey foldKey atomsOf ValueDictionary findMatches ' +
  'findLabelMatches classifyValueMatch runLeakCheck leakContext inspectText formatLiterals neutralizeFormula validateKeyEntries buildKeyIndex ' +
  'checkKeyGrowth base64FromBytes bytesFromStrictBase64 cryptoStats caps NAME_LIST_FIRST NAME_LIST_LAST COMMON_WORD_NAMES nameListKey ' +
  'excelSafeName planTabNames planRestoredNames isPossibleSsn KDF_ITERATIONS SALT_BYTES IV_BYTES detectCapabilities maskChecked').split(' ');

/** A fresh copy of the core, with PiiCore.internals. */
function loadCore(cryptoObject) {
  const module = { exports: {} };
  new Function('module', 'crypto', build().internals(INTERNALS))(module, cryptoObject || crypto);
  return module.exports;
}

const originalSource = () => fs.readFileSync(path.join(ORIGINAL, 'app.js'), 'utf8');

/** The original app's own functions, run without a page. `names` are the ones to return. */
function loadOriginal(names, cryptoObject) {
  const src = originalSource();
  const end = src.lastIndexOf('})();');
  const node = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : node), apply: () => node, set: () => true });
  const window = { crypto: cryptoObject || crypto, isSecureContext: true, addEventListener() {} };
  const context = vm.createContext({
    window, crypto: window.crypto, document: { readyState: 'loading', addEventListener() {}, getElementById: () => node },
    TextEncoder, TextDecoder, setTimeout, Blob, btoa, atob, console
  });
  vm.runInContext(src.slice(0, end) + '\ncaps.random = caps.encryption = true;\nwindow.out = { ' + names.join(', ') + ' };\n' + src.slice(end), context);
  return window.out;
}

/** The lines of the original app from the first line containing `from` up to the first later line containing `to`. */
function originalSlice(from, to) {
  const lines = originalSource().split('\n');
  const a = lines.findIndex((l) => l.includes(from));
  const b = lines.findIndex((l, i) => i > a && l.includes(to));
  if (a < 0 || b < 0) throw new Error('Not found in the original app: ' + (a < 0 ? from : to));
  return lines.slice(a, b).join('\n');
}

/** A repeatable stand-in for crypto.getRandomValues, for comparisons only. */
function seededCrypto(seed) {
  let x = seed >>> 0 || 1;
  return {
    subtle: crypto.subtle,
    getRandomValues(arr) {
      for (let i = 0; i < arr.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; arr[i] = x; }
      return arr;
    }
  };
}

const table = (id, name, rows, columnTypes, more) => Object.assign({ id, name, kind: 'table', headerIndex: 0, rows, columnTypes }, more);
const text = (id, name, lines, more) => Object.assign({ id, name, kind: 'text', blocks: lines.map((t, i) => ({ id: i, text: t })) }, more);

module.exports = { loadCore, loadOriginal, originalSource, originalSlice, seededCrypto, table, text, ORIGINAL };
