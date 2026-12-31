/** Screens for "Create masked copy" and "Download DOCX" in Google Docs. */
var PmuDocScreens = (function () {
  'use strict';

  var PLACES = 60;          // places listed under one name before "and more"
  var NAMES_NOTE = 'The add-on finds only names and IDs you give it here. A name missing from them may only show up as a warning, or may be missed. You must read through the masked copy yourself.';
  var finished = null;      // { projectId, entries } of the copy just made, so it can be downloaded without unlocking again

  // ---------- Shared by both workflows ----------

  function ul(ctx, items) { return ctx.el('ul', {}, items.map(function (x) { return ctx.el('li', {}, [x]); })); }
  function details(ctx, title, children, open) {
    var d = ctx.el('details', {}, [ctx.el('summary', { text: title })].concat(children));
    if (open) d.open = true;
    return d;
  }
  function check(ctx, text, checked, change) {
    var box = ctx.el('input', { type: 'checkbox' });
    box.checked = checked;
    box.addEventListener('change', function () { change(box.checked, box); });
    return ctx.el('label', { cls: 'check' }, [box, ctx.el('span', {}, typeof text === 'string' ? [text] : text)]);
  }
  function again(ctx, view, quiet) { return ctx.button('Start again', function () { PmuShell.start(view); }, !quiet); }

  function shown(ctx, c) { return [c.before, ctx.el('b', { text: c.match }), c.after]; }

  /** Reads a document, asking the user to pick it in Google's window when the add-on has no access yet. */
  async function open(ctx, fileId, then) {
    try {
      return await then(await PmuDocSteps.read(ctx.host, fileId));
    } catch (e) {
      if (e.pmuCode !== 'needs-file-access') throw e;
    }
    var other = !!fileId;
    ctx.screen(other ? 'Allow this file' : 'Allow this document', [
      ctx.p(other ? 'Google has not given the add-on access to that file yet.' : 'The add-on may open only files you choose. Choose this document once, so it can also see suggested edits, people chips and footnotes.'),
      ctx.button(other ? 'Choose the file' : 'Choose this document', function () {
        ctx.run('Opening Google Drive...', function () { return other ? ctx.host('showFileChooser', { what: 'doc' }) : ctx.host('showThisFilePicker'); });
      }, true),
      ctx.button('Continue', function () { ctx.run('Reading the document...', function () { return open(ctx, fileId, then); }); }),
      ctx.p('Choose it in the window that opens, close that window, then choose Continue.', 'muted')
    ]);
    return undefined;
  }

  function stopScreen(ctx, stops, view) {
    ctx.screen('This document cannot be used yet', [
      ctx.note('error', ['Nothing was saved. Fix these first:']), ul(ctx, stops), again(ctx, view)
    ]);
  }

  // ---------- Start ----------

  function docCopies(record) {
    var out = [];
    ((record && record.projects) || []).forEach(function (p) {
      p.outputs.forEach(function (o) {
        var m = /\/document\/d\/([^/]+)\/edit$/.exec(o.url);
        if (m) out.push({ projectId: p.projectId, label: p.label, made: o.made, url: o.url, fileId: m[1] });
      });
    });
    return out.reverse();
  }

  async function start(ctx) {
    finished = null;
    var copies = docCopies(ctx.keyRecord());
    if (!copies.length) { await begin(ctx); return; }
    ctx.screen('Create masked copy', [
      ctx.button('Create a new masked copy', function () { ctx.run('Loading your projects...', function () { return begin(ctx); }); }, true),
      ctx.el('h2', { text: 'Masked copies of this document' }),
      ctx.el('ul', { cls: 'projects' }, copies.map(function (c) {
        return ctx.el('li', {}, [
          ctx.link(c.label + ', ' + c.made, c.url), ctx.el('br'),
          ctx.button('Download DOCX', function () { ctx.run('Loading...', function () { return download(ctx, c); }); })
        ]);
      }))
    ]);
  }

  function begin(ctx) {
    return ctx.chooseProject(async function () {
      var project = ctx.project();
      if (!project.canExtend) {
        ctx.screen('You cannot add to this project', [ctx.note('warn', [project.cannotExtendReason, 'You can still use it to restore files. To mask this document, start a separate project.']), again(ctx, 'mask')]);
        return;
      }
      await open(ctx, null, async function (doc) {
        var stops = PmuDocSteps.stopsOf(doc);
        if (stops.length) { stopScreen(ctx, stops, 'mask'); return; }
        var comments = await ctx.host('readComments', {});
        var work = {
          doc: doc, before: await PmuDocSteps.fingerprint(doc), comments: comments.count, key: project.key, rosters: [], typed: [], typedText: '', everywhere: [],
          choices: new Map(), neutral: new Set(), memory: PiiCore.freshLabelMemory(), people: people(doc), result: null
        };
        namesScreen(ctx, work);
      });
    });
  }

  function people(doc) {
    var seen = {};
    return doc.people.filter(function (x) { var k = x.name + '\n' + x.email; if (seen[k]) return false; seen[k] = true; return true; }).map(function (x) { return { who: x, use: true }; });
  }

  // ---------- Names to look for ----------

  function namesScreen(ctx, work) {
    var known = work.key ? work.key.entries.length : 0;
    var box = ctx.el('textarea', { id: 'typed', rows: '6', style: 'width:100%;font:inherit', spellcheck: 'false', autocomplete: 'off' });
    box.value = work.typedText;
    function keep() { work.typedText = box.value; }
    ctx.screen('Who is in this document?', [
      ctx.p(NAMES_NOTE),
      known ? ctx.note('ok', ['This project already knows ' + known + ' names, IDs and other values. They will be looked for.',
        'Anyone with this project\'s key and passphrase will be able to see the names from this document too. For unrelated work, start a separate project.']) : null,
      ctx.el('h2', { text: 'From a Google Sheet' }),
      work.rosters.length ? ul(ctx, work.rosters.map(function (r, i) {
        return ctx.el('span', {}, [r.name + ', ' + (r.rows.length - r.headerIndex - 1) + ' rows ', ctx.el('button', { type: 'button', cls: 'link', text: 'Remove', click: function () { keep(); work.rosters.splice(i, 1); namesScreen(ctx, work); } })]);
      })) : ctx.p('A class list or roster with names, IDs or emails. Only people found in this document are added to the key.', 'muted'),
      ctx.button(work.rosters.length ? 'Add another Sheet' : 'Choose a Sheet', function () { keep(); rosterChoose(ctx, work); }, !known),
      ctx.el('label', { for: 'typed', text: 'Or type them, one on each line' }), box,
      ctx.p('For example "Name: Ada Lovelace", "First: Ada", "ID: 48213", "Email: ada@school.example". A line with no tag is masked as Other.', 'muted'),
      work.people.length ? ctx.el('h2', { text: 'People chips in this document' }) : null,
      work.people.length ? ctx.el('div', {}, work.people.map(function (x) { return check(ctx, 'Mask ' + (x.who.name || x.who.email), x.use, function (on) { x.use = on; }); })) : null,
      ctx.button('Find and mask', function () {
        keep();
        ctx.run('Looking for names...', async function () {
          var typed = PiiCore.parseKnownValues(work.typedText);
          if (!known && !typed.length && !work.rosters.length) throw PmuFlow.PmuError('no-names', 'Choose a Sheet or type at least one name first.');
          work.typed = typed.concat(PmuDocSteps.peopleValues(work.people.filter(function (x) { return x.use; }).map(function (x) { return x.who; })));
          await remask(ctx, work);
        });
      }, true)
    ]);
  }

  function rosterChoose(ctx, work) {
    ctx.screen('Choose a Sheet', [
      ctx.p('Choose the Google Sheet that lists the people in this document. The add-on reads it and does not change it.'),
      ctx.button('Choose a Sheet', function () { ctx.run('Opening Google Drive...', function () { return ctx.host('showFileChooser', { what: 'sheet' }); }); }, true),
      ctx.button('Continue', function () {
        ctx.run('Reading the Sheet...', async function () {
          var file = await ctx.host('chosenFile', { what: 'sheet' });
          if (!file) throw PmuFlow.PmuError('no-file', 'No Sheet has been chosen yet. Choose one in the window, close the window, then choose Continue.');
          var tabs = await ctx.host('rosterTabs', { fileId: file.fileId });
          if (!tabs.length) throw PmuFlow.PmuError('no-tabs', 'That spreadsheet has no tab with cells.');
          if (tabs.length === 1) { await rosterTab(ctx, work, file, tabs[0]); return; }
          ctx.screen('Which tab has the names?', tabs.map(function (t) {
            return ctx.button(t.title + (t.hidden ? ' (hidden)' : ''), function () { ctx.run('Reading the tab...', function () { return rosterTab(ctx, work, file, t); }); });
          }).concat([ctx.el('div', {}, [ctx.button('Back', function () { namesScreen(ctx, work); })])]));
        });
      }),
      ctx.button('Back', function () { namesScreen(ctx, work); }),
      ctx.p('Choose it in the window that opens, close that window, then choose Continue.', 'muted')
    ]);
  }

  async function rosterTab(ctx, work, file, tab) {
    var rows = [];
    for (var start = 0; start < tab.rowCount;) {
      var got = await ctx.host('rosterRows', { fileId: file.fileId, title: tab.title, start: start });
      // Google leaves out blank rows at the end of a batch, so each batch goes where it belongs.
      got.rows.forEach(function (r, i) { rows[start + i] = r; });
      start = got.next;
    }
    var width = 0;
    for (var i = 0; i < rows.length; i++) { rows[i] = rows[i] || []; width = Math.max(width, rows[i].length); }
    if (!width) throw PmuFlow.PmuError('empty', 'That tab is empty.');
    rosterColumns(ctx, work, { id: 'roster-' + file.fileId + '-' + tab.title, name: (file.name || 'Sheet') + ' / ' + tab.title, kind: 'table', rows: rows, width: width, headerIndex: PiiCore.detectHeaderRow(rows) });
  }

  var ROSTER_TYPES = [['remove', 'Not used'], ['first', 'First name'], ['last', 'Last name'], ['full', 'Full name'], ['id', 'ID number (any kind)'], ['email', 'Email']];

  function rosterColumns(ctx, work, r) {
    var columns = [], header = r.headerIndex >= 0 ? r.rows[r.headerIndex] || [] : [];
    for (var c = 0; c < r.width; c++) {
      var suggested = r.headerIndex >= 0 ? PiiCore.suggestColumnType(header[c] || '') : 'remove';
      columns.push(ROSTER_TYPES.some(function (t) { return t[0] === suggested; }) ? suggested : 'remove');
    }
    var number = ctx.el('input', { type: 'text', id: 'header-row', inputmode: 'numeric' });
    number.value = r.headerIndex + 1;
    ctx.screen('Check the columns', [
      ctx.p(r.name),
      ctx.el('label', { for: 'header-row', text: 'Row with the column headings (0 if there is none)' }), number,
      ctx.button('Use this row', function () {
        ctx.run('Checking...', async function () {
          var n = Number(number.value);
          if (!/^\d+$/.test(number.value.trim()) || n > r.rows.length) throw PmuFlow.PmuError('row', 'Type a row number from 0 to ' + r.rows.length + '.');
          r.headerIndex = n - 1;
          rosterColumns(ctx, work, r);
        });
      })
    ].concat(columns.map(function (type, c) {
      var example = r.rows.slice(r.headerIndex + 1).map(function (row) { return row[c]; }).filter(Boolean)[0] || '';
      var select = ctx.el('select', { id: 'col-' + c }, ROSTER_TYPES.map(function (t) { return ctx.el('option', { value: t[0], text: t[1] }); }));
      select.value = type;
      select.addEventListener('change', function () { columns[c] = select.value; });
      return ctx.el('div', {}, [ctx.el('label', { for: 'col-' + c, text: (header[c] || 'Column ' + PiiCore.columnLetter(c)) + (example ? ' (such as ' + example + ')' : '') }), select]);
    })).concat([
      ctx.button('Use these names', function () {
        ctx.run('Checking the Sheet...', async function () {
          if (columns.every(function (t) { return t === 'remove'; })) throw PmuFlow.PmuError('columns', 'Say what at least one column holds.');
          var part = { id: r.id, name: r.name, hidden: false, kind: 'table', rows: r.rows, headerIndex: r.headerIndex, columnTypes: columns };
          var pre = await PiiCore.preflight({ parts: [part] }, {});
          if (pre.stops.length) throw PmuFlow.PmuError('roster', pre.stops[0].message + ' (' + pre.stops[0].places.map(function (x) { return x.where; }).join(', ') + ')');
          work.rosters = work.rosters.filter(function (x) { return x.id !== part.id; }).concat([part]);
          namesScreen(ctx, work);
        });
      }, true),
      ctx.button('Back', function () { namesScreen(ctx, work); })
    ]));
  }

  // ---------- Review ----------

  async function remask(ctx, work) {
    if (work.result) work.result.free.occ.forEach(function (o) { if (o.checked !== o.defaultChecked) work.choices.set(o.id, o.checked); else work.choices.delete(o.id); });
    try { work.result = await PmuDocSteps.mask(work); } catch (e) {
      if (!e.stops) throw e;
      stopScreen(ctx, e.stops.map(function (s) { return s.message + (s.places.length ? ' (' + s.places.map(function (x) { return x.where + (x.match ? ': "' + x.match + '"' : ''); }).join('; ') + ')' : ''); }), 'mask');
      return;
    }
    work.unapplied = false;
    work.warningsSeen = false;
    reviewScreen(ctx, work);
  }

  /** Places grouped by what was found and what replaces it. */
  function groups(items, idOf, headingOf) {
    var map = new Map();
    items.forEach(function (o) {
      var id = idOf(o);
      if (!map.has(id)) map.set(id, { heading: headingOf(o), items: [] });
      map.get(id).items.push(o);
    });
    return Array.from(map.values());
  }

  /** One group with a checkbox for all of it and one for each place. `describe(o)` gives { where, before, match, after }. */
  function groupBox(ctx, g, describe, changed) {
    var boxes = [];
    var all = check(ctx, g.heading + ' (' + g.items.length + (g.items.length === 1 ? ' place)' : ' places)'), g.items.every(function (o) { return o.checked; }), function (on) {
      g.items.forEach(function (o) { o.checked = on; });
      boxes.forEach(function (b) { b.checked = on; });
      changed();
    });
    var places = g.items.slice(0, PLACES).map(function (o) {
      var d = describe(o), label = check(ctx, [d.where + ': '].concat(shown(ctx, d)), o.checked, function (on) {
        o.checked = on;
        all.querySelector('input').checked = g.items.every(function (x) { return x.checked; });
        changed();
      });
      boxes.push(label.querySelector('input'));
      return label;
    });
    if (g.items.length > PLACES) places.push(ctx.p('And ' + (g.items.length - PLACES) + ' more, which follow the box above.', 'muted'));
    return ctx.el('div', {}, [all, details(ctx, 'Show places', places)]);
  }

  function reviewScreen(ctx, work) {
    var result = work.result, doc = work.doc, leak = result.leak, manyTabs = doc.tabs.length > 1;
    var blocks = doc.tabs.map(PmuDocRead.blocks);
    function describe(o) {
      var p = blocks[o.part][o.row];
      return { where: (manyTabs ? doc.tabs[o.part].name + ', ' : '') + p.where, before: p.text.slice(Math.max(0, o.start - 25), o.start), match: o.text, after: p.text.slice(o.end, o.end + 25) };
    }
    function group(list) {
      return groups(list, function (o) { return o.text + '\u0000' + o.replacement + '\u0000' + o.reason; }, function (o) {
        return '"' + o.text + '" becomes ' + o.replacement + (o.reason ? ': ' + PiiCore.LOOK_REASON_TEXT[o.reason] : '');
      }).map(function (g) { return groupBox(ctx, g, describe, changed); });
    }
    var look = result.free.occ.filter(function (o) { return o.confidence === 'look'; }), sure = result.free.occ.filter(function (o) { return o.confidence !== 'look'; });
    var apply = ctx.button('Apply checked', function () {
      ctx.run('Checking again...', async function () {
        await PiiCore.reapplyFreeText(result);
        work.unapplied = false;
        work.warningsSeen = false;
        reviewScreen(ctx, work);
      });
    });
    apply.hidden = !work.unapplied;
    function changed() { work.unapplied = true; apply.hidden = false; }
    function maskToo(type, text) {
      ctx.run('Masking it...', function () { work.everywhere.push({ type: type, text: text }); return remask(ctx, work); });
    }

    var children = [
      ctx.p(result.free.occ.length ? result.stats.freeReplaced + ' places will be masked.' : 'None of the names you gave were found in this document.'),
      look.length ? ctx.el('h2', { text: 'Check these' }) : null
    ].concat(group(look), [
      sure.length ? details(ctx, 'Will be masked (' + sure.length + ')', group(sure)) : null,
      apply
    ]);

    if (leak.blockers.length) {
      children.push(ctx.el('h2', { text: 'Possible leaks to fix' }));
      leak.blockers.forEach(function (b) {
        children.push(ctx.note('error', [
          ctx.el('p', {}, ['"' + b.value + '" is still in ' + (manyTabs ? 'tab "' + b.partName + '": ' : 'the text: ')].concat(b.places.length ? shown(ctx, b.places[0]) : [])),
          ctx.button('Mask it everywhere', function () { maskToo(b.type || 'other', b.value); })
        ]));
      });
    }
    if (leak.warnings.length) {
      children.push(ctx.el('h2', { text: 'Look at these' }));
      leak.warnings.forEach(function (w) {
        w.kinds.forEach(function (k) {
          children.push(details(ctx, k.text + (manyTabs ? ', in "' + w.partName + '"' : '') + ' (' + k.count + ')', [ctx.el('ul', {}, k.examples.map(function (x) {
            return ctx.el('li', {}, [x.where + ': '].concat(shown(ctx, x), [' ', ctx.el('button', { type: 'button', cls: 'link', text: 'Mask "' + x.match + '"', click: function () {
              var isName = k.kind === 'title-name' && /\s/.test(x.match);
              maskToo(isName ? 'full' : k.kind === 'digits' || k.kind === 'id-cue' ? 'id' : 'other', x.match);
            } })]));
          })), k.count > k.examples.length ? ctx.p('Only the first ' + k.examples.length + ' are shown.', 'muted') : null], true));
        });
      });
      children.push(check(ctx, 'I looked at these. What is left can stay.', !!work.warningsSeen, function (on) { work.warningsSeen = on; }));
    }

    var more = ctx.el('textarea', { id: 'more', rows: '3', style: 'width:100%;font:inherit', spellcheck: 'false', autocomplete: 'off' });
    children.push(details(ctx, 'Add a name that was missed', [
      ctx.el('label', { for: 'more', text: 'One on each line, such as "Name: Ada Lovelace"' }), more,
      ctx.button('Mask these too', function () {
        ctx.run('Masking them...', function () { work.everywhere = work.everywhere.concat(PiiCore.parseKnownValues(more.value)); return remask(ctx, work); });
      })
    ]));

    children.push(details(ctx, manyTabs ? 'Tab names (' + doc.tabs.length + ')' : 'Tab name', result.names.map(function (n) {
      return ctx.el('div', {}, [
        ctx.p('"' + n.oldName + '" ' + (n.newName === n.oldName ? 'stays the same.' : 'becomes "' + n.newName + '". ' + n.reason)),
        n.status === 'neutral' ? null : ctx.el('button', { type: 'button', cls: 'link', text: 'Use a neutral name', click: function () { ctx.run('Changing it...', function () { work.neutral.add(n.partId); return remask(ctx, work); }); } })
      ]);
    }), result.names.some(function (n) { return n.newName !== n.oldName; })));

    var left = {}, hidden = PiiCore.checkStrings(doc.leftOut.map(function (x) { return { text: x.text, where: x.where }; }).concat([{ text: doc.title, where: 'Title' }]), result);
    doc.leftOut.forEach(function (x) { (left[x.what] = left[x.what] || []).push((manyTabs ? x.tab + ', ' : '') + x.where); });
    children.push(details(ctx, 'Left out of the masked copy', [
      ul(ctx, Object.keys(left).map(function (k) { return k + ': ' + left[k].slice(0, 20).join('; ') + (left[k].length > 20 ? '; and ' + (left[k].length - 20) + ' more' : ''); })
        .concat(work.comments ? ['Comments: ' + work.comments] : [], ['The document\'s title and history'])),
      ctx.p('The add-on cannot read text inside pictures and drawings. Each one is replaced by a note in brackets.'),
      hidden.length ? ctx.p('Link addresses, picture descriptions, chips or the title held ' + hidden.length + ' possible names, numbers or addresses. None of them is copied.') : null
    ], doc.leftOut.length > 0 || work.comments > 0));
    children.push(details(ctx, 'Formatting that may change', [ul(ctx, doc.notKept.concat(['The look of heading styles you customized', 'Bookmarks and links within the document']))]));

    children.push(
      ctx.el('h2', { text: 'Where it is saved' }),
      ctx.p('The masked copy goes to your private "Masked" folder. The key goes to this project\'s own private folder. Nobody else can open them unless you share them yourself. This document gets a key record on a last page; nothing else in it changes.'),
      ctx.button('Create masked copy', function () { ctx.run('Checking...', function () { return create(ctx, work); }); }, true),
      ctx.button('Back to names', function () { namesScreen(ctx, work); }),
      ctx.p(PiiCore.messages.reviewReminder, 'muted')
    );
    ctx.screen('Review possible leaks', children);
  }

  // ---------- Create ----------

  async function create(ctx, work) {
    var gate = PiiCore.downloadGate(work.result.leak, 'create', { warningsReviewed: work.warningsSeen || !work.result.leak.warnings.length, unappliedChanges: work.unapplied });
    if (!gate.allowed) throw PmuFlow.PmuError('review', gate.reasons.join(' '));
    var project = ctx.project();
    if (project.isNew) {
      // Until now the project's name could be checked only for general patterns.
      var label = PiiCore.checkProjectLabel(project.label, work.result);
      if (label.changed) {
        project.label = label.label;
        throw PmuFlow.PmuError('label', 'The project name may identify someone in this document, so the project will be called "' + label.label + '". Choose "Create masked copy" again to go on.');
      }
    }
    await PmuDocSteps.requireUnchanged(ctx.host, work.doc.fileId, work.before);
    var built = await PmuDocSteps.nextKey(project, work.result.entries);
    if (work.resume) await PmuFlow.cleanUp({ call: ctx.call, host: ctx.host }, work.resume);
    work.resume = null;

    var status = ctx.el('div', {}), reached = null, step = 0;
    ctx.screen('Creating the masked copy', [ctx.p('Keep this panel open. A long document can take a few minutes.'), status]);
    var output = PmuDocSteps.output(ctx.host, work, work.result, work.before, function () { status.textContent = 'Writing the masked copy, part ' + (++step) + '...'; });
    var SAY = { 'key-saved': 'The key is saved.', 'file-created': 'Writing the masked copy...', 'file-verified': 'The masked copy passed its checks.', 'pointer-saved': 'The key record is saved in this document.', complete: 'Finished.' };
    try {
      var done = await ctx.saveOutput({ built: built, write: output.write, verify: output.verify, onStep: function (s) { reached = s; status.textContent = SAY[s]; } });
      finished = { projectId: done.projectId, entries: work.result.entries, mergeRefused: output.info.mergeRefused };
      doneScreen(done, ctx);
    } catch (e) {
      ctx.screen('The masked copy is not finished', [
        ctx.note('error', [reached ? 'It stopped partway. Do not use the unfinished copy.' : 'Nothing was saved.']),
        e.pmuCode === 'conflict' ? ctx.p('A colleague, or you in another file, added names to this project after you opened it. Your review was set aside. Start again to use the newest key.') : null,
        ctx.p(reached ? 'Choose Start again to see which steps finished, and to finish it or clean up.' : 'Choose Start again to review the document as it is now.'),
        again(ctx, 'mask')
      ]);
      throw e;
    }
  }

  /** Review again, because a masked file that was not finished cannot be trusted. The old attempt goes to the trash just before saving. */
  function resume(run, ctx) {
    return ctx.chooseProject(async function () {
      var project = ctx.project();
      if (project.projectId !== run.projectId) throw PmuFlow.PmuError('other-project', 'Choose "' + run.label + '" to finish this copy. To use another project, go back and choose Clean up.');
      await open(ctx, null, async function (doc) {
        var stops = PmuDocSteps.stopsOf(doc);
        if (stops.length) { stopScreen(ctx, stops, 'mask'); return; }
        var comments = await ctx.host('readComments', {});
        namesScreen(ctx, {
          doc: doc, before: await PmuDocSteps.fingerprint(doc), comments: comments.count, key: project.key, rosters: [], typed: [], typedText: '', everywhere: [],
          choices: new Map(), neutral: new Set(), memory: PiiCore.freshLabelMemory(), people: people(doc), result: null, resume: run
        });
      });
    });
  }

  function doneScreen(done, ctx) {
    var copy = { projectId: done.projectId, label: done.label, url: done.maskedUrl, fileId: done.maskedFileId || (/\/d\/([^/]+)\//.exec(done.maskedUrl) || [])[1] };
    ctx.screen('Masked copy finished', [
      ctx.note('ok', ['The key was saved first, and the masked copy passed its checks.']),
      ctx.note('warn', ['Read through the masked copy before you give it to an AI tool. Names you did not list may still be in it. It is pseudonymized, not anonymous.']),
      ctx.link('Open the masked copy', copy.url), ctx.el('br'),
      ctx.button('Download DOCX', function () { ctx.run('Checking the masked copy...', function () { return download(ctx, copy); }); }, true),
      finished && finished.mergeRefused ? ctx.p('Google did not merge some table cells again, so a table may look different.', 'muted') : null,
      ctx.p('You can edit the masked copy first. It is checked again before every download.', 'muted'),
      details(ctx, 'What to tell the AI tool', [ctx.p(PiiCore.messages.aiInstructions)]),
      ctx.p('Only you can open the masked copy and its key. Share them yourself in Google Drive if you work with a colleague. Sharing the masked copy does not share the key.', 'muted')
    ]);
  }

  // ---------- Download ----------

  function download(ctx, copy) {
    async function go(entries) {
      await open(ctx, copy.fileId, async function () {
        var checked = await PmuDocSteps.recheck(ctx.host, copy.fileId, entries);
        if (checked.stops.length) {
          ctx.screen('Fix the masked copy first', [ul(ctx, checked.stops), ctx.link('Open the masked copy', copy.url), ctx.el('br'), ctx.button('Check again', function () { ctx.run('Checking...', function () { return go(entries); }); }, true)]);
          return;
        }
        var need = [];
        function must(text) { var item = { ok: false }; need.push(item); return check(ctx, text, false, function (on) { item.ok = on; }); }
        var children = [];
        checked.leak.blockers.forEach(function (b) {
          children.push(ctx.note('error', [ctx.el('p', {}, ['"' + b.value + '" is in "' + b.partName + '": '].concat(b.places.length ? shown(ctx, b.places[0]) : [])), must('I checked this, and it can stay')]));
        });
        checked.findings.forEach(function (f) { children.push(ctx.note('error', [f.where + ': ' + f.match, must('I checked this, and it can stay')])); });
        checked.unseen.forEach(function (u) { children.push(ctx.note('warn', [u, must('I checked this, and it can stay')])); });
        if (checked.leak.warnings.length) {
          var lines = [];
          checked.leak.warnings.forEach(function (w) { w.kinds.forEach(function (k) { k.examples.forEach(function (x) { lines.push(ctx.el('span', {}, [w.partName + ', ' + x.where + ': '].concat(shown(ctx, x)))); }); }); });
          children.push(details(ctx, 'Words and numbers to look at (' + checked.leak.warningCount + ')', [ul(ctx, lines)], true), must('I looked at these'));
        }
        ctx.screen(children.length ? 'Review before download' : 'Ready to download', [
          children.length ? ctx.p('This is the masked copy as it is now. To fix something, edit the masked copy, then choose Check again.') : ctx.note('ok', ['The check found nothing in the masked copy as it is now.'])
        ].concat(children, [
          ctx.button('Download DOCX', function () {
            ctx.run('Making the Word file...', async function () {
              if (need.some(function (x) { return !x.ok; })) throw PmuFlow.PmuError('review', 'Check every item in the list first.');
              var file = await PmuDocSteps.docx(ctx.host, checked);
              save(file);
              ctx.screen('Download started', [
                ctx.note('ok', ['Look for "' + file.name + '" in your downloads.']),
                file.authors.length ? ctx.note('warn', ['Google wrote this name into the Word file\'s details: ' + file.authors.join(', ') + '.']) : null,
                ctx.note('warn', ['Read through the file before you give it to an AI tool.'])
              ]);
            });
          }, true),
          ctx.button('Check again', function () { ctx.run('Checking...', function () { return go(entries); }); }),
          ctx.link('Open the masked copy', copy.url)
        ]));
      });
    }
    if (finished && finished.projectId === copy.projectId) return go(finished.entries);
    return ctx.chooseProject(function () {
      if (ctx.project().projectId !== copy.projectId) throw PmuFlow.PmuError('other-project', 'This copy was made with "' + copy.label + '". Go back and choose that project.');
      return go(ctx.project().key.entries);
    });
  }

  /** Saves without leaving the panel or opening a window. */
  function save(file) {
    var url = URL.createObjectURL(new Blob([PmuDocx.bytesOf(file.base64)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    var a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.target = '_self';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  PmuShell.registerWorkflow('mask', { start: start, resume: resume, done: doneScreen });

  return { open: open, stopScreen: stopScreen, details: details, check: check, ul: ul, again: again, groupBox: groupBox, docCopies: docCopies };
})();
