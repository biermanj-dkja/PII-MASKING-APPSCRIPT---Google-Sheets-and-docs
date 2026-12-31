// Joins addon/core/src into one classic script and one HTML include. No dependencies.
//   node addon/core/build.js           writes addon/core/dist
//   node addon/core/build.js --check   fails if addon/core/dist is out of date
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, 'src');
const DIST = path.join(__dirname, 'dist');
const HEAD = '/* PiiCore: shared masking and key logic. Built by addon/core/build.js from addon/core/src; do not edit.\n' +
  ' * MIT License. Adapted parts: see THIRD-PARTY-NOTICES.md (Redactor and Shush, both MIT). */\n';

function build() {
  const body = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort()
    .map((f) => '// ===== ' + f + ' =====\n' + fs.readFileSync(path.join(SRC, f), 'utf8').trimEnd() + '\n').join('\n');
  const wrap = (tail) => HEAD + '(function (root) {\n\'use strict\';\n\n' + body + '\n' + tail +
    'if (typeof module === \'object\' && module.exports) module.exports = PiiCore;\nelse root.PiiCore = PiiCore;\n' +
    '})(typeof globalThis !== \'undefined\' ? globalThis : this);\n';
  const js = wrap('');
  // Text that would end or confuse the <script> element or an Apps Script template.
  for (const bad of ['</script', '<!--', '<?', '?>']) {
    if (js.toLowerCase().includes(bad)) throw new Error('The built file contains ' + JSON.stringify(bad) + ', which is not safe inside an HTML include.');
  }
  return {
    'pii-core.js': js,
    'pii-core.html': '<script>\n' + js + '</script>\n',
    // For tests only: every internal name is reachable. Never written to dist.
    internals: (names) => wrap('PiiCore.internals = { ' + names.join(', ') + ' };\n')
  };
}

module.exports = build;

if (require.main === module) {
  const out = build();
  let stale = false;
  fs.mkdirSync(DIST, { recursive: true });
  for (const name of ['pii-core.js', 'pii-core.html']) {
    const file = path.join(DIST, name);
    if (process.argv.includes('--check')) {
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== out[name]) { stale = true; console.error(name + ' is out of date. Run: node addon/core/build.js'); }
    } else {
      fs.writeFileSync(file, out[name]);
      console.log(name + ' ' + out[name].length + ' characters');
    }
  }
  if (stale) process.exit(1);
}
