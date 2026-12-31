// The built file: up to date, loads as one global, and can't reach anything outside the panel.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const build = require('../build.js');

const DIST = path.join(__dirname, '..', 'dist');
const js = fs.readFileSync(path.join(DIST, 'pii-core.js'), 'utf8');

test('dist matches src', () => {
  const out = build();
  for (const name of ['pii-core.js', 'pii-core.html']) assert.strictEqual(fs.readFileSync(path.join(DIST, name), 'utf8'), out[name]);
});

test('the include defines one global and keeps its internal names private', () => {
  const context = vm.createContext({ crypto, TextEncoder, TextDecoder, setTimeout, btoa, atob, isSecureContext: true });
  const before = new Set(vm.runInContext('Object.getOwnPropertyNames(globalThis)', context));
  vm.runInContext(/^<script>\n([\s\S]*)<\/script>\n$/.exec(fs.readFileSync(path.join(DIST, 'pii-core.html'), 'utf8'))[1], context);
  const added = vm.runInContext('Object.getOwnPropertyNames(globalThis)', context).filter((n) => !before.has(n));
  assert.deepStrictEqual(Array.from(added), ['PiiCore']);
  assert.strictEqual(context.PiiCore.internals, undefined);
  assert.strictEqual(vm.runInContext('PiiCore.capabilities().encryption', context), true);
});

test('no network, storage, logging, page, Google or weak-random calls', () => {
  const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'localStorage', 'sessionStorage', 'indexedDB', 'cookie', 'console.', 'innerHTML',
    'document.', 'window.', 'google.', 'Math.random', 'eval(', 'new Function', 'import(']) assert.ok(!code.includes(word), word);
});
