/** Optional check in a real browser of the file-picker window, with a stand-in for Google's picker. Needs Playwright. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');

(async () => {
  const html = fs.readFileSync(path.join(__dirname, '../shared/panel/picker.html'), 'utf8').replace(/<script async[^>]+><\/script>/, '');
  const browser = await chromium.launch();
  async function open(mode, picks) {
    const page = await browser.newPage();
    await page.route('https://picker.test/', (r) => r.fulfill({ contentType: 'text/html', body: html + '<script>startPicker(' + JSON.stringify(mode) + ');onPickerScript();</script>' }));
    await page.addInitScript((queue) => {
      window.shown = []; window.asked = [];
      const chain = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (v) => { t.log.push([k, v]); return chain(t); }) });
      window.gapi = { load: (n, f) => f() };
      window.google = {
        picker: {
          ViewId: { FOLDERS: 'folders', SPREADSHEETS: 'spreadsheets', DOCUMENTS: 'documents' }, Action: { PICKED: 'picked', CANCEL: 'cancel' },
          DocsView: function (id) { return chain({ log: [['view', id]] }); },
          PickerBuilder: function () {
            let view, done;
            const b = new Proxy({}, { get: (t, k) => (v) => {
              if (k === 'addView') view = v; if (k === 'setCallback') done = v;
              if (k === 'build') return { setVisible: () => { window.shown.push(view.log); setTimeout(() => done({ action: 'picked', docs: [{ id: queue.shift(), name: 'Name' }] })); } };
              return b;
            } });
            return b;
          }
        },
        script: { host: { origin: 'x', close() {} }, run: null }
      };
      const answers = { checkPickedFolder: { projectId: 'p', headFileId: 'head', label: 'Fall', needsRecordPick: true }, confirmPickedRecord: { label: 'Fall' } };
      const runner = (ok) => ({
        withSuccessHandler: (f) => runner(f), withFailureHandler: () => runner(ok),
        pmuPickerSettings: () => setTimeout(() => ok({ token: 't', appId: '1', apiKey: '', fileId: 'open-file' })),
        pmuHost: (m, a) => { window.asked.push([m, a]); setTimeout(() => ok({ ok: true, value: true })); },
        pmuCall: (m, a) => { window.asked.push([m, a]); setTimeout(() => ok({ ok: true, value: answers[m] })); }
      });
      window.google.script.run = runner();
    }, picks);
    await page.goto('https://picker.test/');
    return page;
  }
  let page = await open('this-file', ['open-file']);
  await page.getByText('choose "Continue" in the panel').waitFor();
  assert.deepEqual(await page.evaluate(() => [shown.map((v) => v.find((x) => x[0] === 'setFileIds')), asked]), [[['setFileIds', 'open-file']], []]);
  page = await open('this-file', ['another']);
  await page.getByText('That is a different file').waitFor();
  page = await open('sheet', ['roster']);
  await page.getByText('choose "Continue" in the panel').waitFor();
  assert.deepEqual(await page.evaluate(() => [shown[0][0], asked]), [['view', 'spreadsheets'], [['saveChosenFile', { what: 'sheet', fileId: 'roster', name: 'Name' }]]]);
  page = await open('project', ['folder', 'head']);
  await page.getByText('"Fall" is ready').waitFor();
  assert.deepEqual(await page.evaluate(() => asked), [['checkPickedFolder', { folderId: 'folder' }], ['confirmPickedRecord', { projectId: 'p', headFileId: 'head' }]]);
  await browser.close();
  console.log('Picker check passed.');
})().catch((e) => { console.error(e); process.exit(1); });
