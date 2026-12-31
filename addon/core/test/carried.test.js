// All 84 of the browser app's own self-tests, against the core. See carried.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { execFile } = require('child_process');

const PARTS = 4; // separate processes, so the slow checks don't wait for each other
let seen = 0;
test('the original self-tests pass with the core in place', { concurrency: true }, async (t) => {
  await Promise.all(Array.from({ length: PARTS }, (_, i) => t.test('part ' + (i + 1), () => new Promise((resolve, reject) => {
    execFile(process.execPath, [path.join(__dirname, 'carried.js'), (i + 1) + '/' + PARTS], (err, stdout) => {
      if (err) return reject(new Error(stdout || err.message));
      const r = JSON.parse(stdout.trim().split('\n').pop());
      seen += r.passed;
      resolve();
    });
  }))));
  assert.strictEqual(seen, 84);
});
