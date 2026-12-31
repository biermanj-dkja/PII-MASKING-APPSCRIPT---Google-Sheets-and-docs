// The same random tables through the original functions and the core, with the same random numbers.
// Every output cell, key entry and leak-check finding must be identical.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadCore, loadOriginal, seededCrypto } = require('./helpers.js');

const FIRST = ['Joe', 'joe ', 'JOE', 'José', 'Jose', 'Zoë', 'Will', 'Mary-Kate', 'Lee', 'Grace', 'Ana', 'O’Neil', 'may'];
const LAST = ['Smith', 'SMITH', 'Smith-Jones', 'O\'Brien', 'Lee', 'García', 'Park', 'Young', 'Nguyen', 'de la Cruz'];
const NOTES = ['{f} is ok.', 'Will {f} {l} go? {l}, {f} may.', 'Call (555) 010-2234 or {e}', 'ID {i}; other@example.org', 'SSN 123-45-6789, not 000-12-3456',
  'Met Ms. Adaeze Whitfield at 42 Maple Street', 'DOB 3/14/2015 PIN 4471', 'In May {f} scored 88123', '{l}\'s bus 8820045', '', '  ', 'they {f}', '=1+1 {f}'];
const TYPES = ['keep', 'first', 'last', 'full', 'id', 'email', 'free', 'remove'];

function makeTable(next) {
  const pick = (list) => list[next() % list.length];
  const width = 2 + (next() % 6);
  const types = Array.from({ length: width }, () => pick(TYPES));
  const person = () => ({ f: pick(FIRST), l: pick(LAST), i: String(next() % 100000).padStart(6, '0') });
  const value = (type) => {
    const p = person();
    const e = p.i + '@school.example.edu';
    if (next() % 9 === 0) return '';
    if (type === 'first') return p.f;
    if (type === 'last') return p.l;
    if (type === 'full') return next() % 2 ? p.f + ' ' + p.l : p.l + ', ' + p.f + (next() % 4 ? '' : ' Jr.');
    if (type === 'id') return p.i;
    if (type === 'email') return e;
    return pick(NOTES).replace(/\{f\}/g, p.f).replace(/\{l\}/g, p.l).replace(/\{i\}/g, p.i).replace(/\{e\}/g, e);
  };
  const headers = types.map(() => pick(['Name', 'Notes', 'Phone', 'Joe Score', 'Ref', '', 'Parent']));
  const rows = Array.from({ length: 1 + (next() % 25) }, () => types.map(value));
  const everywhere = next() % 3 ? [] : [{ type: 'last', text: 'Whitfield' }, { type: 'first', text: 'Joe' }];
  return { headers, rows, types, options: { emailDomain: 'masked.example', everywhere, extraWords: next() % 2 ? [{ type: 'other', text: 'Maple Street' }] : [], isCsv: next() % 2 === 0 } };
}

test('300 random tables give the same output, key and findings as the original app', async () => {
  let findings = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const rng = seededCrypto(seed * 7919);
    const next = () => rng.getRandomValues(new Uint32Array(1))[0] >>> 3;
    const t = makeTable(next);
    const original = loaded(seed, true);
    const core = loaded(seed, false);
    const a = await original.maskStructured({ headers: t.headers, rows: t.rows, width: t.headers.length, droppedAbove: 0, droppedRows: [] }, t.types, t.options);
    const b = await core.internals.maskChecked({ parts: [{ id: 0, name: '', kind: 'table', headerIndex: 0, rows: [t.headers].concat(t.rows), columnTypes: t.types }] }, t.options, () => {});
    const p = b.parts[0];
    const plain = (x) => JSON.parse(JSON.stringify(x));
    const finding = (g) => ({ kind: g.kind, value: g.value, type: g.type, col: g.outCol, count: g.count, places: g.places.map((x) => [x.row, x.fileRow, x.before, x.match, x.after]) });
    const warning = (w) => ({ col: w.outCol, headerValues: w.headerValues, kinds: w.kinds.map((k) => [k.kind, k.count, k.detail, k.examples.map((x) => [x.row, x.fileRow, x.before, x.match, x.after])]) });
    const view = (r, header, rows) => plain({ header, rows, entries: r.entries, groups: r.mergeGroups, blockers: r.leak.blockers.map(finding), warnings: r.leak.warnings.map(warning) });
    findings += b.leak.blockerCount + b.leak.warningCount;
    assert.deepStrictEqual(view(b, p.outHeader, p.outRows), view(a, a.outHeader, a.outRows), 'table ' + seed);
  }
  assert.ok(findings > 1000, 'The tables are too easy: only ' + findings + ' findings');
});

// One copy of each side, with its random numbers restarted for every table.
const shared = { a: null, b: null, rng: null };
function loaded(seed, original) {
  const box = { subtle: crypto.subtle, getRandomValues: (x) => box.now.getRandomValues(x) };
  const key = original ? 'a' : 'b';
  if (!shared[key]) shared[key] = { box, api: original ? loadOriginal(['maskStructured'], box) : loadCore(box) };
  shared[key].box.now = seededCrypto(seed);
  return shared[key].api;
}
