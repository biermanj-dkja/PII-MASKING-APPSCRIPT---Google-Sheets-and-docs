/** One user with one spreadsheet open: the real server code, panel logic and library over stand-ins. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { FakeGoogle } = require('../../library/test/fake-google');
const { FakeSheets } = require('./fake-sheets');
const shell = path.join(__dirname, '..');

function serverContext(g, sheets, book, user) {
  const ctx = {
    PMU_CONFIG: { testBuild: true, addonVersion: 'x', cloudProjectNumber: '1', pickerApiKey: '' }, PmuLibrary: { handle: g.session(user, 'sheets').handle },
    Utilities: FakeGoogle.utilities(), SpreadsheetApp: sheets.app(book), ScriptApp: { getOAuthToken: () => 'token-for-' + user }, HtmlService: { createHtmlOutputFromFile: () => { const p = { append: () => p, setWidth: () => p, setHeight: () => p }; return p; } },
    UrlFetchApp: { fetch: (url, params) => { if (!url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) throw new Error('Not on the allowlist: ' + url); return sheets.fetch(url, params, user); } },
    console: { log() { throw new Error('logging is not allowed'); } }
  };
  const cache = new Map();
  ctx.CacheService = { getUserCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => { cache.set(k, v); }, remove: (k) => { cache.delete(k); } }) };
  vm.createContext(ctx);
  for (const f of ['shared/server/KeyRecord.js', 'shared/server/Main.js', 'sheets/Host.js', 'sheets/SheetData.js']) vm.runInContext(fs.readFileSync(path.join(shell, f), 'utf8'), ctx, { filename: f });
  return ctx;
}

module.exports = { FakeGoogle, FakeSheets, serverContext, shell };
