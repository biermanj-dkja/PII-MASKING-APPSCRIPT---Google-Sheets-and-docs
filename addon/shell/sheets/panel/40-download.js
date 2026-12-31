/** "Download XLSX": reads the masked spreadsheet as it is now, checks it again, then saves the file. */
var PmuDownload = (function () {
  'use strict';
  var ui = PmuSheetsUi;

  /** Asks for the project's key first, because without it real names cannot be recognized. */
  function unlockThenCheck(ctx, file) {
    return ctx.chooseProject(async function () {
      var project = ctx.project(), name = PmuSheets.maskedName(file.name || '');
      var wrong = project.isNew || (name && project.matchingCode !== name.code) || (file.projectId && project.projectId !== file.projectId);
      if (wrong) throw PmuFlow.PmuError('wrong-project', 'That project does not go with this masked copy. Go back and choose ' + (file.label ? '"' + file.label + '".' : name ? 'the project with code ' + name.code + '.' : 'the project it was made with.'));
      await check(ctx, file.fileId, project.key.entries);
    });
  }

  async function read(ctx, fileId) {
    var about = await ctx.host('inspectSpreadsheet', { fileId: fileId });
    var file = await PmuSheets.readFile(ctx.host, about, ui.setBusy);
    // A cell still loading would be saved without its value.
    file.tabs.forEach(function (t) {
      if (t.text.some(function (row) { return row.some(function (v) { return v === 'Loading...'; }); })) throw PmuFlow.PmuError('loading', 'Tab "' + t.name + '" is still loading. Wait until it finishes, then try again.');
    });
    return file;
  }

  /** The file name is checked too, in case someone renamed the masked copy. */
  function safeFileName(name, entries) {
    var known = PmuSheets.maskedName(name), front = String(name).replace(/_code-.*$/, '');
    if (known && !PiiCore.checkStrings([{ text: front, where: '' }], PiiCore.maskContext(entries, null)).length && !/[\\\/:*?"<>|]/.test(name)) return name;
    return 'masked_' + PiiCore.makeOutputId() + '_MASKED';
  }

  async function check(ctx, fileId, entries) {
    var file = await read(ctx, fileId);
    ui.setBusy('Checking for possible leaks...');
    var leak = await PmuSheets.recheck(PiiCore, file, entries);
    if (!leak.blockers.length && !leak.warnings.length) return save(ctx, file, entries);
    var state = { warningsReviewed: !leak.warnings.length, unappliedChanges: false, reviewed: new Set() };
    var nameOf = function (x) { return 'Tab "' + x.partName + '"'; };
    var go = ctx.button('Download XLSX', function () {
      ctx.run('Reading the masked copy again...', async function () {
        var gate = PiiCore.downloadGate(leak, 'recheck', state);
        if (!gate.allowed) throw PmuFlow.PmuError('review', gate.reasons.join(' '));
        var now = await read(ctx, fileId);
        var changed = PmuSheets.changedTabs(await PmuSheets.fingerprint(PiiCore, file), await PmuSheets.fingerprint(PiiCore, now));
        if (changed.length) {
          await check(ctx, fileId, entries);
          throw PmuFlow.PmuError('changed', 'The masked copy changed while you were reviewing (' + changed.join(', ') + '). Review it again.');
        }
        save(ctx, now, entries);
      });
    }, true);
    ctx.screen('Review possible leaks', [
      ctx.p('This checks the masked copy as it is now, with any edits made since it was created.'),
      leak.blockers.length ? ctx.note('error', [ui.count(leak.blockers.length, 'possible leak') + '. If one is real, fix it in the masked copy, then choose "Check again". Tick only what you have looked at and is safe.']) : null
    ].concat(leak.blockers.map(function (b) {
      return ctx.el('div', { cls: 'finding' }, [
        ctx.el('strong', { text: nameOf(b) + ': ' + ui.BLOCKER_TEXT[b.kind] + ' (' + b.count + ')' }), ui.list(ctx, b.places.map(ui.place)),
        ui.check(ctx, 'I looked at this, and it is safe', false, function (on) { if (on) state.reviewed.add(b.id); else state.reviewed.delete(b.id); })
      ]);
    }), leak.warnings.length ? [ctx.el('h2', { text: 'Warnings' })].concat(ui.warningList(ctx, leak, nameOf), [
      ui.check(ctx, 'I have reviewed the warnings above', false, function (on) { state.warningsReviewed = on; })
    ]) : [], [
      go,
      ctx.button('Check again', function () { ctx.run('Reading the masked copy...', function () { return check(ctx, fileId, entries); }); })
    ]));
  }

  function save(ctx, file, entries) {
    ui.setBusy('Making the Excel file...');
    var made = PmuXlsx.build(file.tabs), name = safeFileName(file.name, entries) + '.xlsx';
    var again = function () { PmuXlsx.save(made.bytes, name); };
    again();
    ctx.screen('Download started', [
      ctx.note('ok', ['"' + name + '" has ' + ui.count(file.tabs.length, 'tab') + ' and should be in your Downloads folder.']),
      made.renamed ? ctx.note('warn', ['Some tab names were changed because Excel does not allow them.']) : null,
      made.reformatted ? ctx.p(ui.count(made.reformatted, 'number or date', 'numbers or dates') + ' may look different in Excel. The values are the same.') : null,
      ctx.note('warn', ['Read through the file before you give it to an AI tool. ' + PiiCore.messages.reviewReminder]),
      ui.details(ctx, 'Instructions to paste into an AI tool', [ctx.p(PiiCore.messages.aiInstructions)]),
      ctx.button('Check and download again', function () { ctx.run('Reading the masked copy...', function () { return check(ctx, file.fileId, entries); }); })
    ]);
  }

  return { unlockThenCheck: unlockThenCheck, check: check };
})();
