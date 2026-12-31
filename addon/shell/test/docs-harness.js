/** The Docs add-on's real server code and storage library, open in one made-up document, over stand-ins for Google. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { FakeGoogle } = require('../../library/test/fake-google');
const { fakeDocument } = require('./fake-editors');
const { fetcher } = require('./fake-docs');
const flow = require('../shared/panel/flow.js');

const ANN = 'ann@school.example', PASS = 'made-up words for tests', ORIGINAL = 'original_doc_001';
const run = (content, textStyle) => ({ textRun: { content, textStyle: textStyle || {} } });
const para = (elements, more) => ({ paragraph: Object.assign({ elements: [].concat(elements).map((e) => (typeof e === 'string' ? run(e) : e)).concat(run('\n')), paragraphStyle: { namedStyleType: 'NORMAL_TEXT' } }, more) });
const cell = (content, tableCellStyle) => ({ content: [].concat(content).map((c) => (typeof c === 'string' ? para(c) : c)), tableCellStyle: tableCellStyle || {} });
const table = (rows) => ({ table: { rows: rows.length, columns: rows[0].length, tableRows: rows.map((r) => ({ tableCells: r })), tableStyle: { tableColumnProperties: [{ widthType: 'FIXED_WIDTH', width: { magnitude: 90, unit: 'PT' } }] } } });
const tab = (title, content, more, childTabs) => ({ tabProperties: { tabId: 'src-' + title, title }, documentTab: Object.assign({ body: { content: [{ endIndex: 1, sectionBreak: { sectionStyle: {} } }].concat(content) } }, more), childTabs: childTabs || [] });
const json = (...tabs) => ({ title: 'Ada Lovelace plan', revisionId: 'r1', tabs });

/** Everything the instructions list, with made-up people. */
function rich() {
  const bullet = (listId, nestingLevel) => ({ bullet: { listId, nestingLevel } });
  return json(
    tab('Plan for Ada', [
      para(run('Meeting about Ada Lovelace', { bold: true }), { paragraphStyle: { namedStyleType: 'HEADING_1', alignment: 'CENTER' } }),
      para([run('A'), run('da', { italic: true }), run(' met Grace Hopper', { fontSize: { magnitude: 12, unit: 'PT' } }), { footnoteReference: { footnoteId: 'f1' } }, ' today.']),
      para(['See ', run('the plan', { bold: true, link: { url: 'https://example.com/ada-lovelace' } }), ' by ', { person: { personProperties: { name: 'Alan Turing', email: 'alan@school.example' } } }, ' ', { richLink: { richLinkProperties: { title: 'Notes on Ada', uri: 'https://docs.google.com/document/d/x' } } }]),
      para(['Due ', { dateElement: { dateElementProperties: { displayText: 'Jan 5, 2027' } } }, ' status ', { dropdown: { dropdownProperties: { displayValue: 'Open' } } }]),
      para('Goals', bullet('l1', 0)), para('Read with Ada', bullet('l1', 1)), para('Write', bullet('l1', 1)), para('Count', bullet('l2', 0)),
      para([{ inlineObjectElement: { inlineObjectId: 'o1' } }, ' caption']),
      table([[cell('Name'), cell('ID', { backgroundColor: { color: {} } })], [cell(['Ada', 'Lovelace', 'second line']), cell(para(['00123', { footnoteReference: { footnoteId: 'f2' } }]))], [cell('wide', { columnSpan: 2, rowSpan: 1 }), cell('')]]),
      para('After the table'),
      { sectionBreak: { sectionStyle: { sectionType: 'NEXT_PAGE' } } },
      para(['Before break', { pageBreak: {} }, 'After break for Hopper']),
      para(''), para('The end')
    ], {
      documentStyle: { defaultHeaderId: 'h1', firstPageHeaderId: 'h2', marginTop: { magnitude: 50, unit: 'PT' } },
      headers: { h1: { content: [para('Lovelace file')] }, h2: { content: [para('First page: Ada')] } }, footers: {},
      footnotes: { f1: { content: [para(' Ask Grace.')] }, f2: { content: [para(' ID of Ada')] } },
      inlineObjects: { o1: { inlineObjectProperties: { embeddedObject: { description: 'Photo of Ada Lovelace', imageProperties: {} } } } },
      lists: { l1: { listProperties: { nestingLevels: [{ glyphSymbol: '●' }, { glyphSymbol: '○' }] } }, l2: { listProperties: { nestingLevels: [{ glyphType: 'DECIMAL' }] } } }
    }, [tab('Notes', [para('Nested tab about Ada')], {}, [tab('Deep', [para('Deep text')])])]),
    tab('Last', [para('Goodbye Grace')])
  );
}

const ROSTER = { 'Class list': [['First', 'Last', 'Student ID'], ['Ada', 'Lovelace', '00123'], ['Grace', 'Hopper', '00456'], ['Unrelated', 'Person', '00789']] };

/** The add-on open in one document, with the real server code and library over stand-ins. */
function open(source, options) {
  const google = (options && options.google) || new FakeGoogle(), editor = fakeDocument(ORIGINAL);
  const world = Object.assign({ google, docs: new Map(), comments: new Map(), sheets: new Map([['roster_sheet_1', ROSTER]]), picked: new Set([ORIGINAL, 'roster_sheet_1']) }, options);
  world.source = source || rich();
  // The open document as the Docs service would show it, with the key page DocumentApp added.
  world.docs.set(ORIGINAL, { json: () => {
    const out = JSON.parse(JSON.stringify(world.source)), items = editor.tabs[0].body.items.slice(1);
    if (items.length && items[0].children.length) {
      const last = out.tabs[out.tabs.length - 1].documentTab, start = 1000;
      const page = items.map((p, i) => ({ startIndex: start + i, endIndex: start + i + 1, paragraph: { elements: i === 0 ? [{ pageBreak: {} }, run('\n')] : [run(p.getText() + '\n')] } }));
      last.body.content = last.body.content.map((c) => Object.assign({ endIndex: 1 }, c)).concat(page);
      last.namedRanges = { 'pmu-key-record': { namedRanges: [{ ranges: [{ startIndex: start, endIndex: start + page.length }] }] } };
    }
    return out;
  } });
  const fetch = fetcher(world, ANN);
  const context = {
    PMU_CONFIG: { testBuild: true }, PmuLibrary: { handle: google.session(ANN, 'docs').handle }, DocumentApp: editor.app,
    Utilities: Object.assign(FakeGoogle.utilities(), { base64Encode: (b) => Buffer.from(b).toString('base64') }), ScriptApp: { getOAuthToken: () => 'token-for-' + ANN }, UrlFetchApp: { fetch }
  };
  vm.createContext(context);
  for (const f of ['shared/server/KeyRecord.js', 'shared/server/Main.js', 'docs/Host.js', 'docs/DocsApi.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), context, { filename: f });
  const sent = [];
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const ask = (fn) => (method, args) => new Promise((resolve, reject) => {
    flow.safeToSend(args, [PASS]);
    sent.push([method, JSON.stringify(args || {})]);
    const r = copy(context[fn](method, copy(args || {})));
    if (r.ok) resolve(r.value); else reject(flow.PmuError(r.error.code, r.error.message, r.error.details));
  });
  return { world, google, sent, editor, call: ask('pmuCall'), host: ask('pmuHost') };
}

module.exports = { ANN, PASS, ORIGINAL, run, para, tab, json, rich, open };
