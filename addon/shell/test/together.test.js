/**
 * The Sheets and Docs add-ons used together on one project, and each add-on's list of allowed web
 * addresses. Everything runs over stand-ins for Google. The lock here works by construction, so this
 * does not prove that Google's lock makes the two installed add-ons take turns. Only the live test does.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { FakeGoogle, FakeSheets, serverContext } = require('./sheets-world');
const { shown } = require('./fake-sheets');
const { loadOriginal } = require('../../core/test/helpers');
const flow = require('../shared/panel/flow.js');
const core = require('../../core/dist/pii-core.js');

Object.assign(globalThis, { PiiCore: core, PmuFlow: flow, XLSX: require('../sheets/panel/vendor/xlsx.full.min.js') });
const S = globalThis.PmuSheets = require('../sheets/panel/10-data.js');
globalThis.PmuDocRead = require('../docs/panel/1-read.js');
globalThis.PmuDocWrite = require('../docs/panel/2-write.js');
globalThis.PmuDocx = require('../docs/panel/3-docx.js');
const D = globalThis.PmuDocSteps = require('../docs/panel/4-steps.js');
const { ANN, PASS, para, tab, json, open: openDoc } = require('./docs-harness');

const manifest = (kind) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', kind, 'appsscript.json'), 'utf8'));
/** Google's rule: a URL matches a prefix if it is the same address or lies below it. */
const allowed = (url, prefix) => {
  const p = prefix.replace(/\/$/, '');
  return url === p || (url.startsWith(p) && /^[\/?#]/.test(url.slice(p.length)));
};

/** Ann's Drive, with both add-ons, noting every web address each one asks Google for. */
function world() {
  const g = new FakeGoogle(), s = new FakeSheets(g), used = { sheets: new Set(), docs: new Set() };
  let now = null;
  const note = (url) => { used[now].add(String(url).split('?')[0]); };
  const watch = (object) => { const real = object.fetch.bind(object); object.fetch = (url, ...rest) => { note(url); return real(url, ...rest); }; };
  watch(g); watch(s);
  const as = (kind, fn) => (method, args) => { now = kind; return fn(method, args); };
  return {
    g, s, used,
    sheet(rows) {
      const book = s.original(ANN, 'made-up list');
      book.addTab('List', rows);
      g.files.get(book.file.id).seenBy.add(ANN);
      const ctx = serverContext(g, s, book, ANN), copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
      const ask = (fn) => async (method, args) => {
        flow.safeToSend(args, [PASS]);
        const r = copy(ctx[fn](method, copy(args || {})));
        if (r.ok) return r.value;
        throw flow.PmuError(r.error.code, r.error.message, r.error.details);
      };
      return { call: as('sheets', ask('pmuCall')), host: as('sheets', ask('pmuHost')) };
    },
    doc(text) {
      const a = openDoc(json(tab('Main', [para(text)])), { google: g });
      a.world.hook = (method, url) => { note(url.href); return 0; };
      return { call: as('docs', a.call), host: as('docs', a.host), world: a.world };
    }
  };
}

async function unlock(a, projectId, headFileId) {
  const o = await a.call('openProject', { projectId, headFileId });
  return Object.assign({ passphrase: PASS, key: await core.loadKey(o.keyText, PASS, { projectId, keyVersion: o.keyVersion }) }, o);
}

async function reviewSheet(a, project) {
  const file = await S.readFile(a.host, await a.host('inspectSpreadsheet', {})), choices = {};
  file.tabs.forEach((t) => { choices[t.id] = S.suggestChoices(core, t); });
  const result = await core.maskSource(S.buildSource(core, file, choices), { knownValues: S.hiddenValues(file, choices), reuseEntries: project ? project.key.entries : [] });
  assert.deepEqual(result.leak.blockers, []);
  return async () => {
    const built = await core.buildNextKey(project ? { previous: project.keyText, entries: result.entries, passphrase: PASS } : { projectLabel: 'fall-work', entries: result.entries, passphrase: PASS });
    let written;
    return flow.saveOutput({
      call: a.call, host: a.host, core, passphrase: PASS, project: project || null, built,
      write: async (f) => { written = await S.writeFile(a.host, f.fileId, S.planMasked(core, file, result)); },
      verify: (f) => S.verifyMasked(core, a.host, f.fileId, result, written)
    });
  };
}

async function reviewDoc(a, project, names) {
  const doc = await D.read(a.host);
  const work = { doc, before: await D.fingerprint(doc), key: project.key, rosters: [], typed: names.map((text) => ({ type: 'first', text })), everywhere: [], choices: new Map(), neutral: new Set(), memory: core.freshLabelMemory() };
  work.result = await D.mask(work);
  assert.deepEqual(work.result.leak.blockers, []);
  return async () => {
    const built = await D.nextKey(project, work.result.entries), out = D.output(a.host, work, work.result, work.before);
    return flow.saveOutput({ call: a.call, host: a.host, core, passphrase: PASS, project: project.isNew ? null : project, built, write: out.write, verify: out.verify });
  };
}

const sheetText = (w, id) => { const b = w.s.book(id); return b.tabs.map((t) => [...t.cells.values()].map((x) => shown(x, b))).flat(); };
const docText = async (a, id) => (await D.read(a.host, id)).tabs.flatMap((t) => PmuDocRead.blocks(t).map((b) => b.text));
const codeOf = async (p) => { try { await p; return 'no error'; } catch (e) { return e.pmuCode || 'threw: ' + e.stack; } };

test('several Sheets and Docs share one project, rival saves cannot reuse a label, and the newest key restores them all', async () => {
  const w = world();
  const sheet1 = w.sheet([['First Name', 'Score'], ['Ada', 'high'], ['Grace', 'low']]);
  const run1 = await (await reviewSheet(sheet1))();
  assert.equal(run1.step, 'complete');

  // A Doc and a second Sheet are both reviewed against key version 1, and each finds a new person.
  const doc1 = w.doc('Ada met Alan'), sheet2 = w.sheet([['First Name', 'Score'], ['Zelda', 'high'], ['Ada', 'low']]);
  assert.deepEqual((await doc1.call('listProjects')).map((p) => p.projectId), [run1.projectId], 'the Docs add-on sees the project the Sheets add-on made');
  const saveDoc = await reviewDoc(doc1, await unlock(doc1, run1.projectId, run1.headFileId), ['Alan']);
  const saveSheet = await reviewSheet(sheet2, await unlock(sheet2, run1.projectId, run1.headFileId));
  const run2 = await saveDoc();
  assert.deepEqual([run2.step, run2.keyVersion], ['complete', 2]);
  assert.equal(await codeOf(saveSheet()), 'conflict');
  assert.equal([...w.g.files.values()].filter((f) => /_MASKED$/.test(f.name)).length, 2, 'the losing save made no file');
  const run3 = await (await reviewSheet(sheet2, await unlock(sheet2, run1.projectId, run1.headFileId)))();
  assert.deepEqual([run3.step, run3.keyVersion], ['complete', 3]);

  const doc2 = w.doc('Zelda asked Grace');
  const run4 = await (await reviewDoc(doc2, await unlock(doc2, run1.projectId, run1.headFileId), []))();
  assert.deepEqual([run4.step, run4.keyVersion], ['complete', 3], 'no new label, so no new key version');

  const newest = await unlock(sheet1, run1.projectId, run1.headFileId), entries = newest.key.entries;
  assert.equal(newest.keyVersion, 3);
  assert.equal(new Set(entries.map((e) => e.label)).size, entries.length, 'no label stands for two values');
  assert.deepEqual(entries.map((e) => e.original).sort(), ['Ada', 'Alan', 'Grace', 'Zelda']);

  const label = (name) => entries.find((e) => e.original === name).label;
  assert.ok(sheetText(w, run1.maskedFileId).includes(label('Ada')) && sheetText(w, run3.maskedFileId).includes(label('Ada')));
  assert.deepEqual(await docText(doc1, run2.maskedFileId), [label('Ada') + ' met ' + label('Alan')]);
  const all = sheetText(w, run1.maskedFileId).concat(sheetText(w, run3.maskedFileId), await docText(doc1, run2.maskedFileId), await docText(doc2, run4.maskedFileId)).join('\n');
  assert.ok(!/Ada|Alan|Grace|Zelda/.test(all));

  for (const [a, run, names] of [[sheet1, run1, ['Ada', 'Grace']], [sheet2, run3, ['Zelda', 'Ada']]]) {
    const file = await S.readOutput(a.host, run.maskedFileId);
    const found = await core.scanForUnmask(file.tabs.map((t) => ({ id: t.id, name: t.name, rows: t.text })), newest.key.index);
    const plan = S.planRestored(file, await core.applyUnmask(found, {})), made = await a.call('createRestoredFile', { matchingCode: newest.matchingCode });
    await S.writeFile(a.host, made.fileId, plan);
    S.verifyRestored(plan, await S.readOutput(a.host, made.fileId));
    names.forEach((n) => assert.ok(sheetText(w, made.fileId).includes(n), n));
  }
  for (const [a, run, text] of [[doc1, run2, 'Ada met Alan'], [doc2, run4, 'Zelda asked Grace']]) {
    const masked = await D.read(a.host, run.maskedFileId), restored = await D.restore(a.call, a.host, masked, await D.scan(masked, newest.key), newest.matchingCode);
    assert.deepEqual(await docText(a, /\/d\/([^/]+)\//.exec(restored.url)[1]), [text]);
  }

  // Google refuses any address that is not listed, and does not say whose list counts when an add-on
  // calls the library. So each add-on must list the library's addresses as well as its own.
  for (const kind of ['sheets', 'docs']) {
    const list = manifest(kind).urlFetchWhitelist, urls = [...w.used[kind]];
    assert.ok(urls.some((u) => u.includes('/upload/drive/v3/files')) && urls.some((u) => /\/drive\/v3\/files$/.test(u)), kind + ' used the library');
    assert.deepEqual(urls.filter((u) => !list.some((p) => allowed(u, p))), [], kind + ' asked for an address that is not in its manifest');
  }
});

test('a protected key from the browser app starts a Docs project and keeps its labels', async () => {
  const w = world(), a = w.doc('Ada met Alan'), oldPass = 'the older made-up phrase';
  const text = await loadOriginal(['buildKeyFileText']).buildKeyFileText({
    projectLabel: 'old_code-K7QF', protection: 'passphrase', passphrase: oldPass, entries: [{ type: 'first', label: 'First-7', original: 'Ada', variants: ['Ada'] }]
  });
  const old = await core.loadKey(text, oldPass);
  const project = { isNew: true, projectId: core.makeProjectId(), label: 'moved-work', passphrase: PASS, key: old, importKey: old, canExtend: true };
  const run = await (await reviewDoc(a, project, ['Alan']))();
  assert.equal(run.step, 'complete');
  const opened = await unlock(a, run.projectId, run.headFileId), alan = opened.key.entries.find((e) => e.original === 'Alan').label;
  assert.deepEqual(await docText(a, run.maskedFileId), ['First-7 met ' + alan]);
  assert.notEqual(alan, 'First-7');
  await assert.rejects(D.nextKey(project, opened.key.entries.filter((e) => e.label !== 'First-7')), /First-7 would be missing/);
});
