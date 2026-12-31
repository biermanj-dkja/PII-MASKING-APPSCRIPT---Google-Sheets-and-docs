/**
 * Optional check in a real browser: node shell/test/panel.browser.js [folder for screenshots]
 * Runs the built test panel against the real server code and library over stand-ins. Needs Playwright.
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { chromium } = require('playwright');
const { FakeGoogle } = require('../../library/test/fake-google');
const { fakeSpreadsheet } = require('./fake-editors');
const { build } = require('../build.js');

(async () => {
  const shots = process.argv[2];
  const out = build('test', { config: { libraryScriptId: 'l', libraryVersion: '1', sheetsScriptId: 's', docsScriptId: 'd', cloudProjectNumber: '1' }, out: fs.mkdtempSync(path.join(os.tmpdir(), 'pmu-')) });
  const g = new FakeGoogle(), file = fakeSpreadsheet('original_file_01');
  const ctx = { PmuLibrary: { handle: g.session('ann@school.example', 'sheets').handle }, Utilities: FakeGoogle.utilities(), SpreadsheetApp: file.app };
  vm.createContext(ctx);
  for (const f of ['Config.js', 'KeyRecord.js', 'Main.js', 'Host.js']) vm.runInContext(fs.readFileSync(path.join(out, 'sheets', f), 'utf8'), ctx);
  const sent = [];
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 300, height: 760 } });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  // Web Crypto needs a secure address, as Google's panel has.
  await page.route('https://panel.test/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(out, 'sheets', 'Panel.html'), 'utf8').replace(/<\/body>\s*<\/html>\s*$/, () => '<script>PmuShell.start(' + JSON.stringify(new URL(r.request().url()).pathname.slice(1)) + ')</script></body>') }));
  await page.exposeFunction('server', (fn, method, args) => { sent.push(JSON.stringify(args)); return JSON.parse(JSON.stringify(ctx[fn](method, args))); });
  await page.addInitScript(() => {
    const runner = (ok, bad) => new Proxy({}, { get: (t, k) => (k === 'withSuccessHandler' ? (f) => runner(f, bad) : k === 'withFailureHandler' ? (f) => runner(ok, f) : (m, a) => { window.server(k, m, a).then(ok, bad); }) });
    window.google = { script: { run: runner() } };
  });
  const go = (view) => page.goto('https://panel.test/' + view);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };
  const click = (name) => page.getByRole('button', { name }).click();
  const heading = (name) => page.getByRole('heading', { name }).waitFor();

  await go('projects'); await heading('Choose a project'); await shot('1-empty');
  await click('Start a new project');
  await page.getByLabel('Project name').fill('Fall roster');
  await page.locator('#pass').fill('short'); await click('Continue');
  await page.getByText('at least 12 characters long').waitFor(); await shot('2-new');
  await page.locator('#pass').fill('made-up words for tests'); await page.locator('#pass2').fill('made-up words for tests'); await click('Continue');
  await heading('Project ready');

  await go('test'); await heading('Test tools'); await click('Save once'); await page.getByText('Saved practice key version 1').waitFor(); await shot('3-test');
  await click('Stop after the check'); await page.getByText('Stopped on purpose').waitFor();
  await go('mask'); await heading('Unfinished masked copy'); await shot('4-unfinished');
  await click('Finish it'); await heading('Masked copy finished'); await shot('5-done');
  // A workflow can supply its own last screen, also after "Finish it".
  await go('test'); await click('Stop after the key record'); await page.getByText('Stopped on purpose').waitFor(); await go('mask');
  await heading('Unfinished masked copy');
  await page.evaluate(() => PmuShell.registerWorkflow('mask', { done: (run, ctx) => ctx.screen('Own screen ' + run.step, []) }));
  await click('Finish it'); await heading('Own screen complete');

  await go('projects'); await page.getByRole('button', { name: /practice-project/ }).last().click(); await heading('Unlock');
  await page.locator('#pass').fill('wrong passphrase!'); await click('Unlock'); await page.getByText("couldn't be unlocked").waitFor(); await shot('6-wrong');
  await page.locator('#pass').fill('practice passphrase only'); await click('Unlock'); await page.getByText('It holds 2 labels').waitFor(); await shot('7-project');

  // A deleted key file is saved again from the project record.
  await page.getByText('More details').click(); await click('Check the saved key file'); await page.getByText('is in place').waitFor();
  const project = sent.map((x) => JSON.parse(x)).filter((x) => x.projectId).pop().projectId;
  g.byType('key-version').filter((f) => f.properties.pmuProject === project).forEach((f) => g.files.delete(f.id));
  await click('Check the saved key file'); await page.getByText('saved again in the key folder').waitFor(); await shot('8-resaved');

  // The file's project can no longer be opened.
  const active = ctx.pmuHost('readKeyRecord', {}).value.record.projects.find((x) => x.active);
  const folder = g.byType('project-folder').find((f) => f.properties.pmuProject === active.projectId);
  folder.trashed = true;
  await go('projects'); await page.getByText('you cannot open that project').waitFor(); await shot('9-missing');

  // A key from the browser app starts a new project; the key itself stays in the browser.
  const now = new Date().toISOString();
  const oldKey = (extra) => ({ name: 'old.pmkey.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(Object.assign({ format: 'pii-mask-unmask-key', version: 1, protection: 'none', projectLabel: 'Old', created: now, updated: now,
    entries: [{ type: 'first', label: 'First-7', original: 'Oldname', variants: ['Oldname'] }] }, extra))) });
  await page.evaluate(() => PmuShell.registerWorkflow('mask', {
    start: (c) => c.chooseProject(async () => {
      const x = c.project();
      const built = await PiiCore.buildNextKey({ projectId: x.projectId, projectLabel: x.label, entries: x.key.entries, importKey: x.importKey, passphrase: x.passphrase });
      const done = await c.saveOutput({ built, write: async () => {}, verify: async () => {} });
      c.screen('Imported ' + done.step + ' ' + built.entryCount, []);
    })
  }));
  await page.evaluate(() => PmuShell.start('mask'));
  await click('Start a new project');
  await page.getByLabel('Project name').fill('Spring'); await page.locator('#pass').fill('another made-up phrase'); await page.locator('#pass2').fill('another made-up phrase');
  await page.getByText('Keep labels from the older browser app').click();
  await page.locator('#oldkey').setInputFiles(oldKey({ version: 9 })); await click('Continue'); await page.locator('#error').waitFor(); await shot('10-old-key');
  await page.locator('#oldkey').setInputFiles(oldKey()); await click('Continue'); await heading('Imported complete 1');
  assert.ok(!sent.join().includes('Oldname') && !sent.join().includes('another made-up'));

  assert.ok(!sent.join().includes('practice passphrase only') && !sent.join().includes('made-up words') && !sent.join().includes('PracticeAda'));
  assert.deepEqual(problems, []);
  await browser.close();
  fs.rmSync(out, { recursive: true });
  console.log('Panel check passed. ' + sent.length + ' requests, none with a passphrase or a name.');
})().catch((e) => { console.error(e); process.exit(1); });
