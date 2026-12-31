/** TEST BUILD ONLY: tries the storage library and its lock inside Google, with made-up data. */
PmuShell.registerWorkflow('test', {
  start: function (ui) {
    var STEPS = 20;
    var made = null;       // the practice project: { passphrase, projectId, headFileId, keyDigest, keyText, label }
    var FIRST = ['Ada', 'Ben', 'Cleo', 'Dev', 'Esme', 'Finn', 'Gia', 'Hugo', 'Ines', 'Jude'];

    function out(kind, lines) { document.getElementById('test-out').appendChild(ui.note(kind, lines)); }

    async function lockTest() {
      for (var i = 0; i < STEPS; i++) await ui.call('lockTestStep');
      out('', ['This add-on finished its ' + STEPS + ' turns. When the other add-on has finished too, choose "Show lock result".']);
    }

    async function lockResult() {
      var r = await ui.call('lockTestResult');
      var total = r.fromSheets + r.fromDocs;
      var both = r.fromSheets > 0 && r.fromDocs > 0 && r.switches > 1;
      var good = r.count === total && r.overlaps === 0;
      out(good && both ? 'ok' : good ? 'warn' : 'error', [
        !good ? 'FAILED: the lock did not make the add-ons take turns.' : both ? 'PASSED: the lock made both add-ons take turns.' : 'NOT PROVEN: the two add-ons did not run at the same time. Reset and try again.',
        'Counter ' + r.count + ', turns ' + total + ' (Sheets ' + r.fromSheets + ', Docs ' + r.fromDocs + '), overlaps ' + r.overlaps + ', changes of turn ' + r.switches + '.'
      ]);
    }

    /** One whole save with an EMPTY masked file. stopAfter imitates an interruption. */
    async function practice(stopAfter) {
      var passphrase = made ? made.passphrase : 'practice passphrase only';
      var n = made ? made.count + 1 : 1;
      var entries = [];
      for (var i = 0; i < n; i++) entries.push({ type: 'first', label: 'First-' + (i + 1), original: 'Practice' + (FIRST[i] || i), variants: ['Practice' + (FIRST[i] || i)] });
      var options = { passphrase: passphrase, entries: entries };
      if (made) options.previous = made.keyText; else options.projectLabel = 'practice-project';
      var built = await PiiCore.buildNextKey(options);
      var project = made;
      var started = Date.now();
      var done = await PmuFlow.saveOutput({
        call: ui.call, host: ui.host, core: PiiCore, passphrase: passphrase, project: project, built: built,
        write: async function () {}, verify: async function () {},
        onStep: function (step, run) {
          if (step === 'key-saved') made = { passphrase: passphrase, projectId: built.projectId, headFileId: run.headFileId, keyDigest: built.digest, keyText: built.text, label: built.projectLabel, count: n };
          if (step === stopAfter) throw PmuFlow.PmuError('stopped', 'Stopped on purpose after "' + step + '". Close this panel and choose "Create masked copy": it should say the copy is unfinished.');
        }
      });
      out('ok', ['Saved practice key version ' + done.keyVersion + ' and an empty practice file in ' + Math.round((Date.now() - started) / 1000) + ' seconds.']);
    }

    function action(text, message, work) { return ui.button(text, function () { ui.run(message, work); }); }

    ui.screen('Test tools', [
      ui.note('warn', ['Use a blank test file. These tools add a key record to it and make practice files in your Drive.']),
      ui.el('h2', { text: 'Lock test' }),
      ui.p('Open this screen in a test Sheet and a test Doc, side by side. Reset once, then start both within a few seconds of each other.'),
      action('Reset', 'Resetting...', async function () { await ui.call('lockTestReset'); out('', ['Reset.']); }),
      action('Start ' + STEPS + ' turns', 'Taking turns. Keep this open...', lockTest),
      action('Show lock result', 'Reading...', lockResult),
      ui.el('h2', { text: 'Practice save' }),
      ui.p('Saves a made-up key, makes an empty masked file, and adds the key record here.'),
      action('Save once', 'Saving...', function () { return practice(null); }),
      action('Stop after the key', 'Saving...', function () { return practice('key-saved'); }),
      action('Stop after the file', 'Saving...', function () { return practice('file-created'); }),
      action('Stop after the check', 'Saving...', function () { return practice('file-verified'); }),
      action('Stop after the key record', 'Saving...', function () { return practice('pointer-saved'); }),
      ui.el('div', { id: 'test-out' })
    ]);
  }
});
