/**
 * Optional check in a real browser: node shell/test/docs-panel.browser.js [folder for screenshots]
 * Walks the Docs screens from the built panel, over stand-ins for Google. Needs Playwright.
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');
const { build } = require('../build.js');
const { open, PASS, ORIGINAL } = require('./docs-harness');

(async () => {
  const shots = process.argv[2];
  const out = build('production', { config: { libraryScriptId: 'l', libraryVersion: '1', sheetsScriptId: 's', docsScriptId: 'd', cloudProjectNumber: '1' }, out: fs.mkdtempSync(path.join(os.tmpdir(), 'pmu-')) });
  const a = open();
  a.world.picked.delete(ORIGINAL);
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 300, height: 760 }, acceptDownloads: true });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.route('https://panel.test/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(out, 'docs', 'Panel.html'), 'utf8').replace('</body>', '<script>PmuShell.start(' + JSON.stringify(new URL(r.request().url()).pathname.slice(1)) + ')</script></body>') }));
  await page.exposeFunction('server', async (fn, method, args) => {
    // Google's own windows are not imitated here: opening one counts as choosing the file.
    if (method === 'showThisFilePicker') { a.world.picked.add(ORIGINAL); return { ok: true, value: true }; }
    if (method === 'showFileChooser') return { ok: true, value: true };
    if (method === 'chosenFile') return { ok: true, value: { fileId: 'roster_sheet_1', name: 'Roster' } };
    try { return { ok: true, value: await (fn === 'pmuCall' ? a.call : a.host)(method, args) }; } catch (e) { return { ok: false, error: { code: e.pmuCode || 'internal', message: e.message, details: e.details } }; }
  });
  await page.addInitScript(() => {
    const runner = (ok, bad) => new Proxy({}, { get: (t, k) => (k === 'withSuccessHandler' ? (f) => runner(f, bad) : k === 'withFailureHandler' ? (f) => runner(ok, f) : (m, x) => { window.server(k, m, x).then(ok, bad); }) });
    window.google = { script: { run: runner() } };
  });
  const go = (view) => page.goto('https://panel.test/' + view);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, 'docs-' + name + '.png'), fullPage: true }); };
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const heading = (name) => page.getByRole('heading', { name }).waitFor();

  await go('mask'); await click('Start a new project');
  await page.getByLabel('Project name').fill('Fall plans');
  await page.locator('#pass').fill(PASS); await page.locator('#pass2').fill(PASS); await click('Continue');
  await heading('Allow this document'); await shot('1-allow'); await click('Choose this document'); await click('Continue');
  await heading('Who is in this document?'); await shot('2-names');
  await page.getByLabel('Mask Alan Turing').uncheck();
  await click('Find and mask'); await page.getByText('type at least one name first').waitFor();
  await page.getByLabel('Mask Alan Turing').check();
  await click('Choose a Sheet'); await click('Continue');
  await heading('Check the columns'); await shot('3-columns');
  assert.deepEqual(await page.locator('select').evaluateAll((x) => x.map((s) => s.value)), ['first', 'last', 'id']);
  await click('Use these names'); await heading('Who is in this document?');
  await page.locator('#typed').fill('First: Read');
  await click('Find and mask'); await heading('Review possible leaks'); await shot('4-review');
  await page.getByText(/^Will be masked/).click();
  const everyday = page.getByLabel(/"Read" becomes/);
  await everyday.uncheck(); await click('Apply checked');
  await heading('Review possible leaks');
  if (await page.getByLabel('I looked at these').count()) { await click('Create masked copy'); await page.locator('#error').waitFor(); await page.getByLabel('I looked at these').check(); }
  await click('Create masked copy'); await heading('Masked copy finished'); await shot('5-done');
  await click('Download DOCX');
  const review = page.getByRole('heading', { name: /Review before download|Ready to download/ }); await review.waitFor(); await shot('6-download');
  for (const box of await page.locator('#screen input[type=checkbox]').all()) await box.check();
  const [file] = await Promise.all([page.waitForEvent('download'), click('Download DOCX')]);
  assert.match(file.suggestedFilename(), /_MASKED\.docx$/);
  assert.equal(fs.readFileSync(await file.path()).readUInt32LE(0), 0x04034b50);
  await heading('Download started');
  assert.equal(page.context().pages().length, 1, 'no other window opened');

  await go('mask'); await heading('Masked copies of this document'); await shot('7-start');
  await go('restore'); await page.getByRole('button', { name: /Fall plans/ }).click(); await page.locator('#pass').fill(PASS); await click('Unlock');
  await heading('What do you want to restore?'); await shot('8-restore');
  await page.getByRole('button', { name: /Copy made on/ }).click(); await heading('Review what will be restored'); await shot('9-restore-review');
  await click('Create restored document'); await page.getByText('Tick "Save the real names there" first').waitFor();
  await page.getByLabel('Save the real names there').check(); await click('Create restored document');
  await heading('Restored document finished'); await shot('10-restored');

  assert.deepEqual(problems, []);
  assert.ok(!a.sent.map((x) => x[1]).join().includes(PASS));
  await browser.close();
  fs.rmSync(out, { recursive: true });
  console.log('Docs panel check passed. ' + a.sent.length + ' requests, none with the passphrase.');
})().catch((e) => { console.error(e); process.exit(1); });
