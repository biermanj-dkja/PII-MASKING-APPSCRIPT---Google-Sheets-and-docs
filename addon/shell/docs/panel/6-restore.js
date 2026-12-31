/** Screens for "Restore edited copy" in Google Docs. */
(function () {
  'use strict';
  var S = PmuDocScreens;

  function start(ctx) {
    return ctx.chooseProject(async function () {
      var project = ctx.project();
      if (project.isNew) throw PmuFlow.PmuError('new-project', 'A new project has no names to restore. Go back and choose the project the masked copy was made with.');
      sourceScreen(ctx, { key: project.key, later: null });
    });
  }

  function sourceScreen(ctx, work) {
    var project = ctx.project();
    var copies = S.docCopies(ctx.keyRecord()).filter(function (c) { return c.projectId === project.projectId; });
    var pasted = ctx.el('textarea', { id: 'pasted', rows: '6', style: 'width:100%;font:inherit', spellcheck: 'false' });
    function use(fileId) { return S.open(ctx, fileId, function (doc) { return review(ctx, work, doc); }); }
    ctx.screen('What do you want to restore?', [
      work.later ? ctx.note('warn', ['You are using older key version ' + work.key.keyVersion + '. ' + (work.later.length ? 'These labels were added later and will stay as labels: ' + work.later.map(function (e) { return e.label; }).join(', ') + '.' : 'No labels were added after it.')]) : null,
      copies.length ? ctx.el('h2', { text: 'A masked copy of this document' }) : null
    ].concat(copies.map(function (c) {
      return ctx.button('Copy made on ' + c.made, function () { ctx.run('Reading the masked copy...', function () { return use(c.fileId); }); });
    }), [
      ctx.el('h2', { text: 'Another document' }),
      ctx.button('The document I have open', function () { ctx.run('Reading the document...', function () { return use(null); }); }),
      ctx.button('Choose a Google Doc', function () { ctx.run('Opening Google Drive...', function () { return ctx.host('showFileChooser', { what: 'doc' }); }); }),
      ctx.button('Continue with the chosen Doc', function () {
        ctx.run('Reading the document...', async function () {
          var file = await ctx.host('chosenFile', { what: 'doc' });
          if (!file) throw PmuFlow.PmuError('no-file', 'No document has been chosen yet. Choose one in the window, close the window, then try again.');
          return use(file.fileId);
        });
      }),
      ctx.el('label', { for: 'pasted', text: 'Or paste text here' }), pasted,
      ctx.button('Use this text', function () {
        ctx.run('Looking for labels...', async function () {
          if (!pasted.value.trim()) throw PmuFlow.PmuError('no-text', 'Paste some text first.');
          return review(ctx, work, PmuDocSteps.fromText(pasted.value));
        });
      }),
      project.versions.length > 1 ? S.details(ctx, 'Use an older key', [ctx.p('The newest key restores every earlier copy, so you should not need this.', 'muted')].concat(project.versions.map(function (v) {
        return ctx.button('Version ' + v.keyVersion + (v.keyVersion === project.keyVersion ? ' (newest)' : ''), function () {
          ctx.run('Unlocking that key...', async function () {
            if (v.keyVersion === project.keyVersion) { sourceScreen(ctx, { key: project.key, later: null }); return; }
            var got = await ctx.call('getKeyVersion', { projectId: project.projectId, headFileId: project.headFileId, keyVersion: v.keyVersion });
            var key = await PiiCore.loadKey(got.text, project.passphrase, { projectId: project.projectId, keyVersion: v.keyVersion });
            sourceScreen(ctx, { key: key, later: PiiCore.labelsAddedSince(key.entries, project.key.entries) });
          });
        });
      }))) : null
    ]));
  }

  async function review(ctx, work, doc) {
    var stops = PmuDocSteps.stopsOf(doc);
    if (stops.length) { S.stopScreen(ctx, stops, 'restore'); return; }
    var comments = doc.fileId ? (await ctx.host('readComments', { fileId: doc.fileId })).count : 0;
    var scan = await PmuDocSteps.scan(doc, work.key), found = PiiCore.buildUnmaskGroups(scan);
    var folder = await ctx.call('outputFolderStatus', { type: 'restored' });
    var labels = scan.counts.exact + scan.counts.variant;
    var sure = false;
    function box(g) { return S.groupBox(ctx, g, function (o) { return PiiCore.describeUnmaskItem(scan, o); }, function () {}); }
    var left = {};
    doc.leftOut.forEach(function (x) { left[x.what] = (left[x.what] || 0) + 1; });
    ctx.screen('Review what will be restored', [
      PiiCore.keyMayNotMatch(scan) ? ctx.note('error', ['None of this project\'s labels were found. This may be the wrong project or the wrong document.']) : ctx.p(labels + (labels === 1 ? ' label was' : ' labels were') + ' found.'),
      found.look.length ? ctx.el('h2', { text: 'Check these: the label was changed' }) : null
    ].concat(found.look.map(box), [
      found.confident.length ? S.details(ctx, 'Will be restored (' + found.confident.length + ')', found.confident.map(box)) : null,
      found.notInKey.length ? S.details(ctx, 'Not in this key, so they stay as they are (' + found.notInKey.length + ')', [S.ul(ctx, found.notInKey.map(function (g) { return g.heading + ' (' + g.items.length + ')'; }))], true) : null,
      Object.keys(left).length || comments ? S.details(ctx, 'Left out of the restored document', [S.ul(ctx, Object.keys(left).map(function (k) { return k + ': ' + left[k]; }).concat(comments ? ['Comments: ' + comments] : []))], true) : null,
      doc.notKept.length ? S.details(ctx, 'Formatting that may change', [S.ul(ctx, doc.notKept)]) : null,
      ctx.el('h2', { text: 'Where it is saved' }),
      ctx.note('warn', ['The restored document holds real names and other personal information. Do not give it to an AI tool.', 'It is saved as a new document in "' + folder.name + '". ' +
        (folder.sharing.isPrivate ? 'Only you can open that folder.' : 'Other people can open that folder, so nothing will be saved there until you use a private one.')]),
      ctx.link('Open the folder', folder.url),
      S.check(ctx, 'Save the real names there', false, function (on) { sure = on; }),
      ctx.button('Create restored document', function () {
        ctx.run('Writing the restored document...', async function () {
          if (!labels) throw PmuFlow.PmuError('nothing', 'There is nothing to restore.');
          if (!sure) throw PmuFlow.PmuError('confirm', 'Tick "Save the real names there" first.');
          try {
            var done = await PmuDocSteps.restore(ctx.call, ctx.host, doc, scan, ctx.project().matchingCode);
            ctx.screen('Restored document finished', [
              ctx.note('ok', [done.stats.replaced + (done.stats.replaced === 1 ? ' label was' : ' labels were') + ' restored. The masked copy and the original were not changed.']),
              ctx.note('warn', ['This document holds real names. Do not give it to an AI tool.']),
              ctx.link('Open the restored document', done.url)
            ]);
          } catch (e) {
            if (e.unfinished) {
              ctx.screen('The restored document is not finished', [
                ctx.note('error', ['It stopped partway. Do not use it. It may hold real names, so move it to the trash.']),
                ctx.link('Open the unfinished document', e.unfinished.url), ctx.el('br'), S.again(ctx, 'restore')
              ]);
            }
            throw e;
          }
        });
      }, true),
      S.again(ctx, 'restore', true)
    ]));
  }

  PmuShell.registerWorkflow('restore', { start: start });
})();
