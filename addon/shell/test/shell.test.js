'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { FakeGoogle } = require('../../library/test/fake-google');
const { fakeSpreadsheet, fakeDocument } = require('./fake-editors');
const flow = require('../shared/panel/flow.js');
const core = require('../../core/dist/pii-core.js');
const { build } = require('../build.js');

const ANN = 'ann@school.example';
const PASS = 'made-up words for tests';
const CONFIG = { libraryScriptId: 'lib', libraryVersion: '3', sheetsScriptId: 's', docsScriptId: 'd', cloudProjectNumber: '123' };
const P1 = '11111111-1111-4111-8111-111111111111', P2 = '22222222-2222-4222-8222-222222222222';
const url = (n) => 'https://docs.google.com/spreadsheets/d/masked_file_' + n + '/edit';
const add = (projectId, n, label) => ({ projectId, label: label || 'Fall roster', keyVersion: n, url: url(n) });

/** One add-on open in one file, with the real server code and the real library over stand-ins. */
function open(kind, google, fileId, more) {
  const g = google || new FakeGoogle();
  const file = (kind === 'docs' ? fakeDocument : fakeSpreadsheet)(fileId || 'original_file_01');
  const library = g.session(ANN, kind);
  const context = {
    PMU_CONFIG: { testBuild: true, addonVersion: 'x', cloudProjectNumber: '1', pickerApiKey: '' }, PmuLibrary: { handle: library.handle },
    Utilities: FakeGoogle.utilities(), SpreadsheetApp: file.app, DocumentApp: file.app
  };
  vm.createContext(context);
  for (const f of ['shared/server/KeyRecord.js', 'shared/server/Main.js', kind + '/Host.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), context, { filename: f });
  if (more) vm.runInContext(more, context);
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const ask = (fn) => (method, args) => new Promise((resolve, reject) => {
    flow.safeToSend(args, [PASS]);
    const r = copy(context[fn](method, copy(args || {})));
    if (r.ok) resolve(r.value); else reject(flow.PmuError(r.error.code, r.error.message, r.error.details));
  });
  return { g, file, context, call: ask('pmuCall'), host: ask('pmuHost') };
}

const codeOf = async (p) => { try { await p; return 'no error'; } catch (e) { return e.pmuCode || 'threw: ' + e.message; } };

for (const kind of ['sheets', 'docs']) {
  test(kind + ': the key record is written, recognized, extended and cleaned up', async () => {
    const a = open(kind);
    assert.deepEqual(await a.host('readKeyRecord'), { record: null, place: null, problems: [] });
    await a.host('addToKeyRecord', add(P1, 1));
    await a.host('addToKeyRecord', add(P1, 2));
    await a.host('addToKeyRecord', add(P1, 2));
    const r = await a.host('addToKeyRecord', add(P2, 3, '=Other "plan"\t1'));
    assert.deepEqual(r.record.projects.map((p) => [p.projectId, p.active, p.outputs.length]), [[P1, false, 2], [P2, true, 1]]);
    assert.ok(r.place);
    await a.host('removeFromKeyRecord', add(P2, 3));
    const left = await a.host('removeFromKeyRecord', add(P1, 1));
    assert.deepEqual(left.record.projects.map((p) => p.projectId), [P1]);
    await a.host('removeFromKeyRecord', add(P1, 2));
    assert.deepEqual(await a.host('readKeyRecord'), { record: null, place: null, problems: [] });
    await a.host('removeFromKeyRecord', add(P1, 2));
    if (kind === 'sheets') assert.deepEqual(a.file.sheets.map((s) => s.name), ['Roster']);
    else assert.equal(a.file.tabs[0].body.items[0].getText(), 'Hello');
  });
}

test('sheets: a key tab holding anything extra is not recognized, so the user is asked', async () => {
  const changes = {
    note: (s) => { s.notes['50,9'] = 'Ada'; }, formula: (s) => { s.formulas['4,0'] = '=A1'; }, text: (s) => { s.cells[20] = ['Ada']; }, column: (s) => { s.cells[1][7] = 'Ada'; },
    edited: (s) => { s.cells[4][3] = '9'; }, number: (s) => { s.cells[4][3] = 1; }, chart: (s) => s.charts.push({}), image: (s) => s.images.push({}),
    dropdown: (s) => { s.validations['30,3'] = {}; }, link: (s) => { s.links['4,0'] = 'https://example.com/ada'; }
  };
  for (const [name, change] of Object.entries(changes)) {
    const a = open('sheets');
    await a.host('addToKeyRecord', add(P1, 1));
    change(a.file.sheets[1]);
    const r = await a.host('readKeyRecord');
    assert.equal(r.record, null, name); assert.equal(r.problems.length, 1, name);
    assert.equal(await codeOf(a.host('addToKeyRecord', add(P1, 2))), 'key-record-unclear', name);
  }
});

test('sheets: a renamed key tab is still recognized; a tab with only the name is not', async () => {
  const a = open('sheets');
  await a.host('addToKeyRecord', add(P1, 1));
  a.file.sheets[1].name = 'Zzz';
  assert.ok((await a.host('readKeyRecord')).record);
  a.file.addTab('PII masking - key record');
  assert.equal((await a.host('readKeyRecord')).problems.length, 1);
  const b = open('sheets');
  await b.host('addToKeyRecord', add(P1, 1));
  b.file.sheets.push(Object.assign(Object.create(Object.getPrototypeOf(b.file.sheets[1])), b.file.sheets[1], { name: 'Copy', id: 99 }));
  assert.match((await b.host('readKeyRecord')).problems[0].reason, /more than one/);
});

test('docs: a key page that was edited, moved into or added to is not recognized', async () => {
  const changes = {
    edited: (b) => { b.items[3].children[0].text += 'x'; }, after: (b) => b.appendParagraph('Ada'), missing: (b) => b.items.splice(4, 1),
    image: (b) => b.items[3].images.push({}), link: (b) => { b.items[2].links[0] = 'https://example.com/ada'; },
    inserted: (b) => { const p = b.appendParagraph('Ada'); b.items.splice(b.items.indexOf(p), 1); b.items.splice(4, 0, p); }
  };
  for (const [name, change] of Object.entries(changes)) {
    const a = open('docs');
    await a.host('addToKeyRecord', add(P1, 1));
    change(a.file.tabs[0].body);
    const r = await a.host('readKeyRecord');
    assert.equal(r.record, null, name); assert.equal(r.problems.length, 1, name);
  }
  const blank = open('docs');
  await blank.host('addToKeyRecord', add(P1, 1));
  blank.file.tabs[0].body.appendParagraph('');
  assert.ok((await blank.host('readKeyRecord')).record);
  const typed = open('docs');
  typed.file.tabs[0].body.appendParagraph('PII masking - key record');
  assert.equal((await typed.host('readKeyRecord')).problems.length, 1);
});

test('docs: the page goes in the last tab, nested tabs included, and is found again after a tab is added', async () => {
  const a = open('docs');
  const child = a.file.makeTab('Child', ['x']);
  a.file.tabs[0].children.push(child);
  await a.host('addToKeyRecord', add(P1, 1));
  assert.ok(child.body.items.length > 1);
  a.file.tabs.push(a.file.makeTab('New', ['y']));
  assert.equal((await a.host('addToKeyRecord', add(P1, 2))).place.tabTitle, 'Child');
});

test('the panel refuses to send a passphrase or unlocked key', () => {
  const blocked = (v) => assert.throws(() => flow.safeToSend(v, [PASS]), (e) => e.pmuCode === 'blocked');
  blocked({ a: ['x ' + PASS] }); blocked({ key: { entries: [] } }); blocked({ passphrase: 'other' }); blocked({ text: '{"entries":[]}' });
  flow.safeToSend({ text: '{"ciphertext":"AAAA"}', list: [1, null] }, [PASS]);
});

const entry = (n, name) => ({ type: 'first', label: 'First-' + n, original: name, variants: [name] });
const quiet = { write: async () => {}, verify: async () => {} };

test('Sheets and Docs save into one project, and the newest key opens with both labels', async () => {
  const s = open('sheets', null, 'original_sheet_1'), d = open('docs', s.g, 'original_doc_001');
  const k1 = await core.buildNextKey({ projectLabel: 'Fall roster', entries: [entry(1, 'Ada')], passphrase: PASS });
  const steps = [];
  const done = await flow.saveOutput(Object.assign({ call: s.call, host: s.host, core, passphrase: PASS, project: null, built: k1, onStep: (x) => steps.push(x) }, quiet));
  assert.deepEqual(steps, ['key-saved', 'file-created', 'file-verified', 'pointer-saved', 'complete']);
  assert.equal(done.step, 'complete');
  let o = await d.call('openProject', { projectId: k1.projectId });
  const k2 = await core.buildNextKey({ previous: o.keyText, entries: [entry(1, 'Ada'), entry(2, 'Ben')], passphrase: PASS });
  await flow.saveOutput(Object.assign({ call: d.call, host: d.host, core, passphrase: PASS, project: o, built: k2 }, quiet));
  o = await s.call('openProject', { projectId: k1.projectId, minKeyVersion: 1 });
  assert.deepEqual((await core.loadKey(o.keyText, PASS, { projectId: o.projectId, keyVersion: 2 })).entries.map((e) => e.label), ['First-1', 'First-2']);
  // A run that needs no new label uses the same key version.
  const again = await flow.saveOutput(Object.assign({ call: s.call, host: s.host, core, passphrase: PASS, project: o, built: null }, quiet));
  assert.equal(again.keyVersion, 2);
  assert.deepEqual((await s.host('readKeyRecord')).record.projects[0].outputs.map((x) => x.keyVersion), [1, 2]);
  const sent = JSON.stringify([...s.g.files.values()].map((f) => [f.name, f.content, f.properties]));
  assert.ok(!sent.includes('Ada') && !sent.includes(PASS));
});

test('a run stopped after any step is never complete, and can be finished or cleaned up', async () => {
  const k1 = await core.buildNextKey({ projectLabel: 'Fall roster', entries: [entry(1, 'Ada')], passphrase: PASS });
  for (const stop of ['key-saved', 'file-created', 'file-verified', 'pointer-saved']) for (const next of ['finish', 'clean up']) {
    const a = open('sheets');
    const o = { call: a.call, host: a.host, core, passphrase: PASS, project: null, built: k1, onStep: (x) => { if (x === stop) throw new Error('stopped'); } };
    await assert.rejects(flow.saveOutput(Object.assign(o, quiet)));
    const run = await a.call('findUnfinishedRun');
    assert.equal(run.step, stop);
    if (next === 'finish') {
      const needsReview = stop === 'key-saved' || stop === 'file-created';
      if (needsReview) assert.equal(await codeOf(flow.continueRun({ call: a.call, host: a.host }, run)), 'needs-review');
      const done = await flow.continueRun(Object.assign({ call: a.call, host: a.host }, needsReview ? quiet : {}), run);
      assert.equal(done.step, 'complete');
      assert.equal((await a.host('readKeyRecord')).record.projects[0].outputs[0].url, done.maskedUrl);
    } else {
      await flow.cleanUp({ call: a.call, host: a.host }, run);
      assert.equal((await a.host('readKeyRecord')).record, null);
    }
    assert.equal(await a.call('findUnfinishedRun'), null);
    assert.equal([...a.g.files.values()].filter((f) => /_MASKED$/.test(f.name) && !f.trashed).length, next === 'finish' ? 1 : 0);
  }
});

test('a failed check of the masked file stops the run before the original is touched', async () => {
  const a = open('sheets');
  const k1 = await core.buildNextKey({ projectLabel: 'Fall roster', entries: [entry(1, 'Ada')], passphrase: PASS });
  await assert.rejects(flow.saveOutput({ call: a.call, host: a.host, core, passphrase: PASS, project: null, built: k1, write: async () => {}, verify: async () => { throw new Error('leak'); } }));
  assert.equal((await a.host('readKeyRecord')).record, null);
  assert.equal((await a.call('findUnfinishedRun')).step, 'file-created');
});

test('an add-on can add host methods but not replace the shared ones', async () => {
  const a = open('sheets', null, null, `function hostMethods_() { return {
    echo: function (args) { return args.x; }, info: function () { return 'replaced'; },
    fail: function () { throw hostError_('mine', 'Plain words'); }, crash: function () { throw new Error('Ada'); }
  }; }`);
  assert.equal(await a.host('echo', { x: 5 }), 5);
  assert.equal((await a.host('info')).kind, 'sheets');
  assert.equal(await codeOf(a.host('fail')), 'mine');
  await assert.rejects(a.host('crash'), (e) => e.pmuCode === 'internal' && !/Ada/.test(e.message));
  assert.equal(await codeOf(open('docs').host('echo')), 'bad-request');
});

test('a chosen file is remembered only for this file, this kind and this choice', async () => {
  const saved = new Map(), pages = [];
  const open1 = (id) => {
    const a = open('docs', null, id);
    a.context.CacheService = { getUserCache: () => ({ put: (k, v) => saved.set(k, v), get: (k) => saved.get(k) || null, remove: (k) => saved.delete(k) }) };
    const page = { setWidth: () => page, setHeight: () => page, append: (t) => pages.push(t) };
    a.context.HtmlService = { createHtmlOutputFromFile: () => page };
    a.context.DocumentApp.getUi = () => ({ showModalDialog() {} });
    return a;
  };
  const a = open1('original_doc_001'), b = open1('original_doc_002');
  const pick = { what: 'sheet', fileId: 'roster_file_0001', name: 'Roster' };
  await a.host('showFileChooser', { what: 'sheet' });
  assert.match(pages[0], /startPicker\("sheet"\)/);
  assert.equal(await a.host('chosenFile', { what: 'sheet' }), null);
  await a.host('saveChosenFile', pick);
  assert.deepEqual(await a.host('chosenFile', { what: 'sheet' }), { fileId: pick.fileId, name: 'Roster' });
  assert.equal(await a.host('chosenFile', { what: 'doc' }), null);
  assert.equal(await b.host('chosenFile', { what: 'sheet' }), null);
  await a.host('showFileChooser', { what: 'sheet' });
  assert.equal(await a.host('chosenFile', { what: 'sheet' }), null);
  assert.equal(await codeOf(a.host('showFileChooser', { what: '"x' })), 'bad-request');
  assert.equal(await codeOf(a.host('saveChosenFile', { what: 'doc', fileId: 'x y', name: '' })), 'bad-request');
});

test('workflow files are built in, with outside libraries first, for their own add-on only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmu-'));
  fs.mkdirSync(path.join(dir, 'src/sheets/panel/vendor'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/sheets/panel/vendor/z.js'), 'var VENDOR_MARK = "</script>";');
  fs.writeFileSync(path.join(dir, 'src/sheets/panel/a.js'), 'var SCREEN_MARK = 1;');
  const out = build('production', { config: CONFIG, source: path.join(dir, 'src'), out: path.join(dir, 'out') });
  const sheets = fs.readFileSync(path.join(out, 'sheets/Panel.html'), 'utf8'), docs = fs.readFileSync(path.join(out, 'docs/Panel.html'), 'utf8');
  const at = ['var PmuShell', 'VENDOR_MARK = "<\\/script>"', 'SCREEN_MARK'].map((x) => sheets.indexOf(x));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
  assert.ok(!/VENDOR_MARK|SCREEN_MARK/.test(docs));
  fs.rmSync(dir, { recursive: true });
});

test('the builds are complete, narrow in permissions, and production has no test tools', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmu-'));
  for (const env of ['test', 'production']) {
    const out = build(env, { config: CONFIG, out: path.join(dir, env) });
    const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
    assert.equal(fs.existsSync(path.join(out, 'library', 'Diagnostics.js')), env === 'test');
    for (const kind of ['sheets', 'docs']) {
      const panel = read(kind + '/Panel.html');
      assert.equal(panel.includes('lockTestStep'), env === 'test');
      assert.ok(!/\{\{/.test(panel + read(kind + '/Picker.html')));
      assert.equal((panel.match(/<script/g) || []).length, (panel.match(/<\/script>/g) || []).length);
      assert.ok(!/<script[^>]+src=/.test(panel), 'the panel loads no outside script');
      // Google's own picker is the only outside script, in its own window.
      assert.deepEqual(read(kind + '/Picker.html').match(/src="[^"]+"/g), ['src="https://apis.google.com/js/api.js"']);
      const m = JSON.parse(read(kind + '/appsscript.json'));
      assert.deepEqual(m.oauthScopes.map((s) => s.split('/').pop()).sort(), ['drive.file', kind === 'docs' ? 'documents.currentonly' : 'spreadsheets.currentonly', 'script.container.ui', 'script.external_request'].sort());
      assert.equal(m.dependencies.libraries[0].version, '3'); assert.equal(m.exceptionLogging, 'NONE');
      for (const block of panel.match(/<script>[\s\S]*?<\/script>/g)) new vm.Script(block.slice(8, -9));
    }
    for (const kind of ['library', 'sheets', 'docs']) for (const f of fs.readdirSync(path.join(out, kind))) if (f.endsWith('.js')) assert.ok(!/console\.|Logger\./.test(read(kind + '/' + f)), f);
  }
  assert.throws(() => build('production', { config: Object.assign({}, CONFIG, { libraryVersion: 'HEAD' }), out: path.join(dir, 'x') }), /numbered/);
  fs.rmSync(dir, { recursive: true });
});
