/** "Create masked copy": tabs, column types, review, saving. */
(function () {
  'use strict';
  var ui = PmuSheetsUi;
  var TYPE_TEXT = { first: 'First name', last: 'Last name', id: 'ID', email: 'Email', other: 'Other' };

  function newState(about, resumeRun) {
    return {
      about: about, resumeRun: resumeRun || null, file: null, prints: null, choices: {}, extraText: '',
      everywhere: [], splitGroups: new Set(), reviewChoices: new Map(), neutralNames: new Set(), labelMemory: PiiCore.freshLabelMemory(),
      result: null, warningsReviewed: false, unapplied: false
    };
  }

  // ---------- 1. The file and its tabs ----------

  async function start(ctx, resumeRun) {
    var about = await ctx.host('inspectSpreadsheet', {});
    var masked = PmuSheets.maskedName(about.name);
    if (masked) {
      ctx.screen('This is a masked copy', [
        ctx.p('You can download it as an Excel file, or put the real names back.'),
        ctx.button('Download XLSX', function () {
          ctx.run('Checking...', function () {
            return ui.withAccess(ctx, function (now) { return PmuDownload.unlockThenCheck(ctx, { fileId: now.fileId, name: now.name }); });
          });
        }, true),
        ctx.p('To put real names back, choose Extensions, then this add-on, then "Restore edited copy".', 'muted')
      ]);
      return;
    }
    var record = ctx.keyRecord(), copies = [];
    if (record && !resumeRun) record.projects.forEach(function (p) {
      p.outputs.forEach(function (o) { copies.unshift({ projectId: p.projectId, label: p.label, made: o.made, url: o.url, fileId: o.url.split('/')[5] }); });
    });
    if (!copies.length) { await ui.withAccess(ctx, function (now) { showTabs(ctx, newState(now, resumeRun)); }); return; }
    ctx.screen('Create masked copy', [
      ctx.button('Create a new masked copy', function () { ctx.run('Looking at the tabs...', function () { return ui.withAccess(ctx, function (now) { showTabs(ctx, newState(now)); }); }); }, true),
      ctx.el('h2', { text: 'Masked copies of this file' })
    ].concat(copies.map(function (c) {
      return ctx.el('div', { cls: 'finding' }, [
        ctx.el('strong', { text: c.label + ', ' + c.made }), ctx.el('div', {}, [ctx.link('Open', c.url)]),
        ctx.button('Download XLSX', function () { ctx.run('Loading your projects...', function () { return PmuDownload.unlockThenCheck(ctx, c); }); })
      ]);
    })));
  }

  function showTabs(ctx, st) {
    var tabs = st.about.tabs, bad = tabs.filter(function (t) { return t.problem; });
    ctx.screen('Tabs in this file', [
      ctx.p('The masked copy will have one tab for each of these, in the same order. Hidden tabs are included and checked like the others.'),
      ctx.el('ul', {}, tabs.map(function (t) {
        return ctx.el('li', { text: t.name + (t.hidden ? ' (hidden)' : '') + (t.isKeyRecord ? ' - key record, left out' : t.problem ? ' - cannot be masked' : '') });
      })),
      bad.length ? ctx.note('error', bad.map(function (t) { return '"' + t.name + '": ' + t.problem; }).concat(['Nothing can be masked until this is fixed. You could make a copy of the file without that tab.'])) : null,
      bad.length ? null : ctx.button('Continue', function () {
        ctx.run('Loading your projects...', function () { return ctx.chooseProject(function () { return projectChosen(ctx, st); }); });
      }, true)
    ]);
  }

  async function projectChosen(ctx, st) {
    var project = ctx.project();
    if (st.resumeRun && project.projectId !== st.resumeRun.projectId) throw PmuFlow.PmuError('wrong-project', 'The unfinished copy belongs to "' + st.resumeRun.label + '". Choose that project, or go back and clean up the unfinished copy.');
    if (!project.canExtend) throw PmuFlow.PmuError('cannot-extend', project.cannotExtendReason);
    st.file = await PmuSheets.readFile(ctx.host, st.about, ui.setBusy);
    st.prints = await PmuSheets.fingerprint(PiiCore, st.file);
    st.file.tabs.forEach(function (t) { st.choices[t.id] = PmuSheets.suggestChoices(PiiCore, t); });
    showColumns(ctx, st);
  }

  // ---------- 2. Header rows and column types ----------

  function showColumns(ctx, st) {
    var extra = ctx.el('textarea', { id: 'extra', rows: '4', spellcheck: 'false' });
    extra.value = st.extraText;
    var children = [
      ctx.p('For each tab, check the header row and what each column holds. These are only guesses until you confirm them.'),
      ctx.note('', ['Two people with the same first name share one label. Match people by ID, not by name.'])
    ];
    st.file.tabs.forEach(function (tab, i) { children.push(tabSection(ctx, st, tab, i === 0)); });
    children.push(ctx.el('label', { for: 'extra', text: 'Extra words to mask (optional)' }), ctx.p('One on each line, such as nicknames. Start a line with First:, Last: or Other:.', 'muted'), extra);
    children.push(ctx.button('Review possible leaks', function () {
      ctx.run('Masking...', async function () {
        st.extraText = extra.value;
        var open = st.file.tabs.filter(function (t) { return !st.choices[t.id].confirmed; });
        if (open.length) throw PmuFlow.PmuError('confirm', 'Check and confirm every tab first. Left: ' + open.map(function (t) { return '"' + t.name + '"'; }).join(', ') + '.');
        await maskAndReview(ctx, st);
      });
    }, true));
    ctx.screen('What is in each column?', children);
  }

  function tabSection(ctx, st, tab, open) {
    var choice = st.choices[tab.id], box = ui.details(ctx, '', [], open);
    function title() { box.firstChild.textContent = tab.name + (tab.hidden ? ' (hidden)' : '') + (choice.confirmed ? ' - confirmed' : ' - not confirmed yet'); }
    function draw() {
      choice = st.choices[tab.id];
      while (box.childNodes.length > 1) box.removeChild(box.lastChild);
      title();
      if (!tab.rowCount) { box.appendChild(ctx.p('This tab is empty. The masked copy will have an empty tab here.')); return; }
      var facts = [];
      if (tab.hiddenRows) facts.push(ui.count(tab.hiddenRows, 'hidden row'));
      if (tab.filteredRows) facts.push(ui.count(tab.filteredRows, 'filtered-out row'));
      if (tab.hiddenColumns.length) facts.push(ui.count(tab.hiddenColumns.length, 'hidden column'));
      if (facts.length) box.appendChild(ctx.note('', ['Included too: ' + facts.join(', ') + '.']));
      var options = [{ value: -1, text: 'No header row' }];
      for (var r = 0; r < Math.min(50, tab.rowCount); r++) options.push({ value: r, text: 'Row ' + (r + 1) + ': ' + tab.text[r].filter(Boolean).slice(0, 4).join(', ').slice(0, 60) });
      box.appendChild(ctx.el('p', { text: 'Header row', cls: 'label' }));
      box.appendChild(ui.select(ctx, 'Header row of ' + tab.name, options, choice.headerRow, function (v) {
        st.choices[tab.id] = PmuSheets.suggestChoices(PiiCore, tab, Number(v));
        draw();
      }));
      if (choice.headerRow > 0) box.appendChild(ctx.note('warn', [choice.headerRow === 1 ? 'Row 1 is above the header and will be left out.' : 'Rows 1 to ' + choice.headerRow + ' are above the header and will be left out.']));
      for (var c = 0; c < tab.columnCount; c++) box.appendChild(columnRow(c));
      box.appendChild(ui.check(ctx, 'I checked the header row and every column of this tab', choice.confirmed, function (on) { choice.confirmed = on; title(); }));
    }
    function columnRow(c) {
      var name = choice.headerRow < 0 ? '' : tab.text[choice.headerRow][c], samples = [];
      for (var r = choice.headerRow + 1; r < tab.rowCount && samples.length < 3; r++) if (tab.text[r][c]) samples.push(tab.text[r][c].slice(0, 40));
      var label = PiiCore.columnLetter(c) + (name ? ': ' + name : ' (no header)') + (tab.hiddenColumns.indexOf(c) !== -1 ? ' (hidden)' : '');
      return ctx.el('div', { cls: 'finding' }, [
        ctx.el('strong', { text: label }), ctx.p(samples.length ? samples.join(' | ') : 'No values', 'muted'),
        ui.select(ctx, 'Type of column ' + label, PiiCore.COLUMN_TYPES, choice.types[c], function (v) {
          choice.types[c] = v;
          choice.confirmed = false;
          var last = box.lastChild.querySelector('input');
          if (last) last.checked = false;
          title();
        })
      ]);
    }
    draw();
    return box;
  }

  // ---------- 3. Review ----------

  async function maskAndReview(ctx, st) {
    var project = ctx.project();
    ui.setBusy('Looking for names on every tab...');
    try {
      st.result = await PiiCore.maskSource(PmuSheets.buildSource(PiiCore, st.file, st.choices), {
        reuseEntries: project.key ? project.key.entries : [], extraWords: PiiCore.parseExtraWords(st.extraText), knownValues: PmuSheets.hiddenValues(st.file, st.choices),
        everywhere: st.everywhere, splitGroups: st.splitGroups, reviewChoices: st.reviewChoices, neutralNames: st.neutralNames, labelMemory: st.labelMemory
      }, function (f) { ui.setBusy('Masking... ' + Math.round(f * 100) + '%'); });
    } catch (e) {
      if (!e || !e.stops) throw e;
      st.result = null;
      ctx.screen('This file cannot be masked yet', [ctx.note('error', ['Nothing was saved. Fix these first:'])].concat(e.stops.map(function (s) {
        return ctx.el('div', { cls: 'finding' }, [ctx.p(s.message), s.places.length ? ui.list(ctx, s.places.map(function (x) { return x.where + (x.match ? ': ' + x.match : ''); })) : null,
          s.count > s.places.length ? ctx.p('and ' + (s.count - s.places.length) + ' more', 'muted') : null]);
      }), [
        ctx.p('If you change the original, start again from the menu so the add-on reads it afresh.'),
        ctx.button('Back to the columns', function () { showColumns(ctx, st); }, true)
      ]));
      return;
    }
    st.warningsReviewed = !st.result.leak.warnings.length;
    st.unapplied = false;
    await showReview(ctx, st);
  }

  async function showReview(ctx, st) {
    var result = st.result, leak = result.leak, project = ctx.project();
    var folder = await ctx.call('outputFolderStatus', { type: 'masked' });
    function again(change) { return function () { ctx.run('Masking again...', function () { change(); return maskAndReview(ctx, st); }); }; }
    function nameOf(x) { return 'Tab "' + result.parts[x.part].sourceName + '"'; }
    function everywhere(values) {
      return again(function () {
        values.forEach(function (v) { if (!st.everywhere.some(function (x) { return x.type === v.type && x.text === v.text; })) st.everywhere.push(v); });
      });
    }

    var children = [ctx.p(ui.count(result.parts.length, 'tab') + ', ' + ui.count(result.stats.cellsMasked + result.stats.freeReplaced, 'value') + ' masked, ' + ui.count(result.stats.newEntries, 'new label') + '.')];

    // Blockers
    if (leak.blockers.length) children.push(ctx.note('error', [ui.count(leak.blockers.length, 'possible leak') + ' must be fixed before a masked copy can be made.']));
    else children.push(ctx.note('ok', ['No known names, IDs or emails were left on any tab.']));
    children.push(ui.longList(ctx, leak.blockers, function (b) {
      var fix = null, partId = result.parts[b.part].id;
      if (b.kind === 'format' || b.kind === 'hidden-value') {
        fix = ctx.button('Save this column as the text it shows', again(function () { var list = st.choices[partId].asText; if (list.indexOf(b.col) === -1) list.push(b.col); }));
      } else if (b.col < 0) {
        fix = ctx.button('Use a neutral tab name', again(function () { st.neutralNames.add(partId); }));
      } else {
        fix = ctx.button('Mask it everywhere', everywhere([{ type: b.type, text: b.value }]));
      }
      return ctx.el('div', { cls: 'finding' }, [
        ctx.el('strong', { text: nameOf(b) + (b.col < 0 ? '' : ', column ' + PiiCore.columnLetter(b.col)) }), ctx.p(ui.BLOCKER_TEXT[b.kind] + ' (' + b.count + ')'),
        ui.list(ctx, b.places.map(ui.place)), fix
      ]);
    }));

    // Free text
    var look = result.free.occ.filter(function (o) { return o.confidence === 'look'; }), sure = result.free.occ.filter(function (o) { return o.confidence !== 'look'; });
    var apply = ctx.button('Apply checked', function () {
      ctx.run('Applying...', async function () {
        await PiiCore.reapplyFreeText(st.result);
        st.unapplied = false;
        st.warningsReviewed = !st.result.leak.warnings.length;
        await showReview(ctx, st);
      });
    });
    function freeItem(o) {
      var tab = st.file.tabs[o.part], h = st.choices[tab.id].headerRow, text = String(tab.text[h + 1 + o.row][o.col]);
      var line = '"' + tab.name + '" ' + PiiCore.columnLetter(o.col) + (h + 2 + o.row) + ': ' + text.slice(Math.max(0, o.start - 20), o.start) + '[' + o.text + ']' + text.slice(o.end, o.end + 20) +
        ' → ' + o.replacement + (o.reason ? ' (' + PiiCore.LOOK_REASON_TEXT[o.reason] + ')' : '');
      return ui.check(ctx, line, o.checked, function (on) { o.checked = on; st.reviewChoices.set(o.id, on); st.unapplied = true; });
    }
    if (result.free.occ.length) {
      children.push(ctx.el('h2', { text: 'Names found in free text' }));
      if (look.length) children.push(ctx.p('Please look at these. Checked words are masked.'), ui.longList(ctx, look, freeItem));
      if (sure.length) children.push(ui.details(ctx, ui.count(sure.length, 'clear match', 'clear matches'), [ui.longList(ctx, sure, freeItem)]));
      children.push(apply);
    }

    // Spellings that share a label
    if (result.mergeGroups.length) {
      children.push(ui.details(ctx, 'Spellings that share a label (' + result.mergeGroups.length + ')', [ui.longList(ctx, result.mergeGroups, function (g) {
        var forms = g.spellings.map(function (s) { return '"' + (s.form === undefined ? s : s.form) + '"'; }).join(', ');
        return ctx.el('div', { cls: 'finding' }, [
          ctx.p(TYPE_TEXT[g.type] + ': ' + forms + (g.merged ? ' share one label.' : ' have separate labels.')),
          g.locked ? null : ctx.button(g.merged ? 'Give them separate labels' : 'Use one label', again(function () { if (g.merged) st.splitGroups.add(g.id); else st.splitGroups.delete(g.id); }))
        ]);
      })]));
    }

    // Warnings
    if (leak.warnings.length) {
      children.push(ctx.el('h2', { text: 'Warnings' }));
      children = children.concat(ui.warningList(ctx, leak, nameOf, function (w) {
        return w.headerValues.length ? [ctx.button('Mask these header words everywhere', everywhere(w.headerValues))] : [];
      }));
      children.push(ui.check(ctx, 'I have reviewed the warnings above', st.warningsReviewed, function (on) { st.warningsReviewed = on; }));
    }

    // Tab names, and what stays behind
    children.push(ctx.el('h2', { text: 'Tab names' }));
    result.names.forEach(function (n) {
      children.push(ctx.el('div', { cls: 'finding' }, [
        ctx.p(n.oldName === n.newName ? '"' + n.oldName + '" stays the same.' : '"' + n.oldName + '" becomes "' + n.newName + '". ' + n.reason),
        n.status === 'neutral' && !st.neutralNames.has(n.partId) ? null : ctx.button(st.neutralNames.has(n.partId) ? 'Use the first suggestion' : 'Use a neutral name', again(function () {
          if (st.neutralNames.has(n.partId)) st.neutralNames.delete(n.partId); else st.neutralNames.add(n.partId);
        }))
      ]));
    });
    var left = st.file.tabs.map(function (t) { var x = PmuSheets.leftOut(t); return x.length ? t.name + ': ' + x.join(', ') : ''; }).filter(Boolean);
    children.push(ui.details(ctx, 'Not copied', [ctx.p('Comments, notes, formulas, links, charts, pictures, named ranges and scripts are never copied.')].concat(left.length ? [ui.list(ctx, left)] : [])));

    // Where it goes
    children.push(ctx.el('h2', { text: 'Where it will be saved' }));
    if (!folder.sharing.isPrivate) children.push(ctx.note('error', ['Other people can open your "' + folder.name + '" folder. Choose "Projects and keys", then "Where files are saved", to use a private one.']));
    if (project.isNew) {
      var label = PiiCore.checkProjectLabel(project.label, result);
      if (label.changed) {
        project.label = label.label;
        children.push(ctx.note('warn', ['The project will be called "' + label.label + '". ' + label.reason]));
      }
    } else {
      children.push(ctx.note('', ['This adds the names in this file to "' + project.label + '". Anyone with that project\'s key and passphrase can see every name in it. Use a separate project for unrelated work.']));
    }
    children.push(
      ctx.p('The masked copy goes to "' + folder.name + '" in your My Drive. The key for "' + project.label + '" goes to its own key folder' + (project.isNew ? ', which starts private too' : '') + '. The add-on shares nothing. To work with a colleague, you share the masked copy, the key folder, or both, in Google Drive.'),
      ctx.button('Create masked copy', function () { ctx.run('Checking that the original has not changed...', function () { return save(ctx, st); }); }, true),
      ctx.button('Back to the columns', function () { showColumns(ctx, st); })
    );
    ctx.screen('Review possible leaks', children);
  }

  // ---------- 4. Saving ----------

  function sameEntries(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  async function save(ctx, st) {
    var project = ctx.project(), result = st.result;
    var gate = PiiCore.downloadGate(result.leak, 'create', { warningsReviewed: st.warningsReviewed, unappliedChanges: st.unapplied });
    if (!gate.allowed) throw PmuFlow.PmuError('review', gate.reasons.join(' '));

    var changed = await PmuSheets.changedSince(PiiCore, ctx.host, st.prints, ui.setBusy);
    if (changed.length) {
      ctx.screen('The original changed', [
        ctx.note('error', ['Nothing was saved. Since you started the review, this changed: ' + changed.join(', ') + '.']),
        ctx.p('If nobody edited it, look for formulas that change by themselves, such as NOW, TODAY or RAND. Replace them with their values, or use a copy of the file.'),
        ctx.button('Read it again and review', function () { ctx.run('Reading...', async function () { showTabs(ctx, newState(await ctx.host('inspectSpreadsheet', {}), st.resumeRun)); }); }, true)
      ]);
      return;
    }

    ui.setBusy('Protecting the key. This takes a few seconds...');
    var built = null, run = st.resumeRun;
    if (project.isNew) built = await PiiCore.buildNextKey({ projectId: project.projectId, projectLabel: project.label, entries: result.entries, importKey: project.importKey, passphrase: project.passphrase });
    else if (!sameEntries(result.entries, project.key.entries)) built = await PiiCore.buildNextKey({ previous: project.keyText, entries: result.entries, passphrase: project.passphrase });

    var written = null, reached = null, steps = ctx.el('div', {});
    var output = {
      built: built,
      write: async function (file) { written = await PmuSheets.writeFile(ctx.host, file.fileId, PmuSheets.planMasked(PiiCore, st.file, result), ui.setBusy); },
      verify: async function (file) {
        await PmuSheets.verifyMasked(PiiCore, ctx.host, file.fileId, result, written, ui.setBusy);
        ui.setBusy('Checking the original once more...');
        await PmuSheets.requireUnchanged(PiiCore, ctx.host, st.prints);
      },
      onStep: function (step) { reached = step; steps.appendChild(ctx.p('Done: ' + STEP_TEXT[step])); }
    };
    ctx.screen('Creating the masked copy', [ctx.p('Keep this panel open.'), steps]);
    var done;
    try {
      if (run && !built && run.keyVersion === project.keyVersion) {
        done = await PmuFlow.continueRun(Object.assign({ call: ctx.call, host: ctx.host }, output), run);
      } else {
        // The unfinished copy cannot be used with this review, so it is cleaned up and a new one is made.
        if (run) await PmuFlow.cleanUp({ call: ctx.call, host: ctx.host }, run);
        st.resumeRun = null;
        done = await ctx.saveOutput(output);
      }
    } catch (e) {
      if (e && e.pmuCode === 'conflict' && !project.isNew) { showConflict(ctx, st); return; }
      if (!reached) {
        // Nothing was saved, so the review is still good and can be tried again.
        await showReview(ctx, st);
        throw e;
      }
      steps.appendChild(ctx.note('error', ['The masked copy is not finished. Do not use it.']));
      steps.appendChild(ctx.button('See what can be done', function () { PmuShell.start('mask'); }, true));
      throw e;
    }
    st.done = { fileId: done.maskedFileId, entries: result.entries, savedAsText: written ? written.savedAsText : 0 };
    finished(ctx, done, st.done);
  }

  var STEP_TEXT = { 'key-saved': 'key saved and checked', 'file-created': 'empty masked copy made', 'file-verified': 'masked copy filled, read back and checked', 'pointer-saved': 'key record added to this file', complete: 'finished' };

  function showConflict(ctx, st) {
    ctx.screen('Someone else added to this project', [
      ctx.note('warn', ['Nothing was saved. A colleague, or another of your files, added labels to this project while you were reviewing.']),
      ctx.button('Load the latest key and review again', function () {
        ctx.run('Loading the latest key...', async function () {
          var project = ctx.project();
          var opened = await ctx.call('openProject', { projectId: project.projectId, headFileId: project.headFileId, minKeyVersion: project.keyVersion });
          var key = await PiiCore.loadKey(opened.keyText, project.passphrase, { projectId: opened.projectId, keyVersion: opened.keyVersion });
          if (!opened.canExtend) throw PmuFlow.PmuError('cannot-extend', opened.cannotExtendReason);
          Object.assign(project, opened, { key: key });
          // The labels proposed before are thrown away, and so are the choices made about them.
          st.labelMemory = PiiCore.freshLabelMemory();
          st.reviewChoices = new Map();
          await maskAndReview(ctx, st);
        });
      }, true)
    ]);
  }

  /** The last screen. `mine` is missing when the last steps were finished in a later session. */
  function finished(ctx, run, mine) {
    ctx.screen('Masked copy finished', [
      ctx.note('ok', ['The key was saved first, and the masked copy passed its checks.']),
      ctx.button('Download XLSX', function () {
        ctx.run('Reading the masked copy...', function () {
          return mine ? PmuDownload.check(ctx, run.maskedFileId, mine.entries) : PmuDownload.unlockThenCheck(ctx, { fileId: run.maskedFileId, projectId: run.projectId, label: run.label });
        });
      }, true),
      ctx.el('p', {}, [ctx.link('Open the masked copy', run.maskedUrl)]),
      mine && mine.savedAsText ? ctx.p(ui.count(mine.savedAsText, 'number or date', 'numbers or dates') + ' could not keep the same look, so the shown text was saved instead.') : null,
      ctx.p('It is pseudonymized: names are replaced by labels, and the key can bring them back. You can edit it. It starts private, and the add-on shares nothing.'),
      ctx.note('warn', ['Read through it before you give it to an AI tool. ' + PiiCore.messages.reviewReminder])
    ]);
  }

  PmuShell.registerWorkflow('mask', {
    start: function (ctx) { return start(ctx, null); },
    resume: function (run, ctx) { return start(ctx, run); },
    done: function (run, ctx) { return finished(ctx, run, null); }
  });
})();
