/**
 * The panel shared by the Sheets and Docs add-ons: project picker, passphrase, folders, unfinished runs.
 * The masking and restoring screens plug in with PmuShell.registerWorkflow.
 *
 * Text from files or Google is only ever put on the page with textContent.
 */
var PmuShell = (function () {
  'use strict';

  var workflows = {};
  var info = null;
  var record = null;         // the key record in the open file, or null
  // The open project: { projectId, headFileId, label, ..., passphrase, key }. Cleared when the panel closes.
  var project = null;
  var typedSecrets = [];

  // ---------- Server requests ----------

  function ask(fn, method, args) {
    return new Promise(function (resolve, reject) {
      try { PmuFlow.safeToSend(args, typedSecrets); } catch (e) { reject(e); return; }
      google.script.run
        .withSuccessHandler(function (r) {
          if (r && r.ok) resolve(r.value);
          else reject(PmuFlow.PmuError((r && r.error && r.error.code) || 'internal', (r && r.error && r.error.message) || 'The add-on did not get an answer. Try again.', r && r.error && r.error.details));
        })
        .withFailureHandler(function () {
          reject(PmuFlow.PmuError('no-connection', 'The add-on could not reach Google. Check your connection. If you use more than one Google account in this browser, sign out of the others and try again.'));
        })[fn](method, args || {});
    });
  }
  function call(method, args) { return ask('pmuCall', method, args); }
  function host(method, args) { return ask('pmuHost', method, args); }

  // ---------- Page helpers ----------

  function el(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'text') node.textContent = props[k];
      else if (k === 'click') node.addEventListener('click', props[k]);
      else if (k === 'cls') node.className = props[k];
      else node.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return node;
  }
  function p(text, cls) { return el('p', { text: text, cls: cls || '' }); }
  function note(kind, children) { return el('div', { cls: 'note ' + kind, role: kind === 'error' ? 'alert' : 'status' }, children.map(function (c) { return typeof c === 'string' ? p(c) : c; })); }
  function button(text, click, main) { return el('button', { type: 'button', text: text, cls: main ? 'main' : '', click: click }); }
  function link(text, url) { return el('a', { text: text, href: url, target: '_blank', rel: 'noopener' }); }

  function screen(title, children) {
    var box = document.getElementById('screen');
    box.textContent = '';
    var h = el('h1', { text: title, tabindex: '-1' });
    box.appendChild(h);
    children.forEach(function (c) { if (c) box.appendChild(c); });
    h.focus();
    return box;
  }

  function setBusy(text) {
    document.getElementById('busy').textContent = text || '';
    Array.prototype.forEach.call(document.querySelectorAll('#screen button'), function (b) {
      if (text) { if (!b.disabled) { b.disabled = true; b.setAttribute('data-busy', ''); } }
      else if (b.hasAttribute('data-busy')) { b.disabled = false; b.removeAttribute('data-busy'); }
    });
  }

  function showError(e) {
    var old = document.getElementById('error');
    if (old) old.remove();
    // Only messages written for people are shown. Anything else could hold file contents.
    var known = e && (e.pmuCode || (typeof PiiCore !== 'undefined' && e instanceof PiiCore.UserError));
    var children = [known ? e.message : 'Something unexpected went wrong. Nothing was marked complete. Close the panel and try again.'];
    var sharedWith = e && e.details && e.details.sharedWith;
    if (sharedWith && sharedWith.length) children.push('Can open it now: ' + sharedWith.map(function (s) { return s.who; }).join(', ') + '.');
    var box = note('error', children);
    box.id = 'error';
    if (e && e.pmuCode === 'folder-not-private' && e.details && e.details.type) {
      box.appendChild(button('Use a new private folder', function () {
        run('Making a new private folder...', async function () { await call('replaceOutputFolder', { type: e.details.type }); box.remove(); });
      }));
    }
    document.getElementById('screen').appendChild(box);
    box.scrollIntoView({ block: 'nearest' });
  }

  /** Runs one action with a "working" message and shows any error on the page. */
  async function run(message, work) {
    var old = document.getElementById('error');
    if (old) old.remove();
    setBusy(message);
    try { return await work(); } catch (e) { showError(e); return undefined; } finally { setBusy(''); }
  }

  // ---------- Projects ----------

  function forgetProject() { project = null; typedSecrets = []; }

  async function showProjects(next) {
    forgetProject();
    var list = await call('listProjects');
    var active = record && record.projects.filter(function (x) { return x.active; })[0];
    // The project already used with this file comes first.
    list.sort(function (a, b) { return (active ? (b.projectId === active.projectId) - (a.projectId === active.projectId) : 0) || a.label.localeCompare(b.label); });
    var missing = active && !list.some(function (x) { return x.projectId === active.projectId; });
    screen('Choose a project', [
      p('A project keeps one key, so the same person gets the same label in every file you add to it.'),
      missing ? note('warn', [
        'This file was masked with the project "' + active.label + '", but you cannot open that project\'s key.',
        'If a colleague owns it, ask them to share the project\'s key folder with you in Google Drive. Then choose "Open a project a colleague shared".',
        'If it is your own, look for its key folder in your Google Drive trash and restore it.',
        'If you start a new project instead, the same person will get a different label than in the earlier masked copies.'
      ]) : active ? note('', ['This file was last masked with "' + active.label + '". Choose it to keep the same labels, or start a separate project. The earlier record and key are kept either way.']) : null,
      list.length ? el('ul', { cls: 'projects' }, list.map(function (x) {
        var about = [x.ownedByMe ? 'Yours' : 'Shared by ' + (x.ownerName || 'a colleague')];
        if (active && x.projectId === active.projectId) about.push('used with this file');
        if (x.hasCopies) about.push('copies found in Drive');
        if (x.matchingCode) about.push('code ' + x.matchingCode);
        return el('li', {}, [el('button', { type: 'button', click: function () { showUnlock(x, next); } }, [x.label, el('span', { text: about.join(' · ') })])]);
      })) : p('You have no projects yet.', 'muted'),
      button('Start a new project', function () { showNewProject(next); }, !list.length && !missing),
      info.pickerReady ? button('Open a project a colleague shared', function () {
        run('Opening Google Drive...', async function () { await host('showSharedProjectPicker'); });
      }, missing) : null,
      button('Refresh this list', function () { run('Loading your projects...', function () { return showProjects(next); }); }),
      p('To work with a colleague, share the project\'s key folder with them in Google Drive, then tell them the passphrase in person or by phone. The add-on never shares anything for you.', 'muted')
    ]);
  }

  function passphraseField(id, text) {
    return el('div', {}, [
      el('label', { for: id, text: text }),
      el('input', { type: 'password', id: id, autocomplete: 'off', spellcheck: 'false' }),
      el('label', { cls: 'check' }, [
        (function () {
          var box = el('input', { type: 'checkbox' });
          box.addEventListener('change', function () { document.getElementById(id).type = box.checked ? 'text' : 'password'; });
          return box;
        })(), 'Show'
      ])
    ]);
  }

  function showUnlock(choice, next) {
    screen('Unlock "' + choice.label + '"', [
      p('Everyone who works on a project uses its one passphrase. It stays in this browser and is never sent to Google or saved.'),
      passphraseField('pass', 'Project passphrase'),
      button('Unlock', function () {
        var passphrase = document.getElementById('pass').value;
        run('Unlocking the key. This takes a few seconds...', async function () {
          typedSecrets = [passphrase];
          var pointer = record && record.projects.filter(function (x) { return x.projectId === choice.projectId; })[0];
          var opened = await call('openProject', {
            projectId: choice.projectId, headFileId: choice.headFileId,
            minKeyVersion: pointer ? Math.max.apply(null, pointer.outputs.map(function (o) { return o.keyVersion; })) : null
          });
          var key = await PiiCore.loadKey(opened.keyText, passphrase, { projectId: opened.projectId, keyVersion: opened.keyVersion });
          project = Object.assign({ passphrase: passphrase, key: key }, opened);
          if (next) await next(); else showProject();
        });
      }, true),
      button('Back', function () { run('Loading your projects...', function () { return showProjects(next); }); })
    ]);
  }

  function describeSharing(s) {
    if (!s || !s.known) return note('warn', ['Google did not say who can open this folder. Check its sharing in Google Drive.']);
    if (s.isPrivate) return note('ok', ['Only you can open this folder.']);
    if (!s.ownedByMe && !s.sharedWith.length) return note('', ['A colleague owns this folder.']);
    return note('warn', ['These people can open the key folder and every key version in it. The keys are still protected by the passphrase: ' + s.sharedWith.map(function (x) { return x.who; }).join(', ') + '.']);
  }

  function showProject() {
    screen(project.label, [
      p('The key is unlocked. It holds ' + project.key.entries.length + ' labels.'),
      project.canExtend ? null : note('warn', [project.cannotExtendReason, 'You can still use this project to restore files.']),
      describeSharing(project.sharing),
      p('Anyone with this project\'s key and passphrase can see every real name in the project, including names from other files. Use separate projects for unrelated work.'),
      link('Open the key folder in Google Drive', project.folderUrl),
      el('details', {}, [el('summary', { text: 'More details' }), p('Key version ' + project.keyVersion + ', saved ' + new Date(project.keyUpdated).toLocaleString() + '. Matching code ' + project.matchingCode + '.', 'muted'),
        project.sharing && project.sharing.ownedByMe ? el('div', {}, [
          p('If a key file was deleted from the key folder, the add-on can save the latest one again.', 'muted'),
          button('Check the saved key file', checkKeyFile)
        ]) : null]),
      el('div', {}, [button('Lock and go back', function () { run('Loading your projects...', function () { return showProjects(); }); })])
    ]);
  }

  function checkKeyFile() {
    run('Checking the key file...', async function () {
      var r = await call('resaveLatestKey', { projectId: project.projectId, headFileId: project.headFileId });
      document.getElementById('screen').appendChild(note('ok', [r.resaved ? 'The latest key file was missing or not visible to you, so it was saved again in the key folder.' : 'The latest key file is in place.']));
    });
  }

  /**
   * Unlocks a key file made by the older browser app, so a new project keeps its labels. The file is
   * read in this browser only. Returns null when no file was chosen.
   */
  async function readOldKey() {
    var file = document.getElementById('oldkey').files[0];
    if (!file) return null;
    if (file.size > 20000000) throw PmuFlow.PmuError('old-key', 'That file is too large to be a key file.');
    var parsed = PiiCore.parseKeyFile(await file.text());
    if (parsed.version !== 1) throw PmuFlow.PmuError('old-key', 'That key belongs to a project made with this add-on. Go back and open the project instead.');
    var oldPassphrase = document.getElementById('oldpass').value;
    if (parsed.protection === 'passphrase' && !oldPassphrase) throw PmuFlow.PmuError('old-key', 'That key is protected. Type its old passphrase.');
    if (parsed.protection === 'passphrase') typedSecrets.push(oldPassphrase);
    return PiiCore.unlockKey(parsed, oldPassphrase, {});
  }

  /**
   * Collects a name and passphrase. The first key is saved together with the first masked file,
   * so nothing is stored yet.
   */
  function showNewProject(next) {
    screen('Start a new project', [
      el('label', { for: 'label', text: 'Project name' }),
      el('input', { type: 'text', id: 'label', maxlength: '60', autocomplete: 'off' }),
      p('Do not use a student\'s or teacher\'s name. The project name can be read without the passphrase and is part of file names.', 'muted'),
      passphraseField('pass', 'New passphrase (at least 12 characters)'),
      passphraseField('pass2', 'Type it again'),
      p('Four or more random words is a good passphrase. If it is forgotten, it cannot be recovered, and neither can the names. Share it with colleagues only outside these files.', 'muted'),
      el('details', {}, [
        el('summary', { text: 'Keep labels from the older browser app' }),
        p('Choose the newest .pmkey.json file you have for those files. Its labels carry over to this project. It is read in this browser and is not uploaded.', 'muted'),
        el('label', { for: 'oldkey', text: 'Old key file' }), el('input', { type: 'file', id: 'oldkey', accept: '.json' }),
        passphraseField('oldpass', 'Its old passphrase, if it has one')
      ]),
      button('Continue', function () {
        run('Checking...', async function () {
          var passphrase = document.getElementById('pass').value;
          var check = PiiCore.checkNewPassphrase(passphrase, document.getElementById('pass2').value);
          if (!check.ok) throw PmuFlow.PmuError('passphrase', check.error);
          var typed = document.getElementById('label').value.trim();
          if (!typed) throw PmuFlow.PmuError('label', 'Type a project name.');
          var label = PiiCore.checkProjectLabel(typed, PiiCore.maskContext([], null));
          typedSecrets = [passphrase];
          var oldKey = await readOldKey();
          // Workflows reuse key.entries, and pass importKey to buildNextKey, which refuses to drop or change an old label.
          project = { isNew: true, projectId: PiiCore.makeProjectId(), label: label.label, passphrase: passphrase, key: oldKey, importKey: oldKey, canExtend: true };
          if (next) { await next(); return; }
          screen('Project ready', [
            label.changed ? note('warn', ['The project will be called "' + label.label + '". ' + label.reason]) : null,
            oldKey ? note('ok', [oldKey.entries.length + ' labels from the old key will be kept. The old key file was not changed. Keep it private' + (oldKey.protection === 'none' ? ': it is not protected by a passphrase, so anyone with the file can read the names.' : '.')]) : null,
            check.spaceHint ? note('warn', [check.spaceHint]) : null,
            p('"' + label.label + '" will be saved with your first masked file. Its key folder will start out private in your My Drive.')
          ]);
        });
      }, true),
      button('Back', function () { run('Loading your projects...', function () { return showProjects(next); }); })
    ]);
  }

  // ---------- Unfinished runs ----------

  var STEP_TEXT = [['key-saved', 'Key saved'], ['file-created', 'Masked file started'], ['file-verified', 'Masked file checked'], ['pointer-saved', 'Key record added to this file'], ['complete', 'Finished']];

  function stepList(step) {
    var at = STEP_TEXT.findIndex(function (s) { return s[0] === step; });
    return el('ol', { cls: 'steps' }, STEP_TEXT.map(function (s, i) { return el('li', { text: s[1] + (i <= at ? ' - done' : ' - not done') }); }));
  }

  function showUnfinished(unfinished) {
    var needsReview = unfinished.step === 'key-saved' || unfinished.step === 'file-created';
    var tools = { call: call, host: host };
    var resumeWorkflow = needsReview && workflows.mask && workflows.mask.resume;
    screen('Unfinished masked copy', [
      note('warn', ['The last masked copy of this file, in project "' + unfinished.label + '", did not finish. Do not use it.']),
      stepList(unfinished.step),
      needsReview ? p('To finish it, you will review this file again.') : p('The masked file is ready. Only the last steps are left.'),
      !needsReview || resumeWorkflow ? button('Finish it', function () {
        run('Finishing...', async function () {
          if (needsReview) await workflows.mask.resume(unfinished, context());
          else await showDone(await PmuFlow.continueRun(tools, unfinished));
        });
      }, true) : null,
      button('Clean up', function () {
        run('Cleaning up...', async function () {
          await PmuFlow.cleanUp(tools, unfinished);
          screen('Cleaned up', [p('The unfinished masked file is in your Google Drive trash. The saved key was kept and does no harm.')]);
        });
      })
    ]);
  }

  function showDone(done) {
    if (workflows.mask && workflows.mask.done) return workflows.mask.done(done, context());
    screen('Masked copy finished', [
      note('ok', ['The key was saved first, and the masked copy passed its checks.']),
      p('The names are pseudonymized, not removed for good. Read through the masked copy before you give it to an AI tool.'),
      link('Open the masked copy', done.maskedUrl)
    ]);
  }

  // ---------- Folders ----------

  async function showFolders() {
    var masked = await call('outputFolderStatus', { type: 'masked' });
    var shared = !masked.sharing.isPrivate;
    screen('Where files are saved', [
      p('Masked copies go to "' + masked.name + '" in your My Drive.'),
      note(shared ? 'warn' : 'ok', [shared ? 'Other people can open this folder: ' + (masked.sharing.sharedWith.map(function (s) { return s.who; }).join(', ') || 'Google did not say who') + '. New masked copies are off until you use a private folder.' : 'Only you can open this folder.']),
      link('Open it in Google Drive', masked.url),
      shared ? button('Use a new private folder', function () { run('Making a new private folder...', async function () { await call('replaceOutputFolder', { type: 'masked' }); await showFolders(); }); }, true) : null,
      p('Project keys go to a separate folder for each project. Both start private. Sharing a masked copy does not share its key.'),
      p('File contents pass through Google\'s script service, within Google. Your passphrase stays in this browser.', 'muted')
    ]);
  }

  // ---------- Start ----------

  /** What a workflow gets. project() is the unlocked or new project; keep nothing from it after the panel closes. */
  function context() {
    return {
      call: call, host: host, run: run, screen: screen, el: el, p: p, note: note, button: button, link: link,
      info: info, project: function () { return project; }, keyRecord: function () { return record; },
      chooseProject: showProjects, showDone: showDone, saveOutput: saveOutput
    };
  }

  /** Saves a finished review. output: { built, write, verify, onStep }. See PmuFlow.saveOutput. */
  function saveOutput(output) {
    return PmuFlow.saveOutput(Object.assign({
      call: call, host: host, core: PiiCore, passphrase: project.passphrase, project: project.isNew ? null : project
    }, output));
  }

  function registerWorkflow(name, workflow) { workflows[name] = workflow; }

  function start(view) {
    run('Loading...', async function () {
      var can = PiiCore.capabilities();
      if (!can.random || !can.encryption) {
        screen('This browser cannot be used', [note('error', ['It cannot protect keys, so masking and restoring are off. Try an up-to-date version of Chrome or Edge.'])]);
        return;
      }
      info = await host('info');
      document.getElementById('test-banner').hidden = !info.testBuild;
      if (view === 'test' && workflows.test) { workflows.test.start(context()); return; }

      var found = await host('readKeyRecord');
      if (found.problems.length) {
        screen('Check this file first', found.problems.map(function (x) {
          return note('warn', ['Is "' + (typeof x.place === 'string' ? x.place : 'the key record') + '" yours? ' + x.reason]);
        }).concat([p('The add-on will not guess whether to mask it. If it is your own content, rename it. If it is an old or edited key record, delete it; the project and its key are not affected. Then open the add-on again.')]));
        return;
      }
      record = found.record;
      var unfinished = await call('findUnfinishedRun').catch(function (e) {
        if (e.pmuCode === 'project-unreachable' || e.pmuCode === 'head-trashed') return null;
        throw e;
      });
      if (unfinished) { showUnfinished(unfinished); return; }
      if (view === 'mask' || view === 'restore') {
        if (workflows[view]) { await workflows[view].start(context()); return; }
        screen(view === 'mask' ? 'Create masked copy' : 'Restore edited copy', [note('', ['This part is not built yet. You can try "Projects and keys" in the menu.'])]);
        return;
      }
      await showProjects();
      document.getElementById('screen').appendChild(button('Where files are saved', function () { run('Checking your folders...', showFolders); }));
    });
  }

  return { start: start, registerWorkflow: registerWorkflow };
})();
