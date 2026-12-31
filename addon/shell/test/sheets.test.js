'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeGoogle, FakeSheets, serverContext } = require('./sheets-world');
const { shown } = require('./fake-sheets');
const flow = require('../shared/panel/flow.js');
const core = require('../../core/dist/pii-core.js');
global.PmuFlow = flow;
global.XLSX = require('../sheets/panel/vendor/xlsx.full.min.js');
const S = global.PmuSheets = require('../sheets/panel/10-data.js');
const X = require('../sheets/panel/20-xlsx.js');

const ANN = 'ann@school.example', BEN = 'ben@school.example', PASS = 'made-up words for tests';
const DATE = { type: 'DATE', pattern: 'yyyy-mm-dd' };

function world() { const g = new FakeGoogle(); return { g, s: new FakeSheets(g) }; }
function open(w, book, user, picked) {
  const ctx = serverContext(w.g, w.s, book, user || ANN), copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  if (picked !== false) w.g.files.get(book.file.id).seenBy.add(user || ANN);
  const ask = (fn) => async (method, args) => {
    flow.safeToSend(args, [PASS]);
    const r = copy(ctx[fn](method, copy(args || {})));
    if (r.ok) return r.value;
    throw flow.PmuError(r.error.code, r.error.message, r.error.details);
  };
  return { call: ask('pmuCall'), host: ask('pmuHost') };
}

/** Reads, chooses the suggested types (or `types` by tab name) and masks. */
async function review(a, options) {
  const o = options || {}, file = await S.readFile(a.host, await a.host('inspectSpreadsheet', {})), choices = {};
  file.tabs.forEach((t) => { choices[t.id] = Object.assign(S.suggestChoices(core, t), (o.choices || {})[t.name]); });
  const mask = () => core.maskSource(S.buildSource(core, file, choices), Object.assign({ knownValues: S.hiddenValues(file, choices) }, o.mask));
  let result = await mask();
  // Like a user pressing "Mask it everywhere" until no blocker is left.
  for (const everywhere = []; o.fix && result.leak.blockers.length;) {
    result.leak.blockers.forEach((x) => everywhere.push({ type: x.type, text: x.value }));
    assert.ok(everywhere.length < 20);
    o.mask = Object.assign({}, o.mask, { everywhere });
    result = await mask();
  }
  return { file, choices, result, prints: await S.fingerprint(core, file) };
}
async function save(a, r, options) {
  const o = options || {}, project = o.project || null;
  const built = o.built !== undefined ? o.built : await core.buildNextKey(project ? { previous: project.keyText, entries: r.result.entries, passphrase: PASS } : { projectLabel: 'fall-roster', entries: r.result.entries, passphrase: PASS });
  let written;
  const out = {
    write: async (f) => { written = await S.writeFile(a.host, f.fileId, S.planMasked(core, r.file, r.result)); if (o.afterWrite) o.afterWrite(f.fileId); },
    verify: async (f) => { await S.verifyMasked(core, a.host, f.fileId, r.result, written); await S.requireUnchanged(core, a.host, r.prints); }
  };
  const done = o.run ? await flow.continueRun(Object.assign({ call: a.call, host: a.host }, out), o.run)
    : await flow.saveOutput(Object.assign({ call: a.call, host: a.host, core, passphrase: PASS, project, built }, out));
  return Object.assign({ written, built }, done);
}
const code = async (p) => { try { await p; return 'no error'; } catch (e) { return e.pmuCode || (e.stops ? e.stops.map((s) => s.kind).join() : 'threw: ' + e.message); } };
const text = (w, id) => w.s.book(id).tabs.map((t) => { const [r, c] = t.extent(); return Array.from({ length: r }, (_, i) => Array.from({ length: c }, (_, j) => shown(t.cell(i, j), w.s.book(id)))); });
/** Every byte of text in an .xlsx, unzipped. */
const insides = (bytes) => { const z = XLSX.CFB.read(new Uint8Array(bytes), { type: 'array' }); return z.FileIndex.map((f) => f.name + ' ' + Buffer.from(f.content || []).toString('utf8')).join('\n'); };

const PLANTED = ['Zelda', 'Quimby', 'Ottoline', 'Marchbanks', 'Thaddeus', 'Wigglesworth', 'zq77412', '00123', 'zelda.q', 'ottoline.m', 'thad.w', 'secretnote', 'secretlink', 'pickme'];
function planted(w) {
  const b = w.s.original(ANN, 'Zelda Quimby plan');
  b.addTab('Students', [
    ['School report for Zelda Quimby'],
    ['Student ID', 'First Name', 'Last Name', 'Score', 'Tested', 'Passed', 'Comments', 'Counselor'],
    ['00123', 'Zelda', 'Quimby', { v: 3.14159, format: { type: 'NUMBER', pattern: '0.00' } }, { v: 45292, format: DATE }, true, 'Zelda met Ottoline.', { v: 'Thaddeus Wigglesworth', chips: [{ chip: { personProperties: { email: 'thad.w@school.example' } } }] }],
    ['zq77412', 'Ottoline', 'Marchbanks', { v: 7, formula: '=IF(A4="zq77412",7,0)' }, { v: 45293, format: DATE }, false, { v: '=SUM(1)', note: 'secretnote about Zelda' }, { v: 'office', link: 'https://example.com/secretlink/Zelda' }]
  ]).hiddenColumns.add(2);
  b.tabs[0].cell(3, 3).rule = 'ONE_OF_LIST';
  const h = b.addTab('Zelda notes', [['Item', 'Notes'], ['1/2', 'Email zelda.q@school.example or thad.w@school.example'], ['0042', 'Quimby, Zelda did well'], ['x', { v: 'write', link: 'mailto:ottoline.m@school.example' }]]);
  h.hidden = true; h.hiddenRows.add(2); h.filteredRows.add(3);
  b.addTab('Empty');
  return b;
}
const TYPES = { Students: { types: ['id', 'first', 'last', 'keep', 'keep', 'keep', 'free', 'free'] } };

test('the open file must be picked once, and a colleague\'s file stays out of reach', async () => {
  const w = world(), b = planted(w), a = open(w, b, ANN, false);
  assert.equal((await a.host('inspectSpreadsheet', {})).canRead, false);
  await a.host('showThisFilePicker');
  const about = await a.host('inspectSpreadsheet', {});
  assert.equal(about.canRead, true);
  assert.deepEqual(about.tabs.map((t) => [t.name, t.hidden]), [['Students', false], ['Zelda notes', true], ['Empty', false]]);
  const other = open(w, w.s.original(BEN, 'x'), BEN);
  assert.equal(await code(other.host('inspectSpreadsheet', { fileId: b.file.id })), 'no-access');
});

test('planted PII reaches neither the masked file nor the download; values, order and hidden tabs survive', async () => {
  const w = world(), b = planted(w), a = open(w, b);
  const before = JSON.stringify(b.tabs.map((t) => [t.title, [...t.cells]]));
  const r = await review(a, { choices: TYPES, fix: true });
  assert.deepEqual(r.result.leak.blockers, []);
  assert.equal(r.file.tabs[1].hiddenRows, 1); assert.equal(r.file.tabs[1].filteredRows, 1); assert.deepEqual(r.file.tabs[0].hiddenColumns, [2]);
  assert.ok(S.leftOut(r.file.tabs[0]).join().includes('1 note'));
  const done = await save(a, r);
  assert.equal(done.step, 'complete');

  const m = w.s.book(done.maskedFileId), raw = JSON.stringify([m.file.name, m.tabs.map((t) => [t.title, [...t.cells]])]);
  PLANTED.forEach((p) => assert.ok(!raw.toLowerCase().includes(p.toLowerCase()), p));
  assert.deepEqual(m.tabs.map((t) => t.hidden), [false, true, false]);
  assert.match(m.tabs[1].title, /^First-\d+ notes$|^Tab 2$/);
  assert.equal(m.tabs[0].cell(1, 3).v, 3.14159); assert.equal(shown(m.tabs[0].cell(1, 3), m), '3.14');
  assert.equal(m.tabs[0].cell(1, 4).v, 45292); assert.deepEqual(m.tabs[0].cell(1, 4).format, DATE); assert.equal(m.tabs[0].cell(1, 5).v, true);
  assert.equal(m.tabs[0].cell(2, 6).v, '=SUM(1)'); assert.equal(m.tabs[1].cell(1, 0).v, '1/2'); assert.equal(m.tabs[1].cell(2, 0).v, '0042');
  for (const t of m.tabs) for (const x of t.cells.values()) assert.ok(!x.note && !x.formula && !x.chips && !x.link && !x.rule);

  const now = await S.readOutput(a.host, done.maskedFileId), x = X.build(now.tabs), inside = insides(x.bytes);
  PLANTED.concat(done.projectId).forEach((p) => assert.ok(!inside.toLowerCase().includes(p.toLowerCase()), 'xlsx: ' + p));
  const back = X.read(x.bytes);
  assert.deepEqual(back.tabs.map((t) => [t.name, t.hidden, t.text, t.values]), now.tabs.map((t) => [t.name, t.hidden, t.text, t.values]));
  assert.ok(!/<f>/.test(inside));

  // The only change to the original is its key tab, which is then left out.
  assert.equal(JSON.stringify(b.tabs.slice(0, 3).map((t) => [t.title, [...t.cells]])), before);
  assert.equal(b.tabs.length, 4);
  const again = await S.readFile(a.host, await a.host('inspectSpreadsheet', {}));
  assert.equal(again.tabs.length, 3);
  assert.deepEqual(S.changedTabs(r.prints, await S.fingerprint(core, again)), []);
});

test('a person chip in a kept column is a blocker, and masking it everywhere fixes it', async () => {
  const w = world(), b = planted(w), a = open(w, b), kept = { Students: { types: ['id', 'first', 'last', 'keep', 'keep', 'keep', 'free', 'keep'] } };
  const r = await review(a, { choices: kept });
  assert.equal(S.suggestChoices(core, r.file.tabs[0]).types[7], 'full');
  assert.ok(r.result.leak.blockers.some((x) => x.value === 'Thaddeus'));
  const fixed = await review(a, { choices: kept, fix: true });
  assert.deepEqual(fixed.result.leak.blockers, []);
});

test('tabs and cells that cannot be checked stop the whole run by name', async () => {
  for (const [type, want] of [['OBJECT', /chart-only/], ['DATASOURCE', /outside data/], ['NEW_KIND', /cannot check/]]) {
    const w = world(), b = planted(w); b.addTab('Odd one').type = type;
    const a = open(w, b), about = await a.host('inspectSpreadsheet', {});
    await assert.rejects(S.readFile(a.host, about), (e) => /Odd one/.test(e.message) && want.test(e.message));
  }
  const connected = world(), cb = planted(connected); cb.tabs[1].sources = 1;
  assert.match((await open(connected, cb).host('inspectSpreadsheet', {})).tabs[1].problem, /outside data/);
  const cases = { image: { image: true }, formula: { v: '', formula: '=IMAGE("https://x.example/zelda.png")' }, error: { error: '#N/A' }, loading: { loading: true }, short: { v: 123456789012, format: { type: 'SCIENTIFIC', pattern: '0.00E+00' } } };
  const kinds = { image: 'part', formula: 'part', error: 'cell-error', loading: 'cell-loading', short: 'shortened-number' };
  for (const [name, x] of Object.entries(cases)) {
    const w = world(), b = planted(w); b.tabs[0].set(3, 0, x);
    assert.equal(await code(review(open(w, b), { choices: TYPES, fix: true })), kinds[name], name);
    const removed = { Students: { types: ['remove'].concat(TYPES.Students.types.slice(1)) } };
    assert.equal(await code(review(open(w, b), { choices: removed })), 'no error', name + ' in a removed column');
  }
});

test('words in a number format and values a format hides are blockers, fixed by saving the shown text', async () => {
  const w = world(), b = w.s.original(ANN, 'x');
  b.addTab('T', [['First Name', 'Points', 'Other'], ['Zelda', { v: 5, format: { type: 'NUMBER', pattern: '0" Zelda"' } }, { v: 'Quimby', format: { type: 'TEXT', pattern: ';;;' } }]]);
  const a = open(w, b), r = await review(a);
  assert.deepEqual(r.result.leak.blockers.map((x) => x.kind).sort(), ['format', 'hidden-value', 'original']);
  r.choices[1].asText.push(1, 2);
  r.result = await core.maskSource(S.buildSource(core, r.file, r.choices), { everywhere: [{ type: 'first', text: 'Zelda' }] });
  assert.deepEqual(r.result.leak.blockers, []);
  const done = await save(a, r);
  assert.deepEqual(text(w, done.maskedFileId), [[['First Name', 'Points', 'Other'], ['First-1', '5 First-1']].map((x) => x.concat(Array(3 - x.length).fill('')))]);
  assert.ok(!JSON.stringify([...w.s.book(done.maskedFileId).tabs[0].cells]).includes('Quimby'));
});

test('a number that looks different in the new file is saved as the reviewed text', async () => {
  const w = world(), b = w.s.original(ANN, 'x');
  b.addTab('T', [['First Name', 'Pay'], ['Zelda', { v: 12, format: { type: 'CURRENCY', pattern: 'odd' } }]]);
  b.oddFormats = { odd: '12 kr' };
  const a = open(w, b), done = await save(a, await review(a));
  assert.equal(done.written.savedAsText, 1);
  assert.equal(w.s.book(done.maskedFileId).tabs[0].cell(1, 1).v, '12 kr');
});

test('any change to the original after review is noticed and named', async () => {
  const changes = {
    text: (b) => b.tabs[0].set(2, 6, { v: 'new' }), format: (b) => { b.tabs[0].cell(2, 3).format = { type: 'NUMBER', pattern: '0.000' }; }, name: (b) => { b.tabs[0].title = 'Other'; },
    hidden: (b) => { b.tabs[0].hidden = true; }, chip: (b) => { b.tabs[0].cell(2, 7).chips[0].chip.personProperties.email = 'new@school.example'; }, added: (b) => b.addTab('More', [['x']])
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = world(), b = planted(w), a = open(w, b), r = await review(a, { choices: TYPES, fix: true });
    change(b);
    const now = await S.readFile(a.host, await a.host('inspectSpreadsheet', {}));
    assert.deepEqual(S.changedTabs(r.prints, await S.fingerprint(core, now)), [name === 'added' ? 'the list of tabs' : '"Students"'], name);
  }
});

test('a change to the original while the masked file is written leaves the run unfinished', async () => {
  const w = world(), b = planted(w), a = open(w, b), r = await review(a, { choices: TYPES, fix: true });
  await assert.rejects(save(a, r, { afterWrite: () => b.tabs[0].set(2, 6, { v: 'edited meanwhile' }) }), (e) => e.pmuCode === 'changed' && /"Students"/.test(e.message));
  assert.equal((await a.host('readKeyRecord')).record, null);
  assert.equal((await a.call('findUnfinishedRun')).step, 'file-created');
});

test('stopped at every request while saving, a run is never complete, and finishing it gives a right copy', async () => {
  for (let stop = 1; ; stop++) {
    const w = world(), b = planted(w), a = open(w, b), r = await review(a, { choices: TYPES, fix: true });
    let n = 0;
    w.s.hook = () => (++n >= stop ? 400 : null);
    const failed = await code(save(a, r));
    w.s.hook = null;
    if (failed === 'no error') { assert.ok(stop > 10); break; }
    const run = await a.call('findUnfinishedRun');
    assert.ok(['key-saved', 'file-created', 'file-verified'].includes(run.step), run.step);
    assert.equal((await a.host('readKeyRecord')).record, null);
    const done = await save(a, r, { run, built: null });
    assert.equal(done.step, 'complete');
    assert.equal((await S.readOutput(a.host, done.maskedFileId)).tabs.length, 3);
    assert.equal([...w.g.files.values()].filter((f) => /_MASKED$/.test(f.name) && !f.trashed).length, 1);
  }
});

test('a masked file that differs from the review, or gained anything, does not pass', async () => {
  const changes = {
    cell: (m) => m.tabs[0].set(1, 1, { v: 'Zelda' }), note: (m) => { m.tabs[0].cell(1, 1).note = 'x'; }, chart: (m) => { m.tabs[0].charts = 1; },
    link: (m) => { m.tabs[0].cell(1, 1).link = 'https://example.com/zelda'; }, name: (m) => { m.tabs[0].title = 'Zelda'; }, shown: (m) => { m.tabs[1].hidden = false; }
  };
  for (const [name, change] of Object.entries(changes)) {
    const w = world(), a = open(w, planted(w)), r = await review(a, { choices: TYPES, fix: true });
    assert.equal(await code(save(a, r, { afterWrite: (id) => change(w.s.book(id)) })), 'verify-failed', name);
    assert.equal((await a.host('readKeyRecord')).record, null);
  }
});

test('nothing can be written to the open file or to a file that is not new and empty', async () => {
  const w = world(), b = planted(w), a = open(w, b);
  const tabs = [{ name: 'T', hidden: false, rowCount: 1, columnCount: 1 }];
  assert.equal(await code(a.host('makeTabs', { fileId: b.file.id, tabs })), 'bad-request');
  assert.equal(await code(a.host('writeCells', { fileId: b.file.id, tabId: 1, startRow: 0, formatList: [], rows: [['x']] })), 'bad-request');
  const other = w.s.original(ANN, 'mine'); w.g.files.get(other.file.id).seenBy.add(ANN); other.addTab('A');
  assert.equal(await code(a.host('makeTabs', { fileId: other.file.id, tabs })), 'not-empty');
});

test('a masked file edited later is checked as it is now', async () => {
  const w = world(), a = open(w, planted(w)), r = await review(a, { choices: TYPES, fix: true }), done = await save(a, r), m = w.s.book(done.maskedFileId);
  const clean = await S.recheck(core, await S.readOutput(a.host, done.maskedFileId), r.result.entries);
  assert.ok(!clean.blockers.length && !clean.warnings.some((x) => x.part === 0 && x.col <= 2), 'columns of labels are not reported');
  m.tabs[1].set(5, 1, { v: 'Zelda came back' });
  m.tabs[0].title = 'A name that is far too long for Excel: 2026/27';
  const now = await S.readOutput(a.host, done.maskedFileId), leak = await S.recheck(core, now, r.result.entries);
  assert.ok(leak.blockers.some((x) => x.value === 'Zelda'));
  assert.equal(core.downloadGate(leak, 'recheck', { warningsReviewed: true, reviewed: new Set() }).allowed, false);
  const x = X.build(now.tabs);
  assert.equal(x.renamed, true);
  assert.equal(X.read(x.bytes).tabs[1].text[5][1], 'Zelda came back');
});

test('several spreadsheets in one project are all restored by the newest key, from Google or from .xlsx', async () => {
  const w = world(), one = planted(w), a = open(w, one), r1 = await review(a, { choices: TYPES, fix: true }), d1 = await save(a, r1);
  const two = w.s.original(ANN, 'second'); two.addTab('T', [['First Name', 'Notes'], ['Ottoline', 'Hector wrote'], ['Hector', '=danger']]);
  const b = open(w, two), project = await b.call('openProject', { projectId: d1.projectId });
  const key1 = await core.loadKey(project.keyText, PASS, {});
  const r2 = await review(b, { mask: { reuseEntries: key1.entries } }), d2 = await save(b, r2, { project });
  assert.equal(d2.keyVersion, 2);
  assert.equal(r2.result.parts[0].outRows[0][0], r1.result.parts[0].outRows[1][1]);
  const latest = await b.call('openProject', { projectId: d1.projectId }), key = await core.loadKey(latest.keyText, PASS, {});

  for (const id of [d1.maskedFileId, d2.maskedFileId]) for (const from of ['google', 'xlsx']) {
    const google = await S.readOutput(b.host, id), file = from === 'google' ? google : X.read(X.build(google.tabs).bytes);
    const found = await core.scanForUnmask(file.tabs.map((t) => ({ id: t.id, name: t.name, rows: t.text })), key.index), restored = await core.applyUnmask(found, {});
    const made = await b.call('createRestoredFile', { matchingCode: latest.matchingCode }), plan = S.planRestored(file, restored);
    await S.writeFile(b.host, made.fileId, plan);
    S.verifyRestored(plan, await S.readOutput(b.host, made.fileId));
    const got = text(w, made.fileId), want = id === d1.maskedFileId ? text(w, one.file.id)[0].slice(1) : text(w, two.file.id)[0];
    assert.deepEqual(got[0], want, from);
    const parent = w.g.files.get(w.g.files.get(made.fileId).parents[0]);
    assert.match(parent.name, /Restored/);
    if (id === d1.maskedFileId) assert.equal(w.s.book(made.fileId).tabs[0].cell(1, 4).v, 45292);
    else assert.equal(w.s.book(made.fileId).tabs[0].cell(2, 1).v, '=danger');
  }
});

test('blocks cover a large tab exactly, and a masked file works when every source tab but the key tab is hidden', async () => {
  const blocks = S.blocksOf(50001, 7);
  assert.equal(blocks.reduce((n, x) => n + x.rowCount, 0), 50001);
  assert.ok(blocks.every((x, i) => x.startRow === (i ? blocks[i - 1].startRow + blocks[i - 1].rowCount : 0)));
  const w = world(), b = w.s.original(ANN, 'x');
  b.addTab('A', [['First Name']].concat(Array.from({ length: 21000 }, (_, i) => ['Zel' + (i % 900)]))).hidden = true;
  const a = open(w, b), r = await review(a), done = await save(a, r);
  assert.equal(w.s.book(done.maskedFileId).tabs[0].hidden, false);
  assert.equal(text(w, done.maskedFileId)[0].length, 21001);
});

test('Excel: odd formats, bad files and tab names', () => {
  const tab = (over) => Object.assign({ name: 'T', hidden: false, rowCount: 1, columnCount: 1, text: [['1']], values: [[1]], formats: [[-1]], formatList: [] }, over);
  assert.equal(X.build([tab({ text: [['Jan']], values: [[45292]], formats: [[0]], formatList: [{ type: 'DATE', pattern: '"unclosed' }] })]).reformatted, 1);
  assert.deepEqual(X.tabNames([{ name: 'a/b' }, { name: 'A-b' }, { name: 'History' }, { name: '' }]), ['a-b', 'A-b (2)', 'History tab', 'Tab 4']);
  assert.throws(() => X.build([tab({ text: [['x'.repeat(40000)]], values: [['x'.repeat(40000)]] })]), (e) => e.pmuCode === 'too-large');
  assert.throws(() => X.read(new Uint8Array([80, 75, 3, 4, 9, 9])), (e) => e.pmuCode === 'bad-xlsx');
});
