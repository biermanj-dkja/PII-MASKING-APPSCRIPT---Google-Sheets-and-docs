// Project keys: format version 2, reading version 1, growing, and refusing anything unsafe.
// Every name, ID and passphrase here is made up.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadCore, loadOriginal } = require('./helpers.js');

const PiiCore = loadCore();
const I = PiiCore.internals;
const PASS = 'maple river candle orbit';
const entry = (type, label, original, variants) => ({ type, label, original, variants: variants || [original] });
const ENTRIES = [entry('first', 'First-1', 'Joe', ['Joe', 'JOE']), entry('first', 'First-2', 'José'), entry('id', 'ID-1', '00123'), entry('email', 'Email-1@masked.example', 'joe@school.example.edu')];
const more = (...x) => ENTRIES.concat(x);
const first = PiiCore.buildNextKey({ projectLabel: 'fall-roster', entries: ENTRIES, passphrase: PASS });
const edit = (obj, change) => { const o = structuredClone(obj); change(o); return o; };
const flip = (b64) => { const b = I.bytesFromStrictBase64(b64); b[0] ^= 1; return I.base64FromBytes(b); };
const userError = (re) => (e) => { assert.ok(e instanceof PiiCore.UserError, 'internal error: ' + e.stack); assert.match(e.message, re); return true; };

test('version 2 has exactly the documented fields and shows no secret', async () => {
  const k = await first;
  assert.deepStrictEqual(Object.keys(k.object), ['format', 'version', 'protection', 'projectId', 'keyVersion', 'projectLabel', 'created', 'updated', 'iterations', 'salt', 'iv', 'ciphertext']);
  assert.strictEqual(k.object.version, 2);
  assert.strictEqual(k.keyVersion, 1);
  assert.ok(PiiCore.isProjectId(k.projectId));
  for (const secret of ['Joe', 'José', '00123', 'school.example', PASS, 'maple']) assert.ok(!k.text.includes(secret), secret);
  const back = await PiiCore.loadKey(k.text, PASS, { projectId: k.projectId, keyVersion: 1 });
  assert.deepStrictEqual(back.entries, ENTRIES);
});

test('the authenticated data is the documented list, so another program could open a key', async () => {
  const { object: k } = await first;
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(PASS), 'PBKDF2', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(k.salt, 'base64'), iterations: 600000 }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const aad = JSON.stringify([k.format, k.version, k.protection, k.projectId, k.keyVersion, k.projectLabel, k.created, k.updated, k.iterations, k.salt]);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(k.iv, 'base64'), additionalData: enc.encode(aad) }, aes, Buffer.from(k.ciphertext, 'base64'));
  assert.deepStrictEqual(JSON.parse(new TextDecoder().decode(plain)), ENTRIES);
});

test('changing any authenticated field, the IV or the ciphertext makes unlocking fail', async () => {
  const { object } = await first;
  const changes = {
    projectId: (o) => { o.projectId = PiiCore.makeProjectId(); },
    keyVersion: (o) => { o.keyVersion = 2; },
    projectLabel: (o) => { o.projectLabel += 'x'; },
    created: (o) => { o.created = '2026-01-01T00:00:00.000Z'; },
    updated: (o) => { o.updated = '2026-01-01T00:00:00.000Z'; },
    salt: (o) => { o.salt = flip(o.salt); },
    iv: (o) => { o.iv = flip(o.iv); },
    ciphertext: (o) => { o.ciphertext = flip(o.ciphertext); }
  };
  await Promise.all(Object.keys(changes).map((f) => assert.rejects(PiiCore.loadKey(edit(object, changes[f]), PASS), userError(/couldn't be unlocked/), f)));
  await assert.rejects(PiiCore.loadKey(object, PASS + ' '), userError(/couldn't be unlocked/));
});

test('a malformed version 2 key is refused before any key derivation', async () => {
  const { object } = await first;
  const bad = [
    [(o) => { o.protection = 'none'; }, /exactly "passphrase"/],
    [(o) => { o.protection = 'none'; o.entries = []; delete o.salt; delete o.iv; delete o.iterations; delete o.ciphertext; }, /exactly "passphrase"/],
    [(o) => { o.entries = ENTRIES; }, /readable list of labels/],
    [(o) => { delete o.protection; }, /early test version/],
    [(o) => { delete o.projectId; }, /missing: projectId/],
    [(o) => { delete o.keyVersion; }, /missing: keyVersion/],
    [(o) => { o.note = 'x'; }, /doesn't recognize: note/],
    [(o) => { o.projectId = o.projectId.toUpperCase() + 'A'; }, /project ID/],
    [(o) => { o.keyVersion = 0; }, /key version/], [(o) => { o.keyVersion = 1.5; }, /key version/], [(o) => { o.keyVersion = '1'; }, /key version/],
    [(o) => { o.projectLabel = ' '; }, /label is empty/],
    [(o) => { o.updated = '2026-01-01'; }, /"updated"/],
    [(o) => { o.iterations = 1; }, /600000/], [(o) => { o.iterations = 1e12; }, /600000/],
    [(o) => { o.salt = I.base64FromBytes(new Uint8Array(15)); }, /exactly 16 bytes/],
    [(o) => { o.iv = I.base64FromBytes(new Uint8Array(16)); }, /exactly 12 bytes/],
    [(o) => { o.ciphertext = 'AAAA'; }, /too short/], [(o) => { o.ciphertext += ' '; }, /base64/],
    [(o) => { o.version = 3; }, /different version/]
  ];
  const before = I.cryptoStats.derivations;
  for (const [change, message] of bad) await assert.rejects(PiiCore.loadKey(edit(object, change), PASS), userError(message));
  assert.strictEqual(I.cryptoStats.derivations, before);
});

test('version 1 keys made by the browser app can be read, with and without a passphrase', async () => {
  const app = loadOriginal(['buildKeyFileText']);
  for (const protection of ['none', 'passphrase']) {
    const text = await app.buildKeyFileText({ projectLabel: 'old_code-K7QF', entries: ENTRIES, protection, passphrase: PASS });
    const k = await PiiCore.loadKey(text, protection === 'none' ? undefined : PASS);
    assert.deepStrictEqual([k.version, k.projectId, k.keyVersion, k.protection], [1, null, null, protection]);
    assert.deepStrictEqual(k.entries, ENTRIES);
    // Its labels can start a new project, which is always protected.
    const next = await PiiCore.buildNextKey({ importKey: k, projectLabel: 'moved', entries: more(entry('id', 'ID-2', '7')), passphrase: PASS });
    assert.deepStrictEqual([next.keyVersion, next.addedCount, next.object.protection], [1, 1, 'passphrase']);
    await assert.rejects(PiiCore.buildNextKey({ importKey: k, projectLabel: 'moved', entries: ENTRIES.slice(1), passphrase: PASS }), userError(/First-1 would be missing/));
  }
});

test('a passphrase is always required, with at least 12 characters', async () => {
  for (const passphrase of [undefined, '', 'short', 'elevenchars']) {
    await assert.rejects(PiiCore.buildNextKey({ projectLabel: 'x', entries: [], passphrase }), userError(/at least 12/));
  }
  assert.ok(PiiCore.checkNewPassphrase('🍎'.repeat(12), '🍎'.repeat(12)).ok);
  assert.ok(!PiiCore.checkNewPassphrase('🍎'.repeat(11), '🍎'.repeat(11)).ok);
  assert.match(PiiCore.checkNewPassphrase(PASS, PASS + ' ').error, /don't match/);
  assert.match(PiiCore.checkNewPassphrase(PASS + ' ', PASS + ' ').spaceHint, /Spaces count/);
});

test('extending keeps the project, its label, its start date and its passphrase', async () => {
  const k1 = await first;
  const k2 = await PiiCore.buildNextKey({ previous: k1.text, projectLabel: 'ignored', entries: more(entry('first', 'First-3', 'Ann')), passphrase: PASS });
  assert.deepStrictEqual([k2.projectId, k2.projectLabel, k2.object.created, k2.keyVersion, k2.addedCount], [k1.projectId, 'fall-roster', k1.object.created, 2, 1]);
  assert.notStrictEqual(k2.object.salt, k1.object.salt);
  assert.notStrictEqual(k2.object.iv, k1.object.iv);
  const skipped = await PiiCore.buildNextKey({ previous: k1.object, keyVersion: 7, entries: ENTRIES, passphrase: PASS });
  assert.strictEqual(skipped.keyVersion, 7);
  await assert.rejects(PiiCore.buildNextKey({ previous: k1.text, entries: ENTRIES, passphrase: 'another long passphrase' }), userError(/couldn't be unlocked/));
  await assert.rejects(PiiCore.buildNextKey({ previous: k1.text, keyVersion: 1, entries: ENTRIES, passphrase: PASS }), /above the previous/);
  await assert.rejects(PiiCore.buildNextKey({ previous: k1.text, projectId: PiiCore.makeProjectId(), entries: ENTRIES, passphrase: PASS }), userError(/different project/));
});

test('a key only grows', async () => {
  const k1 = await first;
  const build = (entries) => PiiCore.buildNextKey({ previous: k1.text, entries, passphrase: PASS });
  const swap = (i, e) => ENTRIES.map((x, j) => (j === i ? e : x));
  await assert.rejects(build(ENTRIES.slice(0, 3)), userError(/Email-1@masked\.example would be missing/));
  await assert.rejects(build(swap(1, entry('first', 'First-2', 'Ann'))), userError(/First-2 would stand for something else/));
  await assert.rejects(build(swap(0, entry('first', 'First-1', 'Joe'))), userError(/known spelling for First-1/));
  await assert.rejects(build(swap(1, entry('first', 'First-9', 'José'))), userError(/First-2 would be missing/));
  // A gap left in an older key is never filled: an earlier file may have used that number.
  const gap = [entry('last', 'Last-1', 'Lee'), entry('last', 'Last-5', 'Kim')];
  assert.throws(() => I.checkKeyGrowth(gap, gap.concat(entry('last', 'Last-3', 'Park'))), userError(/reuse an older number/));
  assert.strictEqual(I.checkKeyGrowth(gap, gap.concat(entry('last', 'Last-6', 'Park'))), 1);
});

test('broken entries are refused when building and inside a correctly encrypted key', async () => {
  const bad = [
    [[entry('nick', 'First-1', 'Joe')], /unknown type/], [[entry('first', 'Last-1', 'Joe')], /doesn't fit/], [[entry('first', 'First-1', ' ')], /no original/],
    [[entry('first', 'First-1', 'Joe'), entry('first', 'First-1', 'Ann')], /same label/], [[entry('first', 'First-1', 'Joe'), entry('first', 'First-2', 'Joe')], /two labels/]
  ];
  for (const [entries, message] of bad) {
    await assert.rejects(PiiCore.buildNextKey({ projectLabel: 'x', entries, passphrase: PASS }), userError(message));
    const text = await loadOriginal(['buildKeyFileText']).buildKeyFileText({ projectLabel: 'x', entries, protection: 'passphrase', passphrase: PASS });
    await assert.rejects(PiiCore.loadKey(text, PASS), userError(message));
  }
});

test('the digest ignores spacing and field order, and a changed or swapped file is caught', async () => {
  const k = await first;
  const reordered = Object.fromEntries(Object.entries(k.object).reverse());
  assert.strictEqual(await PiiCore.keyDigest(reordered), k.digest);
  assert.strictEqual((await PiiCore.verifySavedKey({ built: k, saved: JSON.stringify(reordered), passphrase: PASS })).entries.length, 4);
  const again = await PiiCore.buildNextKey({ projectId: k.projectId, projectLabel: 'fall-roster', entries: ENTRIES, passphrase: PASS });
  for (const saved of [again.object, edit(k.object, (o) => { o.updated = o.created.replace(/\d{3}Z$/, '999Z'); }), 'not a key', null, k.text.slice(0, -40)]) {
    await assert.rejects(PiiCore.verifySavedKey({ built: k, saved, passphrase: PASS }), userError(/not the same/));
  }
  await assert.rejects(PiiCore.loadKey(k.text, PASS, { projectId: PiiCore.makeProjectId() }), userError(/different project/));
  await assert.rejects(PiiCore.loadKey(k.text, PASS, { keyVersion: 2 }), userError(/not the key version/));
});

test('without secure randomness or encryption nothing is made, and nothing falls back', async () => {
  const core = loadCore();
  const k = await first;
  core.internals.caps.encryption = false;
  await assert.rejects(core.buildNextKey({ projectLabel: 'x', entries: [], passphrase: PASS }), /unavailable/);
  await assert.rejects(core.loadKey(k.text, PASS), /unavailable/);
  core.internals.caps.encryption = true;
  core.internals.caps.random = false;
  await assert.rejects(core.buildNextKey({ projectLabel: 'x', entries: [], passphrase: PASS }), /secure random/);
  await assert.rejects(core.maskSource({ parts: [] }, {}), /secure random/);
  assert.throws(() => core.makeProjectId(), /secure random/);
});
