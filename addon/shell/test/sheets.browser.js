/**
 * Optional check in a real browser: node shell/test/sheets.browser.js [folder for screenshots]
 * Clicks through masking, download and restoring over the real server code and stand-ins. Needs Playwright.
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');
const { FakeGoogle, FakeSheets, serverContext } = require('./sheets-world');
const core = require('../../core/dist/pii-core.js');
const { build } = require('../build.js');
const { loadOriginal } = require('../../core/test/helpers');
let current = null;
const PASS = 'made-up words for tests', OLD_PASS = 'the older made-up phrase', ANN = 'ann@school.example';

(async () => {
  const shots = process.argv[2], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmu-'));
  const out = build('test', { config: { libraryScriptId: 'l', libraryVersion: '1', sheetsScriptId: 's', docsScriptId: 'd', cloudProjectNumber: '1' }, out: path.join(tmp, 'build') });
  const g = new FakeGoogle(), s = new FakeSheets(g), book = s.original(ANN, 'Fall plan');
  book.addTab('Students', [
    ['Made-up school'], ['Student ID', 'First Name', 'Last Name', 'Score', 'Comments', 'Counselor'],
    ['00123', 'Zelda', 'Quimby', { v: 91.5, format: { type: 'NUMBER', pattern: '0.0' } }, 'Zelda helped Ottoline.', { v: 'Thaddeus Wigglesworth', chips: [{ chip: { personProperties: { email: 'thad.w@school.example' } } }] }],
    ['00124', 'Ottoline', 'Marchbanks', 88, { v: 'Doing well', note: 'private' }, '']
  ]);
  book.addTab('Zelda notes', [['Item', 'Notes'], ['1/2', 'Call Quimby about 555-867-5309']]).hidden = true;
  let ctx = serverContext(g, s, book, ANN);
  const sent = [], problems = [];
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 300, height: 760 }, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true })).newPage();
  current = page;
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => { problems.push(e.message); console.error('page error: ' + e.message); });
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.route('https://panel.test/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(out, 'sheets', 'Panel.html'), 'utf8').replace(/<\/body>\s*<\/html>\s*$/, () => '<script>PmuShell.start(' + JSON.stringify(new URL(r.request().url()).pathname.slice(1)) + ')</script></body>') }));
  await page.exposeFunction('server', (fn, method, args) => { sent.push(method + ' ' + JSON.stringify(args)); return JSON.parse(JSON.stringify(ctx[fn](method, args))); });
  await page.addInitScript(() => {
    const runner = (ok, bad) => new Proxy({}, { get: (t, k) => (k === 'withSuccessHandler' ? (f) => runner(f, bad) : k === 'withFailureHandler' ? (f) => runner(ok, f) : (m, a) => { window.server(k, m, a).then(ok, bad); }) });
    window.google = { script: { run: runner() } };
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const heading = (name) => page.getByRole('heading', { name }).waitFor();
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };

  // Mask
  await page.goto('https://panel.test/mask');
  await heading('Let the add-on check this file'); await shot('1-pick');
  await click('Choose this file'); await click('Continue');
  await heading('Tabs in this file'); await page.getByText('Zelda notes (hidden)').waitFor(); await shot('2-tabs');
  await click('Continue'); await heading('Choose a project'); await click('Start a new project');
  await page.getByLabel('Project name').fill('Fall roster');
  await page.locator('#pass').fill(PASS); await page.locator('#pass2').fill(PASS);
  // The project starts from a protected key of the browser app, so Zelda keeps her old label.
  const oldKey = await loadOriginal(['buildKeyFileText']).buildKeyFileText({ projectLabel: 'old_code-K7QF', protection: 'passphrase', passphrase: OLD_PASS, entries: [{ type: 'first', label: 'First-7', original: 'Zelda', variants: ['Zelda'] }] });
  await page.getByText('Keep labels from the older browser app').click();
  await page.locator('#oldkey').setInputFiles({ name: 'old.pmkey.json', mimeType: 'application/json', buffer: Buffer.from(oldKey) });
  await click('Continue'); await page.getByText('Type its old passphrase').waitFor();
  await page.locator('#oldpass').fill(OLD_PASS); await click('Continue');
  await heading('What is in each column?'); await page.getByText('Row 1 is above the header').waitFor(); await shot('3-columns');
  await click('Review possible leaks'); await page.getByText('Check and confirm every tab first').waitFor();
  await page.getByLabel('Type of column F: Counselor').selectOption('free');
  await page.locator('details', { hasText: 'Zelda notes' }).locator('summary').click();
  for (const box of await page.getByLabel('I checked the header row and every column of this tab').all()) await box.check();
  await click('Review possible leaks'); await heading('Review possible leaks'); await shot('4-review');
  await click('Create masked copy'); await page.getByText('I have reviewed the warnings above" first').waitFor();
  await page.getByLabel('I have reviewed the warnings above').check();
  await click('Create masked copy'); await heading('Masked copy finished'); await shot('5-done');
  assert.equal(s.book([...g.files.values()].find((f) => /_MASKED$/.test(f.name)).id).tabs[0].cell(1, 1).v, 'First-7');

  // Download
  await click('Download XLSX'); await heading('Review possible leaks'); await shot('6-recheck');
  await page.getByLabel('I have reviewed the warnings above').check();
  const [download] = await Promise.all([page.waitForEvent('download'), click('Download XLSX')]);
  await heading('Download started'); await shot('7-download');
  const xlsx = path.join(shots || tmp, 'masked.xlsx');
  await download.saveAs(xlsx);
  assert.match(download.suggestedFilename(), /^[\w -]+_code-\w{4}_\w{24}_MASKED\.xlsx$/);
  assert.equal(page.context().pages().length, 1, 'no other window opened');

  // Restore from the Excel file
  await page.goto('https://panel.test/restore'); await heading('Restore edited copy'); await shot('8-restore');
  await page.locator('#xlsx').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer: fs.readFileSync(xlsx) });
  await click('Use this Excel file'); await heading('Choose a project');
  await page.getByRole('button', { name: /Fall.roster/ }).click(); await page.locator('#pass').fill(PASS); await click('Unlock');
  await heading('Review what will be restored'); await shot('9-restore-review'); await click('Continue');
  await heading('Where to save the real names'); await click('Save the restored copy here');
  await heading('Restored copy finished'); await shot('10-restored');
  const restored = [...g.files.values()].find((f) => /_RESTORED$/.test(f.name));
  assert.equal(s.book(restored.id).tabs[0].cell(1, 1).v, 'Zelda');
  assert.equal(s.book(restored.id).tabs[0].cell(1, 0).v, '00123');

  // Pasted text, and the list of earlier copies
  await page.goto('https://panel.test/restore'); await heading('Restore edited copy');
  await page.locator('#pasted').fill('Call Student 1: first-1.'); await click('Use this text'); await heading('Choose a project');
  await page.getByRole('button', { name: /Fall.roster/ }).click(); await page.locator('#pass').fill(PASS); await click('Unlock');
  await heading('Review what will be restored'); await click('Continue'); await heading('Restored text');
  await page.goto('https://panel.test/mask'); await page.getByRole('heading', { name: 'Masked copies of this file' }).waitFor(); await shot('11-again');

  // An interrupted save is shown as unfinished, then finished after a fresh review
  const again = async (project) => {
    await heading('Tabs in this file'); await click('Continue'); await heading('Choose a project');
    await page.getByRole('button', { name: project }).click(); await page.locator('#pass').fill(PASS); await click('Unlock'); await heading('What is in each column?');
    await page.getByLabel('Type of column F: Counselor').selectOption('free');
    await page.locator('details', { hasText: 'Zelda notes' }).locator('summary').click();
    for (const box of await page.getByLabel('I checked the header row and every column of this tab').all()) await box.check();
    await click('Review possible leaks'); await heading('Review possible leaks');
    await page.getByLabel('I have reviewed the warnings above').check();
  };
  await click('Create a new masked copy'); await again(/Fall.roster/);
  s.hook = (x) => (x.what === 'batchUpdate' && x.body.requests[0].updateCells ? 400 : null);
  await click('Create masked copy'); await page.getByText('The masked copy is not finished').waitFor(); await shot('12-stopped');
  // The second try fails too, because the original changes while the copy is being written
  await click('See what can be done'); await heading('Unfinished masked copy'); await click('Finish it'); await again(/Fall.roster/);
  s.hook = (x) => { if (x.what === 'batchUpdate' && x.body.requests[0].updateCells) book.tabs[0].set(3, 3, { v: 89 }); };
  await click('Create masked copy'); await page.getByText('The original changed while the masked copy was being written').waitFor();
  s.hook = null;
  await click('See what can be done'); await heading('Unfinished masked copy'); await click('Finish it');
  await again(/Fall.roster/); await click('Create masked copy'); await heading('Masked copy finished');

  // A colleague adds to the project during the review
  book.tabs[0].set(4, 1, { v: 'Barnaby' });
  await page.goto('https://panel.test/mask'); await click('Create a new masked copy'); await again(/Fall.roster/);
  const doc = g.session(ANN, 'docs'), src = { kind: 'docs', sourceFileId: 'other_original_1' }, p = doc.call('openProject', { projectId: doc.call('listProjects', {}, src)[0].projectId }, src);
  const old = await core.loadKey(p.keyText, PASS, {}), n = Math.max(...old.entries.filter((e) => e.type === 'first').map((e) => Number(e.label.slice(6)))) + 1;
  const next = await core.buildNextKey({ previous: p.keyText, passphrase: PASS, entries: old.entries.concat({ type: 'first', label: 'First-' + n, original: 'Cordelia', variants: ['Cordelia'] }) });
  doc.call('commitKey', { projectId: p.projectId, headFileId: p.headFileId, keyVersion: next.keyVersion, text: next.text, digest: next.digest, baseDigest: p.keyDigest }, src);
  await click('Create masked copy'); await heading('Someone else added to this project'); await click('Load the latest key and review again');
  await heading('Review possible leaks'); await page.getByLabel('I have reviewed the warnings above').check();
  await click('Create masked copy'); await heading('Masked copy finished');
  const last = doc.call('openProject', { projectId: p.projectId }, src), all = (await core.loadKey(last.keyText, PASS, {})).entries;
  assert.equal(all.find((e) => e.label === 'First-' + n).original, 'Cordelia');
  assert.equal(new Set(all.map((e) => e.label)).size, all.length);
  assert.ok(all.some((e) => e.original === 'Barnaby' && e.label !== 'First-' + n));

  assert.ok(!sent.join().includes(PASS) && !sent.join().includes(OLD_PASS), 'no passphrase was sent');
  // Real values leave the panel only to fill the restored file the user asked for.
  assert.ok(!sent.filter((x) => !x.includes(restored.id)).join().includes('Zelda'), 'no name was sent');
  assert.deepEqual(problems, []);
  await browser.close();
  fs.rmSync(tmp, { recursive: true });
  console.log('Sheets panel check passed. ' + sent.length + ' requests, none with a passphrase.');
})().catch(async (e) => { console.error(e.message, "\n", current ? await current.locator("#screen").innerText().catch(() => "") : ""); process.exit(1); });
