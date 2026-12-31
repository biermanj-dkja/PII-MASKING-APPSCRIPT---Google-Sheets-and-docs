/** "Restore edited copy": from a masked spreadsheet, an .xlsx file, or pasted text. */
(function () {
  'use strict';
  var ui = PmuSheetsUi;

  async function start(ctx) {
    var about = await ctx.host('inspectSpreadsheet', {}), masked = PmuSheets.maskedName(about.name);
    var upload = ctx.el('input', { type: 'file', id: 'xlsx', accept: '.xlsx' }), pasted = ctx.el('textarea', { id: 'pasted', rows: '6', spellcheck: 'false' });
    ctx.screen('Restore edited copy', [
      ctx.p('This puts real names back in place of labels, in a new file. Your masked copy and the original stay as they are.'),
      ctx.el('h2', { text: 'From Google Sheets' }),
      ctx.button(masked ? 'Use this masked copy' : 'Use the spreadsheet I have open', function () {
        ctx.run('Checking...', function () { return ui.withAccess(ctx, function (now) { return fromGoogle(ctx, now); }); });
      }, !!masked),
      ctx.button('Choose a different spreadsheet', function () { ctx.run('Opening Google\'s file window...', function () { return ctx.host('showFileChooser', { what: 'sheet' }); }); }),
      ctx.button('Continue with the one I chose', function () {
        ctx.run('Checking...', async function () {
          var chosen = await ctx.host('chosenFile', { what: 'sheet' });
          if (!chosen) throw PmuFlow.PmuError('nothing-chosen', 'Choose a spreadsheet first.');
          await fromGoogle(ctx, await ctx.host('inspectSpreadsheet', { fileId: chosen.fileId }));
        });
      }),
      ctx.el('h2', { text: 'From an Excel file' }),
      ctx.el('label', { for: 'xlsx', text: 'Edited .xlsx file' }), upload,
      ctx.button('Use this Excel file', function () {
        ctx.run('Reading the Excel file...', async function () {
          var f = upload.files[0];
          if (!f) throw PmuFlow.PmuError('nothing-chosen', 'Choose an .xlsx file first.');
          if (!/\.xlsx$/i.test(f.name)) throw PmuFlow.PmuError('bad-xlsx', 'Choose a file that ends in .xlsx.');
          var file = PmuXlsx.read(new Uint8Array(await f.arrayBuffer()));
          file.name = f.name.replace(/( \(\d+\))?\.xlsx$/i, '');
          await unlock(ctx, file);
        });
      }),
      ctx.el('h2', { text: 'From pasted text' }),
      ctx.el('label', { for: 'pasted', text: 'Text with labels, such as an AI answer' }), pasted,
      ctx.button('Use this text', function () {
        ctx.run('Loading your projects...', function () {
          if (!pasted.value.trim()) throw PmuFlow.PmuError('nothing-chosen', 'Paste some text first.');
          return unlock(ctx, { pasted: pasted.value, name: '' });
        });
      })
    ]);
  }

  async function fromGoogle(ctx, about) { return unlock(ctx, await PmuSheets.readFile(ctx.host, about, ui.setBusy)); }

  function unlock(ctx, file) {
    return ctx.chooseProject(async function () {
      var project = ctx.project();
      if (project.isNew) throw PmuFlow.PmuError('wrong-project', 'A new project has no names to restore. Go back and choose the project the masked copy was made with.');
      await scan(ctx, file, project.key.entries, project.key.index, null);
    });
  }

  async function scan(ctx, file, entries, keyIndex, older) {
    var parts = file.pasted === undefined ? file.tabs.map(function (t) { return { id: t.id, name: t.name, rows: t.text }; }) : [{ id: 0, name: '', rows: [[file.pasted]] }];
    ui.setBusy('Looking for labels...');
    var found = await PiiCore.scanForUnmask(parts, keyIndex);
    showReview(ctx, file, found, older);
  }

  function showReview(ctx, file, found, older) {
    var project = ctx.project(), groups = PiiCore.buildUnmaskGroups(found), name = PmuSheets.maskedName(file.name);
    function group(g) {
      var title = g.heading + ' (' + g.items.length + ')';
      if (!g.entry) return ctx.el('div', { cls: 'finding' }, [ctx.el('strong', { text: title }), ui.list(ctx, g.items.slice(0, 5).map(function (o) { return where(o); }))]);
      return ui.details(ctx, title, [ui.longList(ctx, g.items, function (o) { return ui.check(ctx, where(o), o.checked, function (on) { o.checked = on; }); })]);
    }
    function where(o) { var d = PiiCore.describeUnmaskItem(found, o); return (d.partName ? '"' + d.partName + '" ' : '') + ui.place(d); }

    var children = [
      name && name.code !== project.matchingCode ? ctx.note('error', ['This file has code ' + name.code + ', but "' + project.label + '" has code ' + project.matchingCode + '. The names would probably be wrong. Go back and choose the other project.']) : null,
      PiiCore.keyMayNotMatch(found) ? ctx.note('warn', ['None of this project\'s labels were found. This may be the wrong project.']) : null,
      older ? ctx.note('warn', ['You are using the older key version ' + older.keyVersion + '. ' + (older.missing.length ? 'These labels were added later and will stay as labels: ' + older.missing.map(function (e) { return e.label; }).join(', ') + '.' : 'No labels were added later.')]) : null,
      ctx.p('Checked labels will be replaced by the real value.')
    ];
    if (groups.look.length) children.push(ctx.el('h2', { text: 'Please look at these' }), ctx.p('These labels were changed, for example by an AI tool. Check each one you want restored.'), ui.longList(ctx, groups.look, group));
    if (groups.notInKey.length) children.push(ctx.el('h2', { text: 'Not in this key' }), ctx.p('These look like labels but this key does not have them. They stay as they are.'), ui.longList(ctx, groups.notInKey, group));
    if (groups.confident.length) children.push(ui.details(ctx, ui.count(groups.confident.length, 'label') + ' found exactly', [ui.longList(ctx, groups.confident, group)]));
    if (file.tabs) {
      var left = file.tabs.map(function (t) { var x = PmuSheets.leftOut(t); return x.length ? t.name + ': ' + x.join(', ') : ''; }).filter(Boolean);
      if (left.length) children.push(ui.details(ctx, 'Not copied to the restored file', [ui.list(ctx, left)]));
    }
    children.push(ctx.button('Continue', function () {
      ctx.run('Restoring...', async function () {
        var restored = await PiiCore.applyUnmask(found, {});
        if (file.pasted === undefined) await confirmPlace(ctx, file, restored); else showText(ctx, restored);
      });
    }, true), olderVersions(ctx, file, project));
    ctx.screen('Review what will be restored', children);
  }

  /** Normally the latest key restores everything, so older versions are tucked away. */
  function olderVersions(ctx, file, project) {
    var older = (project.versions || []).filter(function (v) { return v.keyVersion !== project.keyVersion; });
    if (!older.length) return null;
    return ui.details(ctx, 'More options', [ctx.p('You are using the latest key, which restores every masked copy of this project. An older version is only needed in special cases.', 'muted')].concat(older.map(function (v) {
      return ctx.button('Use version ' + v.keyVersion, function () {
        ctx.run('Unlocking the older key...', async function () {
          var got = await ctx.call('getKeyVersion', { projectId: project.projectId, headFileId: project.headFileId, keyVersion: v.keyVersion });
          var key = await PiiCore.loadKey(got.text, project.passphrase, { projectId: project.projectId, keyVersion: v.keyVersion });
          await scan(ctx, file, key.entries, key.index, { keyVersion: v.keyVersion, missing: PiiCore.labelsAddedSince(key.entries, project.key.entries) });
        });
      });
    })));
  }

  var REAL_NAMES = 'The restored file has real names again. Do not give it to an AI tool.';

  async function confirmPlace(ctx, file, restored) {
    var folder = await ctx.call('outputFolderStatus', { type: 'restored' });
    ctx.screen('Where to save the real names', [
      ctx.note('warn', [REAL_NAMES]),
      ctx.p(ui.count(restored.stats.replaced, 'label') + ' will be replaced. The new file goes to "' + folder.name + '" in your My Drive, away from the masked copies.'),
      folder.sharing.isPrivate ? ctx.note('ok', ['Only you can open this folder.']) : ctx.note('error', ['Other people can open this folder.']),
      folder.sharing.isPrivate ? null : ctx.button('Use a new private folder', function () {
        ctx.run('Making a new private folder...', async function () { await ctx.call('replaceOutputFolder', { type: 'restored' }); await confirmPlace(ctx, file, restored); });
      }, true),
      folder.sharing.isPrivate ? ctx.button('Save the restored copy here', function () { ctx.run('Saving...', function () { return save(ctx, file, restored); }); }, true) : null
    ]);
  }

  async function save(ctx, file, restored) {
    var made = await ctx.call('createRestoredFile', { matchingCode: ctx.project().matchingCode }), plan = PmuSheets.planRestored(file, restored), written;
    try {
      written = await PmuSheets.writeFile(ctx.host, made.fileId, plan, ui.setBusy);
      PmuSheets.verifyRestored(plan, await PmuSheets.readOutput(ctx.host, made.fileId, ui.setBusy));
    } catch (e) {
      ctx.screen('The restored copy is not finished', [ctx.note('error', ['Do not use it. It may hold some real names. Move it to the trash, then try again.']), ctx.link('Open the unfinished file', made.url)]);
      throw e;
    }
    ctx.screen('Restored copy finished', [
      ctx.note('ok', [ui.count(restored.stats.replaced, 'label') + ' replaced on ' + ui.count(plan.tabs.length, 'tab') + '.']),
      restored.stats.notInKey ? ctx.note('warn', [ui.count(restored.stats.notInKey, 'label') + ' not in the key stayed as they were.']) : null,
      written.savedAsText ? ctx.p(ui.count(written.savedAsText, 'number or date', 'numbers or dates') + ' could not keep the same look, so the shown text was saved instead.') : null,
      ctx.note('warn', [REAL_NAMES]),
      ctx.link('Open the restored copy', made.url)
    ]);
  }

  function showText(ctx, restored) {
    var box = ctx.el('textarea', { id: 'restored', rows: '12', readonly: '' });
    box.value = restored.parts[0].rows[0][0];
    ctx.screen('Restored text', [
      ctx.note('warn', ['This text has real names again. Do not give it to an AI tool.']),
      ctx.el('label', { for: 'restored', text: ui.count(restored.stats.replaced, 'label') + ' replaced' }), box,
      ctx.button('Copy the text', function () {
        ctx.run('Copying...', async function () {
          box.focus();
          box.select();
          try { await navigator.clipboard.writeText(box.value); } catch (e) { if (!document.execCommand('copy')) throw PmuFlow.PmuError('copy', 'The browser did not allow copying. Select the text and press Ctrl+C.'); }
        });
      }, true)
    ]);
  }

  PmuShell.registerWorkflow('restore', { start: start });
})();
