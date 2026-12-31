/**
 * The steps of masking, downloading and restoring a document, without any page code, so they can be
 * tested in Node. Screens are in 5-mask.js and 6-restore.js.
 */
var PmuDocSteps = (function () {
  'use strict';

  function fail(code, message) { return PmuFlow.PmuError(code, message); }

  async function read(host, fileId) {
    var got = await host('readDoc', fileId ? { fileId: fileId } : {});
    var doc = PmuDocRead.parse(JSON.parse(got.json), got.keyLines);
    doc.fileId = got.fileId;
    return doc;
  }

  /** Why a document cannot be used as it is, in plain words. */
  function stopsOf(doc) {
    var out = doc.problems.map(function (x) { return (x.tab ? 'Tab "' + x.tab + '"' + (x.where ? ', ' + x.where : '') + ': ' : '') + x.message; });
    if (doc.suggestions) out.unshift('This document has ' + doc.suggestions + (doc.suggestions === 1 ? ' suggested edit' : ' suggested edits') + '. In Google Docs, accept or reject every suggestion (Tools > Review suggested edits), then try again.');
    return out;
  }

  /** Changes whenever anything that would reach the masked copy changes, including formatting. Never leaves the browser. */
  function fingerprint(doc) {
    var all = JSON.stringify([doc.tabs, doc.leftOut, doc.problems, doc.suggestions, doc.people]);
    return PiiCore.fingerprintSource({ parts: [{ id: 0, name: '', kind: 'text', blocks: [{ id: 0, text: all }] }] });
  }

  async function requireUnchanged(host, fileId, before) {
    var now = await read(host, fileId);
    if (await fingerprint(now) !== before) throw fail('changed', 'This document changed after you reviewed it, so nothing more was saved. Start again to review it as it is now.');
  }

  function peopleValues(people) {
    var out = [];
    people.forEach(function (x) {
      if (x.name && x.name.indexOf('@') === -1) out.push({ type: 'full', text: x.name });
      if (x.email) out.push({ type: 'email', text: x.email });
    });
    return out;
  }

  /** The roster with every value that is not in the document blanked out, so the key holds no one else. */
  function onlyUsed(rosters, probe) {
    var used = {};
    probe.free.occ.forEach(function (o) { (o.replacement.match(/(?:First|Last|ID|Other)-\d+|Email-\d+@[a-z0-9.-]+/g) || []).forEach(function (l) { used[l] = true; }); });
    var ctx = PiiCore.maskContext(probe.entries.filter(function (e) { return used[e.label]; }));
    var seen = {};
    function isUsed(v) {
      if (seen[v] === undefined) seen[v] = PiiCore.checkStrings([{ text: v }], ctx).some(function (f) { return f.kind === 'original'; });
      return seen[v];
    }
    return rosters.map(function (r) {
      return Object.assign({}, r, { rows: r.rows.map(function (row, i) {
        return row.map(function (v, c) { return i <= r.headerIndex || r.columnTypes[c] === 'remove' || !v || isUsed(String(v)) ? v : ''; });
      }) });
    });
  }

  /**
   * Masks and checks. work: { doc, key (unlocked, or null), rosters, typed, everywhere, choices, neutral, memory }.
   */
  async function mask(work, onProgress) {
    var source = PmuDocRead.toSource(work.doc);
    var options = {
      reuseEntries: work.key ? work.key.entries : [], knownValues: work.typed.concat(work.everywhere), rosters: work.rosters,
      reviewChoices: work.choices, neutralNames: work.neutral, labelMemory: work.memory
    };
    if (work.rosters.length) {
      // A first try finds out who is in the document. Tab names count too.
      var names = work.doc.tabs.filter(function (t) { return t.name.trim() && !/(first|last|id|email|other)-\d/i.test(t.name); }).map(function (t, i) { return { id: i, text: t.name, where: 'tab name' }; });
      var probe = await PiiCore.maskSource({ parts: source.parts.concat([{ id: 'names', name: '', kind: 'text', blocks: names }]) }, Object.assign({}, options, { labelMemory: PiiCore.freshLabelMemory() }));
      options.rosters = onlyUsed(work.rosters, probe);
    }
    return PiiCore.maskSource(source, options, onProgress);
  }

  function sameEntries(a, b) {
    function plain(list) { return JSON.stringify(list.map(function (e) { return [e.type, e.label, e.original, (e.variants || []).slice().sort()]; })); }
    return plain(a) === plain(b);
  }

  /** The next key version to save, or null when the project's key already holds every label. */
  function nextKey(project, entries) {
    if (project.isNew) return PiiCore.buildNextKey({ projectId: project.projectId, projectLabel: project.label, entries: entries, importKey: project.importKey, passphrase: project.passphrase });
    if (sameEntries(project.key.entries, entries)) return Promise.resolve(null);
    return PiiCore.buildNextKey({ previous: project.keyText, entries: entries, passphrase: project.passphrase });
  }

  function ioFor(host, fileId) {
    return {
      write: function (requests) { return host('writeDoc', { fileId: fileId, requests: requests }); },
      read: async function () { return JSON.parse((await host('readDoc', { fileId: fileId })).json); }
    };
  }

  /** The write and verify functions for PmuFlow.saveOutput. */
  function output(host, work, result, before, report) {
    var info = { mergeRefused: false };
    return {
      info: info,
      write: async function (file) {
        var doc = PmuDocRead.edited(work.doc, result.parts.map(function (p) { return p.name; }), result.parts.map(function (p) { return p.edits; }));
        info.mergeRefused = (await PmuDocWrite.write(doc, ioFor(host, file.fileId), report)).mergeRefused;
      },
      verify: async function (file) {
        var got = await read(host, file.fileId);
        var extra = stopsOf(got).length || got.leftOut.length || got.people.length;
        var sameTree = got.tabs.length === work.doc.tabs.length && got.tabs.every(function (t, i) { return t.parent === work.doc.tabs[i].parent; });
        var check = await PiiCore.verifyOutput(result, got.tabs.map(function (t) { return { name: t.name, blocks: PmuDocRead.blocks(t) }; }));
        if (extra || !sameTree || !check.ok) {
          throw fail('check-failed', 'The masked copy did not match what you reviewed, so it was not marked complete. Do not use it. ' +
            (check.leak.blockers.length ? 'The leak check found something in it.' : check.differences[0] || (sameTree ? 'It holds something that was not reviewed.' : 'Its tabs are in a different order.')));
        }
        await requireUnchanged(host, work.doc.fileId, before);
      }
    };
  }

  // ---------- Download ----------

  /** Everything to look at before a masked copy is downloaded, as the copy is now. */
  async function recheck(host, fileId, entries) {
    var doc = await read(host, fileId);
    var stops = doc.suggestions ? stopsOf({ problems: [], suggestions: doc.suggestions }) : [];
    var comments = await host('readComments', { fileId: fileId, withText: true });
    var ctx = PiiCore.maskContext(entries);
    var leak = await PiiCore.recheckOutput(doc.tabs.map(function (t, i) { return { id: i, name: t.name, kind: 'text', blocks: PmuDocRead.blocks(t) }; }), { entries: entries });
    var texts = doc.leftOut.map(function (x) { return { where: x.what + ' (' + x.tab + ', ' + x.where + ')', text: x.text }; })
      .concat(comments.texts.map(function (t) { return { where: 'Comment', text: t }; }));
    var findings = PiiCore.checkStrings(texts, ctx).concat(PiiCore.checkStrings([{ where: 'File name', text: doc.title }], ctx).filter(function (f) { return f.cat === 'blocker'; }));
    var unseen = doc.problems.map(function (x) { return 'Tab "' + x.tab + '", ' + x.where + ': ' + x.message; });
    var pictures = doc.leftOut.filter(function (x) { return /^(Image|Drawing|Chart)$/.test(x.what); }).length;
    if (pictures) unseen.push(pictures + (pictures === 1 ? ' picture was' : ' pictures were') + ' added. The add-on cannot see what is in pictures.');
    if (comments.count) unseen.push(comments.count + (comments.count === 1 ? ' comment' : ' comments') + ' will be in the Word file, with the names of the people who wrote them.');
    var links = doc.leftOut.filter(function (x) { return x.text && !/^(Image|Drawing|Chart)$/.test(x.what); });
    if (links.length) unseen.push(links.length + ' links or chips will be in the Word file, with their addresses.');
    return { doc: doc, stops: stops, leak: leak, findings: findings, unseen: unseen, texts: texts, ctx: ctx };
  }

  /** This add-on's own words for things that are not text. They are not in the Word file. */
  var OWN_WORDS = /\[(?:(?:Image|Drawing|Chart|Table of contents) left out|(?:First page|Even page|Other) (?:header|footer))\]/;

  /** The checked Word file: { base64, name, authors }. Throws if Google left anything out or added something unreviewed. */
  async function docx(host, checked) {
    var doc = checked.doc;
    var made = await host('exportDocx', { fileId: doc.fileId, revisionId: doc.revisionId });
    var seen;
    try {
      seen = await PmuDocx.inspect(made.base64, doc.tabs.map(function (t) { return { name: t.name, texts: [].concat.apply([], PmuDocRead.blocks(t).map(function (b) { return b.text.split(OWN_WORDS); })) }; }));
    } catch (e) { throw fail('docx', 'The add-on could not check the Word file Google made, so it was not saved.'); }
    if (seen.missing.length) throw fail('docx', 'The Word file Google made does not hold all of the text in "' + seen.missing[0] + '", so it was not saved.');
    var known = checked.texts.map(function (t) { return t.text; }).join('\n');
    var added = PiiCore.checkStrings(seen.extras, checked.ctx).filter(function (f) { return f.cat === 'blocker' && known.indexOf(f.match) === -1; });
    if (added.length) throw fail('docx', 'Google added something to the Word file that may be personal information (' + added[0].where + '), so it was not saved.');
    return { base64: made.base64, name: doc.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-') + '.docx', authors: seen.authors };
  }

  // ---------- Restore ----------

  /** Pasted text as a document with one tab. */
  function fromText(text) {
    return {
      revisionId: null, title: '', suggestions: 0, problems: [], leftOut: [], notKept: [], people: [],
      tabs: [{ id: '', name: 'Restored text', parent: -1, page: {}, header: [], footer: [], notes: [], body: String(text).split(/\r\n|\r|\n/).map(function (line, i) {
        return { type: 'para', text: line.replace(/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/g, ' '), runs: [], style: {}, list: null, marks: [], breakAfter: false, where: 'Line ' + (i + 1) };
      }) }]
    };
  }

  function scan(doc, key) {
    return PiiCore.scanForUnmask(doc.tabs.map(function (t, i) { return { id: i, name: t.name, blocks: PmuDocRead.blocks(t) }; }), key.index);
  }

  /** Writes a separate restored document and checks it. Returns { url, name, stats }. */
  async function restore(call, host, doc, found, matchingCode, report) {
    var done = await PiiCore.applyUnmask(found);
    var ready = PmuDocRead.edited(doc, done.parts.map(function (p) { return p.name; }), done.parts.map(function (p) { return p.edits; }));
    if (doc.fileId) await requireSameRevision(host, doc);
    var file = await call('createRestoredFile', { matchingCode: matchingCode });
    try {
      await PmuDocWrite.write(ready, ioFor(host, file.fileId), report);
      var got = await read(host, file.fileId);
      var texts = function (d) { return JSON.stringify(d.tabs.map(function (t) { return [t.name, t.parent, PmuDocRead.blocks(t).map(function (b) { return b.text; })]; })); };
      if (texts(got) !== texts(ready)) throw fail('check-failed', 'The restored document did not come out as expected.');
    } catch (e) {
      e.unfinished = file;
      throw e;
    }
    return { url: file.url, name: file.name, stats: done.stats };
  }

  async function requireSameRevision(host, doc) {
    var now = await read(host, doc.fileId);
    if (await fingerprint(now) !== await fingerprint(doc)) throw fail('changed', 'The masked document changed after you reviewed it. Start again to restore it as it is now.');
  }

  return {
    read: read, stopsOf: stopsOf, fingerprint: fingerprint, requireUnchanged: requireUnchanged, peopleValues: peopleValues, onlyUsed: onlyUsed, mask: mask,
    nextKey: nextKey, output: output, recheck: recheck, docx: docx, fromText: fromText, scan: scan, restore: restore
  };
})();
if (typeof module !== 'undefined') module.exports = PmuDocSteps;
