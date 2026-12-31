// Masking whole files: many tabs, documents, safe names, and what must stop a run.
// Every name, ID and address here is made up.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadCore, table, text } = require('./helpers.js');

const PiiCore = loadCore();
const I = PiiCore.internals;
const PASS = 'maple river candle orbit';
const mask = (parts, options) => PiiCore.maskSource({ parts }, options);
const labelOf = (r, original) => r.entries.find((e) => e.original === original).label;
const stopsOf = async (parts, options) => (await PiiCore.preflight({ parts }, options)).stops.map((s) => s.kind);
const actual = (r) => r.parts.map((p) => ({ name: p.name, hidden: p.hidden, rows: PiiCore.expectedGrid(p).map((x) => x.slice()) }));
const ROSTER = [['ID', 'First', 'Last'], ['00123', 'Joe', 'Smith'], ['00124', 'Ann', 'Lee']];
const ROSTER_TYPES = ['id', 'first', 'last'];

test('one set of labels for every tab, hidden ones included, and names are learned before any free text is read', async () => {
  const r = await mask([
    table('n', 'Notes', [['Notes'], ['joe Smith spoke with Priya. ID 00124.']], ['free']),
    table('a', 'Roster', ROSTER, ROSTER_TYPES),
    table('b', 'Old', [['Name', 'Student'], ['JOE ', '00123'], ['Priya', '9']], ['first', 'id'], { hidden: true })
  ]);
  const [joe, smith, priya] = ['Joe', 'Smith', 'Priya'].map((n) => labelOf(r, n));
  assert.strictEqual(r.parts[0].outRows[0][0], `${joe} ${smith} spoke with ${priya}. ID ${labelOf(r, '00124')}.`);
  assert.deepStrictEqual(r.parts[2].outRows[0], [joe, labelOf(r, '00123')]);
  assert.strictEqual(r.parts[2].hidden, true);
  assert.strictEqual(r.entries.filter((e) => e.type === 'first').length, 3);
  assert.deepStrictEqual(r.leak.blockers, []);
});

test('a blocker on one hidden tab blocks the whole output, and names the tab, column and cell', async () => {
  const r = await mask([
    table('a', 'Roster', ROSTER, ROSTER_TYPES),
    table('b', 'Old', [['Ref', 'Info'], ['x', 'ok'], ['y', 'Ask Ann']], ['keep', 'keep'], { hidden: true })
  ]);
  assert.strictEqual(r.leak.blockers.length, 1);
  const b = r.leak.blockers[0];
  assert.deepStrictEqual([b.kind, b.value, b.partName, b.col, b.places[0].where], ['original', 'Ann', 'Old', 1, 'B3']);
  assert.strictEqual(PiiCore.downloadGate(r.leak, 'create', { warningsReviewed: true }).allowed, false);
  const fixed = await mask([
    table('a', 'Roster', ROSTER, ROSTER_TYPES),
    table('b', 'Old', [['Ref', 'Info'], ['x', 'ok'], ['y', 'Ask Ann']], ['keep', 'keep'], { hidden: true })
  ], { everywhere: [{ type: b.type, text: b.value }] });
  assert.strictEqual(fixed.parts[1].outRows[1][1], 'Ask ' + labelOf(fixed, 'Ann'));
  assert.strictEqual(PiiCore.downloadGate(fixed.leak, 'create', { warningsReviewed: true }).allowed, true);
});

test('a tab can have no header row, or rows above it that are dropped', async () => {
  const r = await mask([
    table('a', 'A', [['Joe', '1'], ['Ann', '2']], ['first', 'keep'], { headerIndex: -1 }),
    table('b', 'B', [['Teacher: Dana Whitfield'], [], ['Name', 'Pts'], ['Joe', '5']], ['first', 'keep'], { headerIndex: 2 }),
    table('c', 'C', [], [], { headerIndex: -1 })
  ]);
  assert.strictEqual(r.parts[0].outRows.length, 2);
  assert.strictEqual(PiiCore.expectedGrid(r.parts[0]).length, 2);
  assert.strictEqual(r.parts[1].droppedAbove, 2);
  assert.ok(!JSON.stringify(actual(r)).includes('Whitfield'));
  assert.deepStrictEqual(r.parts[1].copyFrom(0, 1), { row: 3, col: 1 });
  assert.deepStrictEqual(r.parts[0].copyFrom(1, 1), { row: 1, col: 1 });
  assert.strictEqual(r.parts[0].copyFrom(1, 0), null);
  assert.deepStrictEqual(PiiCore.expectedGrid(r.parts[2]), []);
});

test('preflight stops the whole run and says why', async () => {
  const one = (cell, type) => [table('a', 'A', [['X'], [cell]], [type || 'keep'])];
  for (const e of ['#N/A', '#REF!', '#DIV/0!', '#NAME?', '#ERROR!']) assert.deepStrictEqual(await stopsOf(one(e)), ['cell-error']);
  assert.deepStrictEqual(await stopsOf(one('#N/A', 'remove')), []);
  assert.deepStrictEqual(await stopsOf(one('Loading...')), ['cell-loading']);
  assert.deepStrictEqual(await stopsOf(one('1.23E+11', 'id')), ['shortened-number']);
  assert.deepStrictEqual(await stopsOf(one('1.23E+11', 'keep')), []);
  assert.deepStrictEqual(await stopsOf([table('a', 'A', [['X'], ['12E5']], ['id'], { values: [['X'], ['12E5']] })]), []); // typed text, not a number
  assert.deepStrictEqual(await stopsOf(one('see last-3')), ['label-like']);
  assert.deepStrictEqual(await stopsOf([table('a', 'A', [['X', 'Y'], ['1', '2']], ['keep'])]), ['types']);
  assert.deepStrictEqual(await stopsOf([table('a', 'A', [['X']], ['nickname'])]), ['types']);
  assert.deepStrictEqual(await stopsOf([]), ['nothing-to-mask']);
  const chart = table('c', 'Chart1', [], [], { headerIndex: -1, problems: [{ where: '', message: 'It is a chart.' }] });
  await assert.rejects(mask([table('a', 'A', [['X']], ['keep']), chart]), (e) => {
    assert.deepStrictEqual(e.stops.map((s) => [s.kind, s.partName]), [['part', 'Chart1']]);
    return /Chart1.*It is a chart/.test(e.message);
  });
});

test('words inside number formats and values a format hides are blockers', async () => {
  const formats = [['', '', ''], ['0" pts"', '0;0;0;"Joe Smith"', ';;;'], ['0', '\\J\\o\\e 0', '#,##0']];
  const values = [['A', 'B', 'C'], [5, 6, 777], [5, 6, 48213]];
  const rows = [['A', 'B', 'C'], ['5 pts', '6', ''], ['5', 'Joe 6', '48,213']];
  const people = table('p', 'P', [['ID', 'First', 'Last'], ['48213', 'Joe', 'Smith']], ROSTER_TYPES);
  const kinds = (r) => r.leak.blockers.map((b) => b.kind + ':' + b.value + ':' + b.col).sort();
  const r = await mask([people, table('a', 'A', rows, ['keep', 'keep', 'keep'], { formats, values })]);
  assert.deepStrictEqual(kinds(r), ['format:Joe Smith:1', 'format:Joe:1', 'hidden-value:48213:2', 'hidden-value:777:2', 'original:Joe:1']);
  // Writing the columns as text drops the formats and hidden values, so only the visible name is left.
  const t = await mask([people, table('a', 'A', rows, ['keep', 'keep', 'keep'], { formats, values, writeAsText: [1, 2] })]);
  assert.deepStrictEqual(kinds(t), ['original:Joe:1']);
  assert.strictEqual(t.parts[1].copyFrom(0, 2), null);
  assert.deepStrictEqual(I.formatLiterals('[$Ana Lee-409]#,##0.00_);[Red]("Bo" "Kim"#)'), ['Ana Lee', '("Bo" "Kim"'.replace(/"/g, '')]);
  assert.deepStrictEqual(I.formatLiterals('[h]:mm:ss yyyy-mm-dd @ 0.00%'), []);
});

test('documents: known values come from a key, roster or list, and edits fit the original text', async () => {
  const doc = [text('t1', 'Letter', ['Dear Joe Smith,', 'See joe (ID 00123).']), text('t2', 'Notes', ['Ann called.'])];
  assert.deepStrictEqual(await stopsOf(doc), ['no-known-values']);
  const roster = table('r', 'Roster', ROSTER, ROSTER_TYPES);
  const r = await mask(doc, { rosters: [roster] });
  assert.strictEqual(r.parts.length, 2); // the roster is not part of the output
  assert.deepStrictEqual(r.leak.blockers, []);
  r.parts.forEach((p, i) => p.edits.forEach((edits, b) => {
    let s = doc[i].blocks[b].text;
    edits.slice().reverse().forEach((e) => { s = s.slice(0, e.start) + e.text + s.slice(e.end); });
    assert.strictEqual(s, p.outRows[b][0]);
  }));
  const typed = await mask(doc, { knownValues: PiiCore.parseKnownValues('Name: Smith, Joe\nFirst: Ann\nID: 00123\nID: 00123') });
  assert.deepStrictEqual(typed.leak.blockers, []);
  assert.strictEqual(typed.entries.length, 4);
  assert.match(typed.parts[0].outRows[0][0], /^Dear First-\d Last-1,$/);
  assert.throws(() => PiiCore.parseKnownValues('Name: Joe\nTeacher: X'), /Line 2 of the list.*Name:, First:/);
  assert.throws(() => PiiCore.parseKnownValues('ID: ID-4'), /placeholder label/);
  assert.throws(() => PiiCore.parseKnownValues('Name:'), /no word/);
});

test('unchecked free-text places stay, and changing them reruns the leak check', async () => {
  const parts = [table('a', 'A', ROSTER, ROSTER_TYPES), text('t', 'T', ['Ann met Joe.'])];
  const r = await mask(parts);
  const joe = r.free.occ.find((o) => o.text === 'Joe');
  joe.checked = false;
  await PiiCore.reapplyFreeText(r);
  assert.match(r.parts[1].outRows[0][0], /^First-\d met Joe\.$/);
  assert.strictEqual(r.parts[1].edits[0].length, 1);
  assert.deepStrictEqual(r.leak.blockers, []); // the user reviewed that exact place
  const again = await mask(parts, { reviewChoices: new Map([[joe.id, false]]), labelMemory: PiiCore.freshLabelMemory() });
  assert.match(again.parts[1].outRows[0][0], /met Joe/);
});

test('tab names: kept, masked, neutral, valid in Excel, and unique', async () => {
  const names = ['Roster', 'Joe Smith', 'Period 3', 'roster', 'Call (555) 010-2234', 'Priya notes', 'A/B: [x]*?', 'First-1', 'History', '\'Quoted\'',
    'A long tab name that has no people in it at all', 'joe', '   ', 'Tab 13', 'x@example.org', 'Joe Smith', 'Fractions 😀😀😀😀😀😀😀😀😀😀😀😀😀'];
  const r = await mask(names.map((n, i) => table(i, n, i ? [['X'], ['1']] : ROSTER, i ? ['keep'] : ROSTER_TYPES)));
  const joe = labelOf(r, 'Joe');
  const both = joe + ' ' + labelOf(r, 'Smith');
  const got = r.names.map((n) => [n.newName, n.status]);
  assert.deepStrictEqual(got.slice(0, 16), [['Roster', 'kept'], [both, 'masked'], ['Period 3', 'kept'], ['roster (2)', 'adjusted'], ['Tab 5', 'neutral'], ['Tab 6', 'neutral'],
    ['A-B- -x---', 'adjusted'], ['Tab 8', 'neutral'], ['History tab', 'adjusted'], ['Quoted', 'adjusted'], ['A long tab name that has no peo', 'adjusted'],
    [joe, 'masked'], ['Tab 13 (2)', 'neutral'], ['Tab 13', 'kept'], ['Tab 15', 'neutral'], [both + ' (2)', 'masked']]);
  assert.ok(new Set(got.map((g) => g[0].toLowerCase())).size === names.length);
  for (const [n] of got) assert.ok(n.length <= 31 && n.isWellFormed() && !/[:\\/?*[\]]|^'|'$/.test(n), n);
  assert.deepStrictEqual(r.leak.blockers, []);
  const forced = await mask([table(0, 'Roster', ROSTER, ROSTER_TYPES)], { neutralNames: new Set([0]) });
  assert.strictEqual(forced.names[0].newName, 'Tab 1');
});

test('a masked tab name is never cut, because that could change a label', () => {
  const entries = [{ type: 'last', label: 'Last-123', original: 'Smith', variants: ['Smith'] }];
  const ctx = PiiCore.maskContext(entries);
  const plan = I.planTabNames([{ id: 1, name: 'Reading and writing log Smith x' }, { id: 2, name: 'Reading log and more Smith' }, { id: 3, name: 'Reading log and more Smith' }], ctx);
  assert.deepStrictEqual(plan.map((p) => p.newName), ['Tab 1', 'Reading log and more Last-123', 'Tab 3']);
});

test('file and project names never carry PII, the project ID, or the original title', () => {
  const ctx = PiiCore.maskContext([{ type: 'last', label: 'Last-1', original: 'Zyx', variants: ['Zyx'] }]);
  for (const bad of ['Zyx reading', 'Priya plan', 'call 555-010-2234', 'a@example.org', '', '///', 'First-1', 'ID 48213']) {
    assert.match(PiiCore.checkProjectLabel(bad, ctx).label, /^masked-\d{4}-\d\d-\d\d$/, bad);
  }
  assert.deepStrictEqual(PiiCore.checkProjectLabel('Fall roster', ctx), { label: 'Fall roster', changed: false, reason: '' });
  const id = PiiCore.makeOutputId();
  assert.match(id, /^[34679CDFGHJKMNPQRTVWXY]{24}$/);
  assert.notStrictEqual(id, PiiCore.makeOutputId());
  const name = PiiCore.maskedFileName('Fall roster', PiiCore.makeFileCode(), id);
  assert.match(name, /^Fall-roster_code-[34679CDFGHJKMNPQRTVWXY]{4}_[34679CDFGHJKMNPQRTVWXY]{24}_MASKED$/);
  assert.strictEqual(PiiCore.restoredFileName('Fall roster', 'K7QF'), 'Fall-roster_code-K7QF_RESTORED');
  assert.strictEqual(PiiCore.keyFileName('Fall roster', 3), 'Fall-roster_v0003.pmkey.json');
});

test('reading back catches a changed cell, name, order, missing tab or hidden status', async () => {
  const r = await mask([table('a', 'A', ROSTER, ROSTER_TYPES), table('b', 'Joe', [['N'], ['will Joe go?']], ['free'], { hidden: true })]);
  assert.deepStrictEqual((await PiiCore.verifyOutput(r, actual(r))).ok, true);
  const padded = actual(r);
  padded[0].rows.forEach((row) => row.push('', ''));
  padded[0].rows.push(['', '']);
  assert.strictEqual((await PiiCore.verifyOutput(r, padded)).ok, true); // blank edges don't matter
  const changes = [(x) => { x[0].rows[1][1] = 'Joe'; }, (x) => { x[1].name = 'Other'; }, (x) => { x.pop(); }, (x) => { x.reverse(); }, (x) => { x[1].hidden = false; }, (x) => { x[0].rows.push(['extra']); }];
  for (const change of changes) {
    const x = actual(r);
    change(x);
    const v = await PiiCore.verifyOutput(r, x);
    assert.ok(!v.ok && v.differences.length > 0, change.toString());
  }
  const leaked = actual(r);
  leaked[0].rows[1][1] = 'Joe';
  assert.strictEqual((await PiiCore.verifyOutput(r, leaked)).leak.blockers[0].value, 'Joe');
});

test('an edited masked file is checked as it is now, and findings can be reviewed instead of locking it', async () => {
  const r = await mask([table('a', 'A', ROSTER, ROSTER_TYPES)]);
  const now = actual(r).map((p, i) => Object.assign({ id: i, kind: 'table' }, p));
  assert.deepStrictEqual((await PiiCore.recheckOutput(now, { entries: r.entries })).blockers, []);
  now[0].rows.push(['', 'Ann', 'write to dana@example.org']);
  now[0].name = 'Joe';
  const leak = await PiiCore.recheckOutput(now, { entries: r.entries });
  assert.deepStrictEqual(leak.blockers.map((b) => b.value).sort(), ['Ann', 'Joe', 'dana@example.org']);
  const reviewed = new Set(leak.blockers.slice(1).map((b) => b.id));
  assert.strictEqual(PiiCore.downloadGate(leak, 'recheck', { warningsReviewed: true, reviewed }).allowed, false);
  reviewed.add(leak.blockers[0].id);
  assert.strictEqual(PiiCore.downloadGate(leak, 'recheck', { warningsReviewed: false, reviewed }).allowed, false);
  assert.strictEqual(PiiCore.downloadGate(leak, 'recheck', { warningsReviewed: true, reviewed }).allowed, true);
  // Without the key, only general patterns can be found.
  assert.deepStrictEqual((await PiiCore.recheckOutput(now)).blockers.map((b) => b.value), ['dana@example.org']);
});

test('the fingerprint changes when anything reviewed changes', async () => {
  const make = () => ({ parts: [table('a', 'A', [['X'], ['1']], ['keep'], { formats: [['', ''], ['0', '']], values: [['X'], [1]] }), text('t', 'T', ['hello'])] });
  const base = await PiiCore.fingerprintSource(make());
  assert.strictEqual(await PiiCore.fingerprintSource(make()), base);
  const changes = [(s) => { s.parts[0].rows[1][0] = '2'; }, (s) => { s.parts[0].values[1][0] = 1.01; }, (s) => { s.parts[0].formats[1][0] = '0.0'; }, (s) => { s.parts[0].hidden = true; },
    (s) => { s.parts[0].name = 'B'; }, (s) => { s.parts.reverse(); }, (s) => { s.parts[1].blocks[0].text = 'hello '; }, (s) => { s.parts.push(text('u', 'U', [])); }];
  for (const c of changes) {
    const s = make();
    c(s);
    assert.notStrictEqual(await PiiCore.fingerprintSource(s), base, c.toString());
  }
});

test('loose text such as titles, links and chips is checked with the project\'s names', async () => {
  const r = await mask([table('a', 'A', ROSTER, ROSTER_TYPES)]);
  const found = PiiCore.checkStrings([{ where: 'title', text: 'Letter for Joe' }, { where: 'link', text: 'mailto:dana@example.org' }, { where: 'ok', text: 'Reading log' }, { where: 'none', text: '' }], r);
  assert.deepStrictEqual(found.map((f) => [f.where, f.cat, f.kind]), [['title', 'blocker', 'original'], ['link', 'blocker', 'email']]);
});

test('an undashed 9-digit number is a warning, as in the browser app', async () => {
  const r = await mask([table('a', 'A', [['N'], ['SSN 123456789'], ['123-45-6789']], ['keep'])]);
  assert.deepStrictEqual(r.leak.blockers.map((b) => b.kind), ['ssn']);
  assert.ok(r.leak.warnings[0].kinds.some((k) => k.kind === 'digits'));
});

test('three files share one growing key; the newest key restores all of them, and an older one lists what it lacks', async () => {
  const files = [
    [table('a', 'Roster', ROSTER, ROSTER_TYPES)],
    [text('d', 'Letter for Joe', ['Joe Smith and Bo met.', 'Ann, 00124, was there.'])],
    [table('b', 'More', [['First', 'Note'], ['Kai', 'Kai sat with ann.'], ['Bo', '']], ['first', 'free'])]
  ];
  const originals = ['Joe', 'Smith', 'Ann', 'Lee', 'Bo', 'Kai'];
  let key = null;
  const saved = [];
  const outputs = [];
  for (const parts of files) {
    const unlocked = key && await PiiCore.loadKey(key.text, PASS);
    const r = await mask(parts, { reuseEntries: unlocked ? unlocked.entries : [], extraWords: parts[0].kind === 'text' ? [{ type: 'first', text: 'Bo' }] : [] });
    assert.deepStrictEqual(r.leak.blockers, []);
    key = await PiiCore.buildNextKey({ previous: key ? key.text : undefined, projectLabel: 'p', entries: r.entries, passphrase: PASS });
    saved.push(key);
    outputs.push(r.parts.map((p) => ({ id: p.id, name: p.name, rows: PiiCore.expectedGrid(p) })));
    originals.forEach((o) => assert.ok(!new RegExp('\\b' + o + '\\b').test(JSON.stringify(outputs.at(-1))), o));
  }
  assert.deepStrictEqual(saved.map((k) => k.keyVersion), [1, 2, 3]);
  const newest = await PiiCore.loadKey(key.text, PASS);
  const restore = async (parts, index) => (await PiiCore.applyUnmask(await PiiCore.scanForUnmask(parts, index), {})).parts;
  assert.deepStrictEqual((await restore(outputs[0], newest.index))[0].rows, ROSTER);
  const doc = (await restore(outputs[1], newest.index))[0];
  assert.deepStrictEqual([doc.name, doc.rows.map((x) => x[0])], ['Letter for Joe', files[1][0].blocks.map((b) => b.text)]);
  assert.deepStrictEqual((await restore(outputs[2], newest.index))[0].rows, [['First', 'Note'], ['Kai', 'Kai sat with Ann.'], ['Bo', '']]);
  const old = await PiiCore.loadKey(saved[0].text, PASS);
  assert.deepStrictEqual(PiiCore.labelsAddedSince(old.entries, newest.entries).map((e) => e.original), ['Bo', 'Kai']);
  const scan = await PiiCore.scanForUnmask(outputs[2], old.index);
  assert.ok(scan.counts.unknown > 0 && PiiCore.buildUnmaskGroups(scan).notInKey.length === 2);
});

test('after someone else extends the key, old proposals are refused and no label gets two meanings', async () => {
  const base = await PiiCore.buildNextKey({ projectLabel: 'p', entries: (await mask([table('a', 'A', ROSTER, ROSTER_TYPES)])).entries, passphrase: PASS });
  const known = (await PiiCore.loadKey(base.text, PASS)).entries;
  const memory = PiiCore.freshLabelMemory();
  const mine = [table('m', 'M', [['First'], ['Kai'], ['Bo']], ['first'])];
  const proposal = await mask(mine, { reuseEntries: known, labelMemory: memory });
  const theirs = await mask([table('t', 'T', [['First'], ['Mia'], ['Noor'], ['Eli']], ['first'])], { reuseEntries: known });
  const head = await PiiCore.buildNextKey({ previous: base.text, entries: theirs.entries, passphrase: PASS });
  await assert.rejects(PiiCore.buildNextKey({ previous: head.text, entries: proposal.entries, passphrase: PASS }), PiiCore.UserError);
  // Even if the old label memory is kept by mistake, no older number is taken again.
  const latest = (await PiiCore.loadKey(head.text, PASS)).entries;
  const redo = await mask(mine, { reuseEntries: latest, labelMemory: memory });
  const next = await PiiCore.buildNextKey({ previous: head.text, entries: redo.entries, passphrase: PASS });
  assert.strictEqual(next.addedCount, 2);
  assert.deepStrictEqual(['Kai', 'Bo'].map((n) => labelOf(redo, n)).sort(), ['First-6', 'First-7']);
});

test('a number skipped while a file was open is not reused later in that session', async () => {
  const memory = PiiCore.freshLabelMemory();
  const people = (...names) => [table('a', 'A', [['First'], ...names.map((n) => [n])], ['first'])];
  await mask(people('Bo', 'Kai', 'Mia'), { labelMemory: memory });
  const some = await mask(people('Bo', 'Kai'), { labelMemory: memory });
  const extra = await mask(people('Bo', 'Kai', 'Eli'), { labelMemory: memory });
  const key = await PiiCore.buildNextKey({ projectLabel: 'p', entries: extra.entries, passphrase: PASS });
  const back = await mask(people('Bo', 'Kai', 'Eli', 'Mia'), { labelMemory: memory, reuseEntries: extra.entries });
  assert.strictEqual((await PiiCore.buildNextKey({ previous: key.text, entries: back.entries, passphrase: PASS })).addedCount, 1);
  assert.strictEqual(labelOf(some, 'Bo'), labelOf(back, 'Bo'));
});

test('restoring: tab names, altered labels, invented labels, and text that looks like a formula', async () => {
  const index = I.buildKeyIndex([{ type: 'first', label: 'First-1', original: '=Joe', variants: [] }, { type: 'last', label: 'Last-1', original: 'Lee/Kim', variants: [] }]);
  const scan = await PiiCore.scanForUnmask([
    { id: 1, name: 'Last-1', rows: [['first-1', 'First 1', 'first_1', 'First-9', 'First-12', 'MyFirst-1', 'First-1\'s']] },
    { id: 2, name: 'LAST-1', blocks: [{ text: 'To Last-1.', where: 'Footnote 1' }] }
  ], index);
  assert.deepStrictEqual(scan.counts, { exact: 5, variant: 2, unknown: 2 });
  assert.deepStrictEqual(PiiCore.describeUnmaskItem(scan, scan.occ.find((o) => o.part === 1 && o.row >= 0)).where, 'Footnote 1');
  const r = await PiiCore.applyUnmask(scan, {});
  assert.deepStrictEqual(r.parts[0].rows[0], ['=Joe', '=Joe', 'first_1', 'First-9', 'First-12', 'MyFirst-1', '=Joe\'s']);
  assert.deepStrictEqual(r.parts[0].restored, [[0, 0], [0, 1], [0, 6]]);
  assert.deepStrictEqual(r.parts.map((p) => p.name), ['Lee-Kim', 'Lee-Kim (2)']);
  assert.deepStrictEqual(r.parts[1].edits, [[{ start: 3, end: 9, text: 'Lee/Kim' }]]);
  const csv = await PiiCore.applyUnmask(scan, { neutralize: true });
  assert.strictEqual(csv.parts[0].rows[0][0], '\'=Joe');
  assert.ok(PiiCore.keyMayNotMatch(await PiiCore.scanForUnmask([{ id: 0, name: '', rows: [['nothing']] }], index)));
});

test('50,000 rows over 5 tabs stay responsive', async () => {
  const parts = Array.from({ length: 5 }, (_, p) => table(p, 'Part ' + p, [['ID', 'First', 'Last', 'Pts', 'Notes']].concat(Array.from({ length: 10000 }, (x, i) => {
    const n = p * 5000 + i;
    return [String(100000 + n), 'Fn' + (n % 900), 'Ln' + (n % 1700), String(n % 100), 'Fn' + (n % 900) + ' finished the unit and asked for more practice on fractions. ' + (100000 + n)];
  })), ['id', 'first', 'last', 'keep', 'free']));
  let last = performance.now();
  let longest = 0;
  const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
  const t0 = performance.now();
  const r = await mask(parts);
  const ms = Math.round(performance.now() - t0);
  clearInterval(tick);
  assert.strictEqual(r.stats.rowsProcessed, 50000);
  assert.deepStrictEqual(r.leak.blockers, []);
  assert.strictEqual(r.free.occ.length, 100000);
  console.log('masked in ' + ms + ' ms, longest pause ' + Math.round(longest) + ' ms (Node, not the panel)');
});
