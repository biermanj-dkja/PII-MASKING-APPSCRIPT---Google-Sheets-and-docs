'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeGoogle } = require('./fake-google');
const core = require('../../core/dist/pii-core.js');

const PASS = 'made-up words for tests';
const ANN = 'ann@school.example', BO = 'bo@school.example';
const SHEET = { kind: 'sheets', sourceFileId: 'original_sheet_01' };
const DOC = { kind: 'docs', sourceFileId: 'original_doc_0001' };
const names = ['Ada', 'Ben', 'Cleo', 'Dev', 'Esme'];
const entries = (list) => list.map((n, i) => ({ type: 'first', label: 'First-' + (i + 1), original: n, variants: [n] }));

// Key derivation is slow, so keys are built once: a first key, and two rival second keys.
let K;
test.before(async () => {
  const projectId = core.makeProjectId();
  const k1 = await core.buildNextKey({ projectId, projectLabel: 'Fall röster', entries: entries(['Ada']), passphrase: PASS });
  const next = (previous, list) => core.buildNextKey({ previous: previous.object, entries: entries(list), passphrase: PASS });
  const k2a = await next(k1, ['Ada', 'Ben']);
  const k2b = await next(k1, ['Ada', 'Cleo']);
  const k3 = await next(k2a, ['Ada', 'Ben', 'Dev']);
  K = { projectId, k1, k2a, k2b, k3 };
});

const commit = (built, base) => ({ projectId: built.projectId, keyVersion: built.keyVersion, text: built.text, digest: built.digest, baseDigest: base ? base.digest : null });
const codeOf = (fn) => { try { fn(); } catch (e) { return e.code || 'threw: ' + e.message; } return 'no error'; };
const headOf = (g) => JSON.parse(g.byType('project-head')[0].content);
function setup() { const g = new FakeGoogle(); return { g, sheets: g.session(ANN, 'sheets'), docs: g.session(ANN, 'docs'), bo: g.session(BO, 'sheets') }; }
/** Ann shares the project folder with Bo, who picks the folder and then the record. */
function shareWithBo(g, role) {
  const folder = g.byType('project-folder')[0], head = g.byType('project-head')[0];
  g.share(folder.id, BO, role); g.pick(folder.id, BO); g.pick(head.id, BO);
}

test('the digest matches the one PiiCore computes', () => {
  const { sheets } = setup();
  assert.equal(sheets.context.keyDigest_(K.k1.text), K.k1.digest);
});

test('a first save makes a private folder, a record and one version file', () => {
  const { g, sheets } = setup();
  const r = sheets.call('commitKey', commit(K.k1), SHEET);
  assert.equal(r.keyVersion, 1); assert.equal(r.step, 'key-saved'); assert.match(r.matchingCode, /^[A-Z2-9]{4}$/);
  assert.equal(r.savedText, K.k1.text);
  assert.equal(g.byType('key-version').length, 1);
  const folder = g.byType('project-folder')[0];
  assert.equal(folder.properties.pmuHead, g.byType('project-head')[0].id);
  assert.deepEqual(folder.shares, []);
  const open = sheets.call('openProject', { projectId: K.projectId });
  assert.equal(open.keyText, K.k1.text); assert.equal(open.canExtend, true); assert.equal(open.sharing.isPrivate, true);
});

test('new files stay private even when the school shares new files by default', () => {
  const { g, sheets } = setup();
  g.domainSharesByDefault = true;
  const r = sheets.call('commitKey', commit(K.k1), SHEET);
  sheets.call('createMaskedFile', r, SHEET);
  for (const f of g.files.values()) assert.deepEqual(f.shares, [], f.name);
});

test('no request or stored file holds a name, and no unencrypted or odd key is accepted', () => {
  const { g, sheets } = setup();
  const good = commit(K.k1);
  const change = (edit) => { const k = JSON.parse(K.k1.text); edit(k); return Object.assign({}, good, { text: JSON.stringify(k) }); };
  assert.equal(codeOf(() => sheets.call('commitKey', change((k) => { k.entries = entries(['Ada']); }), SHEET)), 'bad-key');
  assert.equal(codeOf(() => sheets.call('commitKey', change((k) => { k.protection = 'none'; }), SHEET)), 'bad-key');
  assert.equal(codeOf(() => sheets.call('commitKey', change((k) => { k.version = 1; }), SHEET)), 'bad-key');
  assert.equal(codeOf(() => sheets.call('commitKey', change((k) => { k.iterations = 1000; }), SHEET)), 'bad-key');
  assert.equal(codeOf(() => sheets.call('commitKey', change((k) => { k.updated = '2020-01-01T00:00:00.000Z'; }), SHEET)), 'bad-request');
  assert.equal(g.files.size, 0);
  sheets.call('commitKey', good, SHEET);
  for (const f of g.files.values()) assert.ok(!/Ada|original_sheet/.test(JSON.stringify(f)), f.name);
});

test('Docs and Sheets see the same projects and folders for one user', () => {
  const { g, sheets, docs } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  const list = docs.call('listProjects');
  assert.equal(list.length, 1); assert.equal(list[0].label, 'Fall röster');
  const a = sheets.call('outputFolderStatus', { type: 'masked' }), b = docs.call('outputFolderStatus', { type: 'masked' });
  assert.equal(a.url, b.url); assert.equal(g.byType('folder-masked').length, 1);
});

test('of two rival second versions, one is saved and the other must review again', () => {
  const { g, sheets, docs } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  docs.call('commitKey', commit(K.k2a, K.k1), DOC);
  assert.equal(codeOf(() => sheets.call('commitKey', commit(K.k2b, K.k1), SHEET)), 'conflict');
  assert.equal(headOf(g).latest.digest, K.k2a.digest);
  assert.equal(g.byType('key-version').length, 2);
  assert.equal(codeOf(() => sheets.call('startRun', { projectId: K.projectId, keyDigest: K.k1.digest }, SHEET)), 'conflict');
});

test('a rival arriving at any moment of a save waits, and changes nothing', () => {
  let moments = 0;
  for (let n = 1; ; n++) {
    const { g, sheets, docs } = setup();
    sheets.call('commitKey', commit(K.k1), SHEET);
    const at = g.fetches + n;
    let rival = null;
    g.hook = () => { if (g.fetches === at && !rival) { rival = 'started'; rival = codeOf(() => docs.call('commitKey', commit(K.k2b, K.k1), DOC)); } };
    sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
    if (!rival) break;
    moments++;
    assert.equal(rival, 'busy');
    assert.equal(headOf(g).latest.digest, K.k2a.digest);
  }
  assert.ok(moments >= 6, String(moments));
});

test('without a working lock, rivals are still caught instead of both succeeding', () => {
  // This is a backstop, not a replacement: it cannot catch a rival it cannot see, such as a colleague's file.
  for (let n = 1; ; n++) {
    const { g, sheets, docs } = setup();
    sheets.call('commitKey', commit(K.k1), SHEET);
    g.lockBroken = true;
    const at = g.fetches + n;
    let rival = null;
    g.hook = () => { if (g.fetches === at && !rival) { rival = 'started'; rival = codeOf(() => docs.call('commitKey', commit(K.k2b, K.k1), DOC)); } };
    const mine = codeOf(() => sheets.call('commitKey', commit(K.k2a, K.k1), SHEET));
    if (!rival) break;
    assert.ok(mine !== 'no error' || rival !== 'no error', 'both succeeded at request ' + n);
  }
});

/** Stops the script at request n, before or after Drive did the work, as a crash or lost connection would. */
function killAt(g, n, when) {
  const at = g.fetches + n;
  let dead = false;
  const die = () => { if (dead || g.fetches >= at) { dead = true; throw new Error('killed'); } };
  if (when === 'before') g.hook = die; else { g.hook = () => { if (dead) throw new Error('killed'); }; g.afterHook = die; }
  return () => { g.hook = g.afterHook = null; return dead; };
}

for (const when of ['before', 'after']) {
  test('a first save stopped at any request (' + when + ' Drive acts) can simply be sent again', () => {
    for (let n = 1; ; n++) {
      const { g, sheets } = setup();
      const revive = killAt(g, n, when);
      const first = sheets.handle('commitKey', commit(K.k1), SHEET);
      if (!revive()) break;
      assert.equal(first.ok, false);
      const r = sheets.handle('commitKey', commit(K.k1), SHEET);
      if (!r.ok) {
        // Allowed only as a clear stop: two records exist because the answer to a create was lost.
        assert.equal(r.error.code, 'head-duplicate', 'request ' + n + ': ' + r.error.message);
        continue;
      }
      const h = headOf(g);
      assert.equal(h.latest.digest, K.k1.digest); assert.equal(h.pending, null); assert.equal(h.runs.length, 1);
    }
  });

  test('a later save stopped at any request (' + when + ' Drive acts) is finished or absent, never half done', () => {
    for (let n = 1; ; n++) {
      const { g, sheets, docs } = setup();
      sheets.call('commitKey', commit(K.k1), SHEET);
      const revive = killAt(g, n, when);
      sheets.handle('commitKey', commit(K.k2a, K.k1), SHEET);
      if (!revive()) break;
      // The other add-on opens the project next.
      const open = docs.call('openProject', { projectId: K.projectId });
      assert.ok([K.k1.digest, K.k2a.digest].includes(open.keyDigest)); assert.equal(open.canExtend, true);
      assert.equal(headOf(g).pending, null);
      // The first add-on sends its save again.
      const r = sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
      assert.equal(r.keyVersion, 2);
      const h = headOf(g);
      assert.equal(h.versions.length, 2); assert.equal(h.runs.length, 2);
      for (const v of h.versions) assert.ok(g.files.get(v.fileId));
    }
  });
}

test('sending an old save again after a newer version returns the first result', () => {
  const { g, sheets } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  const a = sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
  sheets.call('commitKey', commit(K.k3, K.k2a), SHEET);
  const again = sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
  assert.equal(again.runId, a.runId); assert.equal(again.savedText, K.k2a.text);
  assert.equal(headOf(g).versions.length, 3);
});

test('a masked file cannot exist before its key is saved, and steps cannot be skipped', () => {
  const { g, sheets } = setup();
  assert.equal(codeOf(() => sheets.call('createMaskedFile', { projectId: K.projectId, runId: 'a'.repeat(32) }, SHEET)), 'project-unreachable');
  const r = sheets.call('commitKey', commit(K.k1), SHEET);
  const id = { projectId: r.projectId, runId: r.runId };
  const step = (s) => sheets.call('advanceRun', Object.assign({ step: s }, id), SHEET);
  for (const s of ['file-verified', 'pointer-saved', 'complete']) assert.equal(codeOf(() => step(s)), 'wrong-step');
  assert.equal(codeOf(() => sheets.call('createMaskedFile', id, DOC)), 'wrong-original');
  const f = sheets.call('createMaskedFile', id, SHEET);
  assert.match(f.name, /^Fall röster_code-[A-Z2-9]{4}_[0-9a-f]{24}_MASKED$/);
  const stored = g.files.get(f.fileId);
  assert.ok(!JSON.stringify(stored).includes(K.projectId), 'project ID must stay out of the masked file');
  assert.equal(codeOf(() => step('complete')), 'wrong-step');
  step('file-verified'); step('file-verified'); step('pointer-saved');
  assert.equal(sheets.call('findUnfinishedRun', {}, SHEET).step, 'pointer-saved');
  assert.equal(step('complete').step, 'complete');
  assert.equal(sheets.call('findUnfinishedRun', {}, SHEET), null);
});

test('creating the masked file again after an interruption at any request leaves one file', () => {
  for (const when of ['before', 'after']) for (let n = 1; ; n++) {
    const { g, sheets } = setup();
    const r = sheets.call('commitKey', commit(K.k1), SHEET);
    const revive = killAt(g, n, when);
    sheets.handle('createMaskedFile', r, SHEET);
    if (!revive()) break;
    assert.notEqual(sheets.call('findUnfinishedRun', {}, SHEET).step, 'complete');
    const f = sheets.call('createMaskedFile', r, SHEET);
    const live = [...g.files.values()].filter((x) => /_MASKED$/.test(x.name) && !x.trashed);
    assert.deepEqual(live.map((x) => x.id), [f.fileId]);
  }
});

test('clean up trashes the partial file and keeps the key', () => {
  const { g, sheets } = setup();
  const r = sheets.call('commitKey', commit(K.k1), SHEET);
  const f = sheets.call('createMaskedFile', r, SHEET);
  sheets.call('cleanUpRun', r, SHEET);
  assert.equal(g.files.get(f.fileId).trashed, true);
  assert.equal(sheets.call('findUnfinishedRun', {}, SHEET), null);
  assert.equal(sheets.call('openProject', { projectId: K.projectId }).keyVersion, 1);
});

test('a shared Masked folder stops new files until a private one is chosen', () => {
  const { g, sheets, docs } = setup();
  const r = sheets.call('commitKey', commit(K.k1), SHEET);
  sheets.call('outputFolderStatus', { type: 'masked' });
  const old = g.byType('folder-masked')[0];
  g.share(old.id, BO, 'reader');
  let error;
  try { sheets.call('createMaskedFile', r, SHEET); } catch (e) { error = e; }
  assert.equal(error.code, 'folder-not-private'); assert.equal(error.details.sharedWith[0].who, BO);
  assert.equal(sheets.call('replaceOutputFolder', { type: 'masked' }).sharing.isPrivate, true);
  const f = sheets.call('createMaskedFile', r, SHEET);
  assert.notEqual(g.files.get(f.fileId).parents[0], old.id);
  assert.equal(old.trashed, false); assert.equal(old.shares.length, 1);
  assert.equal(docs.call('outputFolderStatus', { type: 'masked' }).sharing.isPrivate, true);
});

test('when Google does not say who can open a folder, it does not count as private', () => {
  const { g, sheets } = setup();
  const r = sheets.call('commitKey', commit(K.k1), SHEET);
  g.hidePermissions = true;
  assert.equal(codeOf(() => sheets.call('createMaskedFile', r, SHEET)), 'folder-not-private');
});

test('a colleague gets in only after the owner shares, and picks the folder and record once', () => {
  const { g, sheets, bo } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  const folder = g.byType('project-folder')[0], head = g.byType('project-head')[0];
  assert.deepEqual(bo.call('listProjects'), []);
  assert.equal(codeOf(() => bo.call('openProject', { projectId: K.projectId })), 'project-unreachable');
  g.share(folder.id, BO, 'writer');
  assert.equal(codeOf(() => bo.call('openProject', { projectId: K.projectId })), 'project-unreachable');
  g.pick(folder.id, BO);
  assert.equal(bo.call('checkPickedFolder', { folderId: folder.id }).needsRecordPick, true);
  g.pick(head.id, BO);
  assert.equal(bo.call('confirmPickedRecord', { projectId: K.projectId, headFileId: head.id }).label, 'Fall röster');
  // Ann saves a new version. Bo reads it without picking anything again.
  sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
  assert.equal(bo.call('openProject', { projectId: K.projectId }).keyText, K.k2a.text);
  // Bo extends it and owns that version file; Ann then reads it.
  const mine = { kind: 'sheets', sourceFileId: 'bo_original_0001' };
  const r = bo.call('commitKey', commit(K.k3, K.k2a), mine);
  assert.equal(g.byType('key-version').find((f) => f.properties.pmuVersion === '3').owner, BO);
  assert.equal(sheets.call('openProject', { projectId: K.projectId }).keyText, K.k3.text);
  // Bo's masked file is Bo's own and private.
  const f = g.files.get(bo.call('createMaskedFile', r, mine).fileId);
  assert.equal(f.owner, BO); assert.deepEqual(g.sharesOf(f), []);
  // Older versions made by the other person are reported plainly.
  assert.equal(codeOf(() => bo.call('getKeyVersion', { projectId: K.projectId, keyVersion: 1 })), 'version-unavailable');
  assert.equal(sheets.call('getKeyVersion', { projectId: K.projectId, keyVersion: 1 }).text, K.k1.text);
});

test('a colleague with view access can restore but not extend', () => {
  const { g, sheets, bo } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  shareWithBo(g, 'reader');
  const o = bo.call('openProject', { projectId: K.projectId });
  assert.equal(o.canExtend, false); assert.equal(o.keyText, K.k1.text);
  assert.notEqual(codeOf(() => bo.call('commitKey', commit(K.k2a, K.k1), SHEET)), 'no error');
  assert.equal(headOf(g).latest.digest, K.k1.digest);
});

test('a colleague can finish a save the owner left half done', () => {
  const { g, sheets, bo } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  shareWithBo(g, 'writer');
  g.hook = () => { if (headOf(g).pending) throw new Error('killed'); };
  sheets.handle('commitKey', commit(K.k2a, K.k1), SHEET);
  g.hook = null;
  assert.ok(headOf(g).pending);
  assert.equal(bo.call('openProject', { projectId: K.projectId }).keyVersion, 2);
});

test('a rolled-back, edited, copied or trashed record never extends a key', () => {
  const { g, sheets } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  const head = g.byType('project-head')[0], before = head.content;
  sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
  const now = head.content;
  head.content = before;
  assert.equal(sheets.call('openProject', { projectId: K.projectId }).canExtend, false);
  assert.equal(codeOf(() => sheets.call('commitKey', commit(K.k2b, K.k1), SHEET)), 'head-behind');
  // Even if no version file is visible, the original's own key record gives it away.
  g.byType('key-version')[1].trashed = true;
  assert.equal(sheets.call('openProject', { projectId: K.projectId, minKeyVersion: 2 }).canExtend, false);
  head.content = now.replace('"revision"', '"extra":1,"revision"');
  assert.equal(codeOf(() => sheets.call('openProject', { projectId: K.projectId })), 'head-damaged');
  head.content = 'not json';
  assert.equal(codeOf(() => sheets.call('openProject', { projectId: K.projectId })), 'head-damaged');
  head.content = now;
  const copy = g.add({ name: 'copy', mimeType: 'application/json', properties: head.properties }, now, ANN, true);
  assert.equal(codeOf(() => sheets.call('openProject', { projectId: K.projectId, headFileId: copy.id })), 'head-copy');
  g.userProps.clear();
  const fresh = g.session(ANN, 'sheets');
  assert.equal(fresh.call('listProjects')[0].hasCopies, true);
  assert.equal(codeOf(() => fresh.call('openProject', { projectId: K.projectId })), 'head-duplicate');
  head.trashed = true;
  assert.equal(codeOf(() => fresh.call('openProject', { projectId: K.projectId, headFileId: head.id })), 'head-trashed');
});

test('a deleted version file can be written again from the record, and a changed one is refused', () => {
  const { g, sheets } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  sheets.call('commitKey', commit(K.k2a, K.k1), SHEET);
  const [v1, v2] = g.byType('key-version');
  assert.equal(sheets.call('resaveLatestKey', { projectId: K.projectId }).resaved, false);
  g.files.delete(v2.id);
  assert.equal(sheets.call('openProject', { projectId: K.projectId }).keyText, K.k2a.text);
  assert.equal(sheets.call('resaveLatestKey', { projectId: K.projectId }).resaved, true);
  assert.equal(g.files.get(headOf(g).latest.fileId).content, K.k2a.text);
  v1.content = K.k2b.text;
  assert.equal(codeOf(() => sheets.call('getKeyVersion', { projectId: K.projectId, keyVersion: 1 })), 'version-changed');
});

test('Drive errors are plain, are retried only when safe, and never leak details', () => {
  const { g, sheets } = setup();
  sheets.call('commitKey', commit(K.k1), SHEET);
  let left = 2;
  g.hook = (i) => (i.method === 'get' && left-- > 0 ? { code: 503 } : null);
  assert.equal(sheets.call('listProjects').length, 1);
  let posts = 0;
  g.hook = (i) => { if (i.method === 'post') { posts++; return { code: 503 }; } return null; };
  assert.equal(codeOf(() => sheets.call('replaceOutputFolder', { type: 'masked' })), 'drive-unavailable');
  assert.equal(posts, 1);
  g.hook = () => ({ code: 400, body: 'secret detail' });
  const r = sheets.handle('listProjects');
  assert.equal(r.error.code, 'drive-refused'); assert.ok(!JSON.stringify(r).includes('secret'));
  assert.equal(sheets.handle('constructor').error.code, 'bad-request');
});

test('a very large key is refused before anything is changed', () => {
  const { g, sheets } = setup();
  const k = JSON.parse(K.k1.text); k.ciphertext = 'A'.repeat(2000004);
  assert.equal(codeOf(() => sheets.call('commitKey', Object.assign(commit(K.k1), { text: JSON.stringify(k) }), SHEET)), 'project-too-large');
  assert.equal(g.files.size, 0);
});

test('restored files go to their own private folder', () => {
  const { g, sheets } = setup();
  const f = g.files.get(sheets.call('createRestoredFile', { matchingCode: 'K7QF' }, SHEET).fileId);
  assert.match(f.name, /^real-names_code-K7QF_[0-9a-f]{24}_RESTORED$/);
  assert.equal(g.files.get(f.parents[0]).properties.pmuType, 'folder-restored');
});

test('only "handle" is public', () => {
  const { sheets } = setup();
  const functions = Object.keys(sheets.context).filter((k) => typeof sheets.context[k] === 'function' && !k.endsWith('_'));
  assert.deepEqual(functions, ['handle']);
});
