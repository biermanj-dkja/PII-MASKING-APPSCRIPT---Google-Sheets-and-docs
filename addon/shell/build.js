#!/usr/bin/env node
/**
 * Builds the three Apps Script projects (library, Sheets add-on, Docs add-on) for clasp.
 *
 *   node build.js test         reads config/test.local.json        writes dist/test/
 *   node build.js production   reads config/production.local.json  writes dist/production/
 *
 * The local config files hold this school's script IDs. They are never committed.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const here = __dirname;
const addon = path.join(here, '..');
const VERSION = '0.1.0';

function read(...p) { return fs.readFileSync(path.join(...p), 'utf8'); }
/** Keeps inlined code from ending its own <script> or <style> block early. */
function inline(code) { return code.replace(/<\/(script|style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'); }

function build(env, options) {
  const o = options || {};
  if (env !== 'test' && env !== 'production') throw new Error('Say which build: test or production.');
  const isTest = env === 'test';
  const configFile = path.join(here, 'config', env + '.local.json');
  let config = o.config;
  if (!config) {
    if (!fs.existsSync(configFile)) throw new Error('Copy config/example.json to config/' + env + '.local.json and fill it in first.');
    config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  }
  for (const k of ['libraryScriptId', 'libraryVersion', 'sheetsScriptId', 'docsScriptId', 'cloudProjectNumber']) {
    if (!config[k] || /PASTE/.test(config[k])) throw new Error('config/' + env + '.local.json is missing ' + k + '.');
  }
  if (!isTest && !/^[1-9]\d*$/.test(String(config.libraryVersion))) throw new Error('Production must use a numbered library version, not ' + config.libraryVersion + '.');

  const source = o.source || here;   // tests point this at a folder with sample workflow files
  const out = o.out || path.join(here, 'dist', env);
  fs.rmSync(out, { recursive: true, force: true });
  const write = (dir, name, text) => {
    fs.mkdirSync(path.join(out, dir), { recursive: true });
    fs.writeFileSync(path.join(out, dir, name), text);
  };
  const clasp = (dir, scriptId) => write(dir, '.clasp.json', JSON.stringify({ scriptId, rootDir: '.' }, null, 2) + '\n');

  // Library
  const lib = path.join(addon, 'library', 'src');
  for (const f of fs.readdirSync(lib)) if (isTest || f !== 'Diagnostics.js') write('library', f, read(lib, f));
  clasp('library', config.libraryScriptId);

  // Panel, with every script inside it
  const core = read(addon, 'core', 'dist', 'pii-core.js');
  const css = inline(read(here, 'shared', 'panel', 'panel.css'));
  const styled = (html) => html.replace('/*{{panel.css}}*/', () => css);
  const page = (name) => styled(read(here, 'shared', 'panel', name));
  const scripts = (kind) => {
    const list = [core, read(here, 'shared', 'panel', 'flow.js'), read(here, 'shared', 'panel', 'shell.js')];
    // The masking and restoring screens of one add-on, after any outside library they need.
    for (const own of [path.join(source, kind, 'panel', 'vendor'), path.join(source, kind, 'panel')]) {
      if (fs.existsSync(own)) for (const f of fs.readdirSync(own).sort()) if (f.endsWith('.js')) list.push(read(own, f));
    }
    if (isTest) list.push(read(here, 'shared', 'panel', 'test-tools.js'));
    return list.map((s) => '<script>\n' + inline(s) + '\n</script>').join('\n');
  };

  for (const kind of ['sheets', 'docs']) {
    for (const f of fs.readdirSync(path.join(here, 'shared', 'server'))) write(kind, f, read(here, 'shared', 'server', f));
    for (const f of fs.readdirSync(path.join(here, kind))) if (f.endsWith('.js')) write(kind, f, read(here, kind, f));
    write(kind, 'Config.js', '/** Written by build.js. Do not edit. */\nvar PMU_CONFIG = ' + JSON.stringify({
      testBuild: isTest, addonVersion: VERSION, cloudProjectNumber: String(config.cloudProjectNumber), pickerApiKey: config.pickerApiKey || ''
    }, null, 2) + ';\n');
    write(kind, 'Panel.html', page('panel.html').replace('<!--{{scripts}}-->', () => scripts(kind)));
    write(kind, 'Picker.html', page('picker.html'));
    // An add-on's own extra windows, styled like the panel.
    if (fs.existsSync(path.join(source, kind))) for (const f of fs.readdirSync(path.join(source, kind))) if (f.endsWith('.html')) {
      if (/^(panel|picker)\.html$/i.test(f)) throw new Error(kind + '/' + f + ' has the name of a shared window. Rename it.');
      write(kind, f, styled(read(source, kind, f)));
    }
    const manifest = JSON.parse(read(here, kind, 'appsscript.json'));
    manifest.dependencies = { libraries: [{ userSymbol: 'PmuLibrary', libraryId: config.libraryScriptId, version: String(config.libraryVersion), developmentMode: false }] };
    write(kind, 'appsscript.json', JSON.stringify(manifest, null, 2) + '\n');
    clasp(kind, kind === 'sheets' ? config.sheetsScriptId : config.docsScriptId);
  }
  return out;
}

module.exports = { build };
if (require.main === module) {
  try { console.log('Built ' + build(process.argv[2])); } catch (e) { console.error(e.message); process.exit(1); }
}
