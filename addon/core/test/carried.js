// Runs the browser app's own self-tests, unchanged, with its logic replaced by the core.
//
// original-app/app.js is loaded in a simulated page (jsdom). Before its self-test runs, each of its
// matching, masking, leak-check, key and restore functions is replaced by the one in the core. So
// these are the original checks, driven through the original page, testing the new code.
// This shows that the rules carried over. It says nothing about Google Sheets, Docs or Apps Script.
//
//   node test/carried.js [--original] [part/of]     --original keeps the app's own functions
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { loadCore, originalSource, ORIGINAL } = require('./helpers.js');

const SAME_NAME = ('displayForm normalizeValue isBlank splitFullName detectHeaderRow suggestColumnType KeyBuilder canonicalOf labelNumber makeLabel ' +
  'randomBytes randomInt shuffle matchKey foldKey atomsOf ValueDictionary findMatches findLabelMatches classifyValueMatch neutralizeFormula ' +
  'validateKeyEntries buildKeyIndex base64FromBytes bytesFromStrictBase64 nameListKey isPossibleSsn UserError').split(' ');

function swap(o, PiiCore) {
  const I = PiiCore.internals;
  // One switch for "this browser can't do that", so the app's simulations reach the core.
  ['random', 'encryption'].forEach((k) => Object.defineProperty(I.caps, k, { get: () => o.caps[k], set: (v) => { o.caps[k] = v; } }));
  const withMessage = (fn) => async (...a) => {
    try { return await fn(...a); } catch (e) {
      if (e.message === PiiCore.messages.encryptionUnavailable) throw new PiiCore.UserError(o.MSG_ENCRYPTION_UNAVAILABLE); // reworded for the add-ons
      throw e;
    }
  };
  const cell = (part) => part.parts ? part.parts[0] : part;
  const flat = (whole, table, options) => {
    const p = cell(whole);
    return Object.assign({}, whole, {
      whole, free: Object.assign({ columns: p.outTypes.map((t, k) => (t === 'free' ? k : -1)).filter((k) => k >= 0) }, whole.free),
      outHeader: p.outHeader, outRows: p.outRows, outTypes: p.outTypes, outInputCols: p.outInputCols, droppedAbove: table.droppedAbove,
      stats: Object.assign(whole.stats, { maskedColumns: p.maskedColumns, removedColumns: p.removedColumns, droppedAbove: table.droppedAbove, extraWords: (options.extraWords || []).length })
    });
  };
  const fns = {};
  SAME_NAME.forEach((n) => { fns[n] = I[n] || PiiCore[n]; });
  Object.assign(fns, {
    parseExtraWords: PiiCore.parseExtraWords, freshLabelMemory: PiiCore.freshLabelMemory, keyMayNotMatch: PiiCore.keyMayNotMatch,
    buildUnmaskGroups: PiiCore.buildUnmaskGroups, parseKeyFile: PiiCore.parseKeyFile,
    unlockKey: withMessage(PiiCore.unlockKey), loadKeyText: withMessage(PiiCore.loadKey),
    checkNewPassphrase: (a, b) => { const r = PiiCore.checkNewPassphrase(a, b); return { ok: r.ok, error: r.error, spaceHint: !!r.spaceHint }; },
    maskStructured: async (table, types, options, progress) => {
      const opts = options || {};
      const above = table.droppedRows || [];
      const filler = Array.from({ length: table.droppedAbove }, (_, i) => above[i] || []);
      o.requireSecureRandom();
      // The page runs its own checks first, as maskSource does with preflight.
      const whole = await I.maskChecked({ parts: [{
        id: 0, name: '', kind: 'table', headerIndex: table.droppedAbove, rows: filler.concat([table.headers], table.rows), columnTypes: Array.from(types)
      }] }, Object.assign({}, opts, { reuseEntries: opts.reuseEntries || [] }), progress || (() => {}));
      return flat(whole, table, opts);
    },
    leakContext: (r) => I.leakContext(r.whole),
    runLeakCheck: I.runLeakCheck,
    reapplyFreeText: async (r, progress) => {
      await PiiCore.reapplyFreeText(r.whole, progress);
      return Object.assign(r, { leak: r.whole.leak, exempt: r.whole.exempt });
    },
    findLabelLikeText: async (table, types, limit) => {
      const kept = Array.from(types).map((t) => (t === 'remove' ? 'remove' : 'keep'));
      const pre = await PiiCore.preflight({ parts: [{ id: 0, name: '', kind: 'table', headerIndex: 0, rows: [table.headers].concat(table.rows), columnTypes: kept }] });
      const stop = pre.stops.find((s) => s.kind === 'label-like');
      const textAt = (p) => (p.row < 0 ? table.headers[p.col] : table.rows[p.row][p.col]);
      return { total: stop ? stop.count : 0, places: stop ? stop.places.slice(0, limit).map((p) => {
        const start = textAt(p).indexOf(p.match);
        return { r: p.row, c: p.col, text: textAt(p), start, end: start + p.match.length };
      }) : [] };
    },
    scanForUnmask: async (rows, index, progress) => {
      const scan = await PiiCore.scanForUnmask([{ id: 0, name: '', rows }], index, progress);
      return Object.assign(scan, { rows, mode: 'csv', lineStarts: null });
    },
    applyUnmask: async (scan, options, progress) => {
      const r = await PiiCore.applyUnmask(scan, options, progress);
      return { rows: r.parts[0].rows, stats: r.stats };
    }
  });
  o.replace(fns);
  return Object.keys(fns);
}

function openPage(PiiCore) {
  const html = fs.readFileSync(path.join(ORIGINAL, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const w = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://localhost/' }).window;
  Object.defineProperty(w, 'crypto', { value: crypto });
  Object.assign(w, { isSecureContext: true, TextEncoder, TextDecoder, Blob, File, Uint8Array, ArrayBuffer });
  w.Element.prototype.scrollIntoView = () => {};
  w.URL.createObjectURL = () => 'blob:test';
  w.URL.revokeObjectURL = () => {};
  // jsdom has no DataTransfer or DragEvent, and its file inputs only accept its own FileList.
  w.DataTransfer = class { constructor() { this.files = []; this.items = { add: (f) => this.files.push(f) }; this.types = ['Files']; } };
  w.DragEvent = class extends w.Event { constructor(type, init) { super(type, init); this.dataTransfer = init && init.dataTransfer; } };
  Object.defineProperty(w.HTMLInputElement.prototype, 'files', { get() { return this.testFiles || []; }, set(v) { this.testFiles = v; } });
  w.eval(fs.readFileSync(path.join(ORIGINAL, 'xlsx.full.min.js'), 'utf8'));
  const src = originalSource();
  const end = src.lastIndexOf('})();');
  const names = PiiCore ? Object.keys(swapNames(PiiCore)) : [];
  w.eval(src.slice(0, end) + '\nwindow.app = { SELF_TESTS, runSelfTests, caps, requireSecureRandom, MSG_ENCRYPTION_UNAVAILABLE, replace: function (f) { ' +
    names.map((n) => n + ' = f.' + n + ';').join(' ') + ' } };\n' + src.slice(end));
  if (PiiCore) swap(w.app, PiiCore);
  return w;
}

/** The names swap() replaces, found by a dry run. */
function swapNames(PiiCore) {
  const found = {};
  const copy = Object.assign({}, PiiCore, { internals: Object.assign({}, PiiCore.internals, { caps: {} }) });
  swap({ caps: {}, replace: (f) => Object.assign(found, f) }, copy);
  return found;
}

async function run(options) {
  const w = openPage(options.original ? null : loadCore());
  await new Promise((r) => setTimeout(r, 20));
  const all = w.app.SELF_TESTS.slice();
  const [part, of] = options.part || [0, 1];
  const mine = all.filter((t, i) => i % of === part);
  w.app.SELF_TESTS.splice(0, all.length, ...mine);
  await w.app.runSelfTests();
  const results = Array.from(w.document.querySelectorAll('#selftest-results > li')).map((li) => ({
    status: li.querySelector('.st-badge').textContent, text: li.textContent.replace(/^(PASS|FAIL|SKIPPED)/, '')
  }));
  w.close();
  return { total: mine.length, results };
}

module.exports = { run };

if (require.main === module) {
  const part = (process.argv.find((a) => /^\d+\/\d+$/.test(a)) || '1/1').split('/').map(Number);
  run({ original: process.argv.includes('--original'), part: [part[0] - 1, part[1]] }).then((r) => {
    const failed = r.results.filter((x) => x.status !== 'PASS');
    failed.forEach((x) => console.log(x.status + ' ' + x.text));
    console.log(JSON.stringify({ total: r.total, passed: r.results.length - failed.length, failed: failed.length }));
    process.exit(failed.length ? 1 : 0);
  });
}
