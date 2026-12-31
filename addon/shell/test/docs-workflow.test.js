'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeDoc } = require('./fake-docs');
const flow = require('../shared/panel/flow.js');
const core = require('../../core/dist/pii-core.js');

// The panel files run as they do in the panel: one after another, sharing global names.
Object.assign(globalThis, { PiiCore: core, PmuFlow: flow });
globalThis.PmuDocRead = require('../docs/panel/1-read.js');
globalThis.PmuDocWrite = require('../docs/panel/2-write.js');
globalThis.PmuDocx = require('../docs/panel/3-docx.js');
const steps = globalThis.PmuDocSteps = require('../docs/panel/4-steps.js');

const { PASS, ORIGINAL, run, para, tab, json, rich, open } = require('./docs-harness');

const roster = async (a) => {
  const got = await a.host('rosterRows', { fileId: 'roster_sheet_1', title: 'Class list', start: 0 });
  return { id: 'r', name: 'Class list', kind: 'table', rows: got.rows, headerIndex: 0, columnTypes: ['first', 'last', 'id'] };
};
async function review(a, more) {
  const doc = await steps.read(a.host);
  assert.deepEqual(steps.stopsOf(doc), []);
  const work = Object.assign({ doc, before: await steps.fingerprint(doc), key: null, rosters: [], typed: steps.peopleValues(doc.people), everywhere: [], choices: new Map(), neutral: new Set(), memory: core.freshLabelMemory() }, more);
  work.result = await steps.mask(work);
  return work;
}
async function save(a, work, project, onStep) {
  const p = project || { isNew: true, projectId: core.makeProjectId(), label: 'Fall plans', passphrase: PASS };
  const built = await steps.nextKey(p, work.result.entries), out = steps.output(a.host, work, work.result, work.before);
  const run = await flow.saveOutput({ call: a.call, host: a.host, core, passphrase: PASS, project: p.isNew ? null : p, built, write: out.write, verify: out.verify, onStep });
  return Object.assign({ info: out.info }, run);
}
async function unlock(a, projectId) {
  const o = await a.call('openProject', { projectId });
  return Object.assign({ passphrase: PASS, key: await core.loadKey(o.keyText, PASS, { projectId, keyVersion: o.keyVersion }) }, o);
}
const maskedOf = (a, run) => a.world.docs.get(run.maskedFileId);
const texts = (doc) => doc.tabs.map((t) => PmuDocRead.blocks(t).map((b) => b.text));
const codeOf = async (p) => { try { await p; return 'no error'; } catch (e) { return e.pmuCode || 'threw: ' + e.stack; } };

for (const tableEnd of [true, false]) test('a full document is masked, checked, exported and restored' + (tableEnd ? '' : ', whatever position Google gives the end of a table'), async () => {
  const a = open(null, { docOptions: { tableEnd } });
  const before = JSON.stringify(a.world.source);
  const work = await review(a, { rosters: [await roster(a)] });
  assert.deepEqual(work.result.leak.blockers, []);
  assert.ok(!work.result.entries.some((e) => /Unrelated|Person|00789|00456/.test(e.original)), 'people who are not in the document stay out of the key');
  const run = await save(a, work);
  assert.equal(run.step, 'complete');

  const raw = JSON.stringify(maskedOf(a, run).json('x'));
  for (const secret of ['Ada', 'Lovelace', 'Grace', 'Hopper', 'Alan', 'Turing', '00123', 'alan@school', 'example.com', 'Photo of', run.projectId, ORIGINAL]) assert.ok(!raw.includes(secret), secret);
  const doc = await steps.read(a.host, run.maskedFileId);
  assert.deepEqual(doc.tabs.map((t) => t.parent), [-1, 0, 1, -1]);
  const label = (v) => work.result.entries.find((e) => e.original === v).label;
  const main = PmuDocRead.blocks(doc.tabs[0]);
  assert.equal(main[0].text, 'Meeting about ' + label('Ada') + ' ' + label('Lovelace'));
  assert.equal(main[0].style.namedStyleType, 'HEADING_1');
  assert.equal(main[0].style.alignment, 'CENTER');
  assert.ok(main[0].runs[0].style.bold);
  assert.equal(main[1].marks[0].at, main[1].text.indexOf(' today.'));
  assert.equal(main[1].runs[0].end, label('Ada').length, 'a name split across two styles becomes one label in one style');
  assert.deepEqual(main.filter((b) => b.list).map((b) => [b.text.replace(label('Ada'), '*'), b.list.level, b.list.preset.slice(0, 6)]), [['Goals', 0, 'BULLET'], ['Read with *', 1, 'BULLET'], ['Write', 1, 'BULLET'], ['Count', 0, 'NUMBER']]);
  const t = doc.tabs[0].body.find((x) => x.type === 'table');
  assert.deepEqual([t.rows.length, t.cols, t.rows[2][0].colSpan, !!t.rows[0][1].color, t.widths[0].magnitude], [3, 2, 2, true, 90]);
  assert.ok(doc.tabs[0].body.some((x) => x.type === 'section') && doc.tabs[0].body.some((x) => x.breakAfter));
  assert.equal(doc.tabs[0].header[0].text, label('Lovelace') + ' file');
  assert.ok(main.some((b) => b.text === '[First page header]') && main.some((b) => b.text === '[Image left out] caption'));
  assert.deepEqual(doc.tabs[0].notes.map((n) => n[0].text), ['Ask ' + label('Grace') + '.', 'ID of ' + label('Ada')]);
  assert.equal(doc.tabs[0].page.marginTop.magnitude, 50);

  assert.equal(JSON.stringify(a.world.source), before, 'the original did not change');
  const again = await steps.read(a.host);
  assert.deepEqual(steps.stopsOf(again), []);
  assert.equal(await steps.fingerprint(again), work.before, 'the key page is not part of the document that is masked');

  const checked = await steps.recheck(a.host, run.maskedFileId, work.result.entries);
  assert.deepEqual([checked.stops, checked.leak.blockers, checked.findings, checked.unseen], [[], [], [], []]);
  const file = await steps.docx(a.host, checked);
  assert.match(file.name, /_MASKED\.docx$/);

  const project = await unlock(a, run.projectId), masked = await steps.read(a.host, run.maskedFileId);
  const restored = await steps.restore(a.call, a.host, masked, await steps.scan(masked, project.key), project.matchingCode);
  const back = [...a.google.files.values()].find((f) => /_RESTORED$/.test(f.name));
  assert.ok(restored.url.includes(back.id));
  assert.notEqual(back.parents[0], a.google.files.get(run.maskedFileId).parents[0]);
  assert.deepEqual(texts(await steps.read(a.host, back.id)), texts(work.doc));

  const everything = a.sent.map((x) => x[1]).join('\n');
  assert.ok(!everything.includes(PASS));
  // Real names go to Google only as document text for the restored file, never with a key or a run.
  assert.ok(!a.sent.filter((x) => x[0] !== 'writeDoc').some((x) => /Lovelace|Hopper/.test(x[1])));
});

test('suggested edits anywhere stop the run', () => {
  const kinds = [
    (d) => { d.tabs[0].documentTab.body.content[1].paragraph.elements[0].textRun.suggestedInsertionIds = ['s1']; },
    (d) => { d.tabs[0].documentTab.headers.h1.content[0].paragraph.suggestedParagraphStyleChanges = { s1: {} }; },
    (d) => { d.tabs[0].childTabs[0].childTabs[0].documentTab.body.content[1].paragraph.elements[0].textRun.suggestedDeletionIds = ['s1']; },
    (d) => { d.tabs[0].documentTab.inlineObjects.o1.suggestedInsertionId = 's1'; }
  ];
  kinds.forEach((change) => { const d = rich(); change(d); const doc = PmuDocRead.parse(d, null); assert.equal(doc.suggestions, 1); assert.match(steps.stopsOf(doc)[0], /accept or reject/); });
});

test('anything that cannot be read stops the run and is named', () => {
  const cases = [
    [para([{ equation: {} }]), /equation/], [para([{ hologram: {} }]), /does not know/], [{ hologram: {} }, /does not know/], [para('a\ue907b'), /does not let/],
    [para([{ footnoteReference: { footnoteId: 'gone' } }]), /footnote/], [para([{ person: { personProperties: {} } }]), /people chip/], [para([{ richLink: { richLinkProperties: { uri: 'x' } } }]), /smart chip/]
  ];
  cases.forEach(([item, message]) => { const stops = steps.stopsOf(PmuDocRead.parse(json(tab('Main', [item])), null)); assert.match(stops[0] || '', message); assert.match(stops[0], /Main/); });
  assert.match(steps.stopsOf(PmuDocRead.parse({ tabs: [{ tabProperties: { tabId: 'x', title: 'Odd' } }] }, null))[0], /Odd/);
});

test('a key page that is not exactly the key record stops the run', async () => {
  const a = open(json(tab('Main', [para('Hello Ada')])));
  const run = await save(a, await review(a, { typed: [{ type: 'first', text: 'Ada' }] }));
  assert.equal(run.step, 'complete');
  const good = a.world.docs.get(ORIGINAL).json();
  const lines = JSON.parse(JSON.stringify(await a.host('readDoc'))).keyLines;
  assert.deepEqual(PmuDocRead.parse(good, lines).problems, []);
  const changed = structuredClone(good); changed.tabs[0].documentTab.body.content[4].paragraph.elements[0].textRun.content += 'x';
  const added = structuredClone(good); added.tabs[0].documentTab.body.content.push(Object.assign({ startIndex: 2000, endIndex: 2010 }, para('Ada')));
  const picture = structuredClone(good); picture.tabs[0].documentTab.body.content[4].paragraph.positionedObjectIds = ['x'];
  for (const [d, l] of [[changed, lines], [added, lines], [picture, lines], [good, null], [json(tab('Main', [])), lines]]) assert.ok(PmuDocRead.parse(d, l).problems.length);
});

test('nothing starts without a key, a roster or a list, and people chips alone still get masked', async () => {
  const a = open(json(tab('Main', [para('Hello')])));
  await assert.rejects(review(a), (e) => e.stops[0].kind === 'no-known-values');
  const b = open(json(tab('Main', [para(['Ask ', { person: { personProperties: { name: 'Alan Turing', email: 'alan@school.example' } } }, '. Turing knows.'])])));
  assert.match((await review(b)).result.parts[0].outRows[0][0], /^Ask First-\d+ Last-\d+\. Last-\d+ knows\.$/);
});

test('an unlisted email is a blocker until it is masked, and choices survive masking again', async () => {
  const a = open(json(tab('Main', [para('Write to eve@home.example. We will ask Will.'), para('May I ask May?')])));
  const work = await review(a, { typed: [{ type: 'first', text: 'Will' }, { type: 'first', text: 'May' }] });
  assert.equal(work.result.leak.blockers[0].kind, 'email');
  assert.equal(core.downloadGate(work.result.leak, 'create', { warningsReviewed: true }).allowed, false);
  const o = work.result.free.occ.find((x) => x.text === 'May' && x.start === 0);
  assert.equal(o.checked, false);
  work.choices.set(o.id, true);
  work.everywhere.push({ type: 'email', text: 'eve@home.example' });
  work.result = await steps.mask(work);
  assert.equal(work.result.leak.blockers.length, 0);
  assert.ok(!/May/.test(work.result.parts[0].outRows[1][0]));
});

test('a change to the original after review stops the run, before and during writing', async () => {
  const a = open();
  const work = await review(a, { rosters: [await roster(a)] });
  a.world.source.tabs[1].documentTab.body.content[1].paragraph.elements[0].textRun.textStyle.bold = true;
  assert.equal(await codeOf(steps.requireUnchanged(a.host, ORIGINAL, work.before)), 'changed');
  assert.equal(await codeOf(save(a, work)), 'changed');
  assert.equal((await a.call('findUnfinishedRun')).step, 'file-created');
  assert.equal((await a.host('readKeyRecord')).record, null);
});

test('a run stopped at any step is never complete, and can be done again or finished', async () => {
  for (const stop of ['key-saved', 'file-created', 'file-verified', 'pointer-saved', 'mid-write']) {
    const a = open();
    const work = await review(a, { rosters: [await roster(a)] });
    let writes = 0;
    if (stop === 'mid-write') a.world.hook = (method, u) => (/batchUpdate/.test(u.pathname) && ++writes === 4 ? 500 : 0);
    await assert.rejects(save(a, work, null, (s) => { if (s === stop) throw new Error('stopped'); }));
    a.world.hook = null;
    const left = await a.call('findUnfinishedRun');
    assert.equal(left.step, stop === 'mid-write' ? 'file-created' : stop);
    const tools = { call: a.call, host: a.host };
    if (left.step === 'key-saved' || left.step === 'file-created') {
      const project = await unlock(a, left.projectId), next = await review(a, { rosters: [await roster(a)], key: project.key });
      assert.equal(await steps.nextKey(project, next.result.entries), null, 'the saved key already has every label');
      await flow.cleanUp(tools, left);
      assert.equal((await save(a, next, project)).step, 'complete');
    } else assert.equal((await flow.continueRun(tools, left)).step, 'complete');
    assert.equal(await a.call('findUnfinishedRun'), null);
    assert.equal([...a.google.files.values()].filter((f) => /_MASKED$/.test(f.name) && !f.trashed).length, 1);
  }
});

test('a masked copy that does not read back as reviewed is not complete', async () => {
  const a = open();
  const work = await review(a, { rosters: [await roster(a)] });
  const real = FakeDoc.prototype.json;
  FakeDoc.prototype.json = function (t) { return JSON.parse(JSON.stringify(real.call(this, t)).replace('Goodbye', 'Good Ada')); };
  try { assert.match(await codeOf(save(a, work)), /check-failed/); } finally { FakeDoc.prototype.json = real; }
  assert.equal((await a.host('readKeyRecord')).record, null);
});

test('table cells Google refuses to merge again do not stop the run', async () => {
  const a = open(null, { docOptions: { refuseMerge: true } });
  const run = await save(a, await review(a, { rosters: [await roster(a)] }));
  assert.ok(run.step === 'complete' && run.info.mergeRefused);
});

test('an edited masked copy is checked as it is now, including comments, links and pictures', async () => {
  const a = open();
  const work = await review(a, { rosters: [await roster(a)] }), run = await save(a, work), masked = maskedOf(a, run), entries = work.result.entries;
  const body = masked.tabs[0].segs[''];
  body.splice(1, 0, ...'Ada '.split('').map((c) => ({ c })), { c: 'x', style: { link: { url: 'https://example.com/hopper' } } }, { raw: { inlineObjectElement: { inlineObjectId: 'zz' } } });
  masked.rev++;
  a.world.comments.set(run.maskedFileId, [{ id: '1', content: 'Is this Turing?', author: { displayName: 'Ann Smith' }, replies: [] }]);
  const c = await steps.recheck(a.host, run.maskedFileId, entries);
  assert.equal(c.leak.blockers[0].value, 'Ada');
  assert.ok(c.findings.some((f) => f.match === 'Turing') && c.findings.some((f) => /hopper/i.test(f.match)));
  assert.deepEqual(c.unseen.map((x) => x.split(' ').slice(1, 3).join(' ')), ['picture was', 'comment will', 'links or']);
  await steps.docx(a.host, c);
  masked.rev++;
  assert.equal(await codeOf(steps.docx(a.host, c)), 'changed');
  body.splice(1, 1, { c: 'A' });
  a.world.docxExtra = { 'word/_rels/document.xml.rels': '<Relationship Target="mailto:eve@home.example" TargetMode="External"/>' };
  assert.equal(await codeOf(steps.docx(a.host, await steps.recheck(a.host, run.maskedFileId, entries))), 'docx');
  a.world.docxExtra = { 'word/document.xml': '<w:p><w:t>only one tab</w:t></w:p>' };
  assert.equal(await codeOf(steps.docx(a.host, await steps.recheck(a.host, run.maskedFileId, entries))), 'docx');
  a.world.docxExtra = { 'docProps/core.xml': '<cp:coreProperties><dc:creator>Ann Smith</dc:creator></cp:coreProperties>' };
  assert.deepEqual((await steps.docx(a.host, await steps.recheck(a.host, run.maskedFileId, entries))).authors, ['Ann Smith']);
});

test('two documents in one project share labels, and the newest key restores both; pasted text works too', async () => {
  const a = open(json(tab('Main', [para('Ada and Grace')])));
  const first = await save(a, await review(a, { typed: [{ type: 'first', text: 'Ada' }, { type: 'first', text: 'Grace' }] }));
  const oldText = texts(await steps.read(a.host, first.maskedFileId))[0][0];
  a.world.source = json(tab('Main', [para('Grace and Alan')]));
  let project = await unlock(a, first.projectId);
  const second = await save(a, await review(a, { key: project.key, typed: [{ type: 'first', text: 'Alan' }] }), project);
  assert.equal(second.keyVersion, 2);
  project = await unlock(a, first.projectId);
  const pasted = steps.fromText('AI says: ' + oldText + '\n=HYPERLINK("' + texts(await steps.read(a.host, second.maskedFileId))[0][0] + '")\nFirst-99');
  const scan = await steps.scan(pasted, project.key);
  assert.equal(scan.counts.unknown, 1);
  await steps.restore(a.call, a.host, pasted, scan, project.matchingCode);
  const file = [...a.google.files.values()].find((f) => /_RESTORED$/.test(f.name));
  assert.deepEqual(texts(await steps.read(a.host, file.id)), [['AI says: Ada and Grace', '=HYPERLINK("Grace and Alan")', 'First-99']]);
});

test('a file the user has not picked cannot be read, and the open document cannot be written', async () => {
  const a = open();
  a.world.picked.delete(ORIGINAL);
  assert.equal(await codeOf(a.host('readDoc')), 'needs-file-access');
  assert.equal(await codeOf(a.host('writeDoc', { fileId: ORIGINAL, requests: [] })), 'bad-request');
});

test('long documents are written in batches', async () => {
  const a = open(json(tab('Main', Array.from({ length: 1500 }, (_, i) => para([run('Line ' + i + ' ', { bold: true }), 'Ada'])))));
  const done = await save(a, await review(a, { typed: [{ type: 'first', text: 'Ada' }] }));
  assert.equal(done.step, 'complete');
  assert.ok(a.sent.filter((x) => x[0] === 'writeDoc').length > 10);
});
