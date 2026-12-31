/**
 * Server side of both Editor add-ons: the menu, the panel, and the two functions the panel may call.
 * Host.js in sheets/ or docs/ supplies host_(), and Config.js is written by build.js.
 *
 * Nothing here may receive a passphrase or an unlocked key. Do not add logging.
 */

function onInstall(e) { onOpen(e); }

/** Runs with almost no permissions, so it only builds the menu. */
function onOpen(e) {
  var menu = host_().ui().createAddonMenu()
    .addItem('Create masked copy', 'showMask')
    .addItem('Restore edited copy', 'showRestore')
    .addSeparator()
    .addItem('Projects and keys', 'showProjects');
  if (PMU_CONFIG.testBuild) menu.addItem('Test tools (made-up data only)', 'showTestTools');
  menu.addToUi();
}

function showMask() { showPanel_('mask'); }
function showRestore() { showPanel_('restore'); }
function showProjects() { showPanel_('projects'); }
function showTestTools() { showPanel_('test'); }

function showPanel_(view) {
  var page = HtmlService.createHtmlOutputFromFile('Panel').setTitle('Mask and restore' + (PMU_CONFIG.testBuild ? ' (test)' : ''));
  page.append('<script>PmuShell.start(' + JSON.stringify(view) + ');</script>');
  host_().ui().showSidebar(page);
}

/** Called by the panel: one request to the shared storage library. */
function pmuCall(method, args) {
  return PmuLibrary.handle(method, args, { kind: host_().kind, sourceFileId: host_().fileId() });
}

/** Called by the panel: one request about the open file or the add-on itself. */
function pmuHost(method, args) {
  var methods = {
    info: function () {
      return { kind: host_().kind, testBuild: PMU_CONFIG.testBuild, addonVersion: PMU_CONFIG.addonVersion, pickerReady: !!PMU_CONFIG.cloudProjectNumber };
    },
    readKeyRecord: function () { return readKeyRecord_(); },
    addToKeyRecord: function () { return changeKeyRecord_(function (r) { return KeyRecord.addOutput(r, args); }); },
    removeFromKeyRecord: function () { return changeKeyRecord_(function (r) { return KeyRecord.removeOutput(r, args); }); },
    showSharedProjectPicker: function () { return showPicker_('project', 'Open a project a colleague shared'); },
    showThisFilePicker: function () { return showPicker_('this-file', 'Let the add-on check this file'); },
    showFileChooser: function () {
      var name = choiceName_(args);
      CacheService.getUserCache().remove(name);
      return showPicker_(args.what, args.what === 'doc' ? 'Choose a document' : 'Choose a spreadsheet');
    },
    saveChosenFile: function () {
      var name = choiceName_(args);
      if (!/^[A-Za-z0-9_-]{10,200}$/.test(args.fileId)) throw hostError_('bad-request', 'That file could not be used. Choose it again.');
      CacheService.getUserCache().put(name, JSON.stringify({ fileId: args.fileId, name: String(args.name || '').slice(0, 300) }), 600);
      return true;
    },
    chosenFile: function () { return JSON.parse(CacheService.getUserCache().get(choiceName_(args)) || 'null'); }
  };
  // Server files in sheets/ or docs/ may add methods. They cannot replace the ones above.
  if (typeof hostMethods_ === 'function') {
    var extra = hostMethods_();
    Object.keys(extra).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(methods, k)) methods[k] = extra[k]; });
  }
  try {
    if (!Object.prototype.hasOwnProperty.call(methods, method)) throw hostError_('bad-request', 'The panel asked for something this add-on does not know.');
    return { ok: true, value: methods[method](args || {}) };
  } catch (e) {
    if (e && e.pmuCode) return { ok: false, error: { code: e.pmuCode, message: e.message, details: e.pmuDetails || null } };
    return { ok: false, error: { code: 'internal', message: 'Something unexpected went wrong while reading or updating this file. Nothing was marked complete. Try again.', details: null } };
  }
}

/**
 * Where a chosen file is kept for ten minutes: this user's own temporary cache. Not script or user
 * properties, because a file's name can hold a student's name.
 */
function choiceName_(args) {
  if (!args || (args.what !== 'sheet' && args.what !== 'doc')) throw hostError_('bad-request', 'The panel asked for an unknown kind of file.');
  return 'chosen.' + args.what + '.' + host_().fileId();
}

/** Opens Google's file picker. mode: 'project' (a shared project), 'this-file' (only the open file), 'sheet' or 'doc'. */
function showPicker_(mode, title) {
  var page = HtmlService.createHtmlOutputFromFile('Picker').setWidth(900).setHeight(600);
  page.append('<script>startPicker(' + JSON.stringify(mode) + ');</script>');
  host_().ui().showModalDialog(page, title);
  return true;
}

/** Called only by the separate file-picker window, which never holds a passphrase or a key. */
function pmuPickerSettings() {
  return { token: ScriptApp.getOAuthToken(), appId: PMU_CONFIG.cloudProjectNumber, apiKey: PMU_CONFIG.pickerApiKey, fileId: host_().fileId() };
}

function hostError_(code, message, details) {
  var e = new Error(message);
  e.pmuCode = code;
  e.pmuDetails = details || null;
  return e;
}

/**
 * { record, place, problems }. "place" is where the record is, for the masking workflow to leave out.
 * Any problem means: stop and ask the user what the named tab or page is.
 */
function readKeyRecord_() {
  var found = host_().findKeyRecords();
  if (found.records.length > 1) {
    found.problems.push({ place: found.records[1].place, reason: 'This file has more than one key record.' });
  }
  var only = found.records.length === 1 && !found.problems.length ? found.records[0] : null;
  return { record: only ? only.record : null, place: only ? only.place : null, problems: found.problems };
}

function changeKeyRecord_(change) {
  var now = readKeyRecord_();
  if (now.problems.length) {
    throw hostError_('key-record-unclear', 'The add-on is not sure about "' + now.problems[0].place + '". ' + now.problems[0].reason + ' Nothing was changed there.', now.problems);
  }
  var next = change(now.record || { projects: [] });
  // Cleaning up a run that never reached the key record leaves nothing to change.
  if (JSON.stringify(next) === JSON.stringify(now.record || { projects: [] })) return now;
  host_().writeKeyRecord(next);
  var after = readKeyRecord_();
  var saved = after.record || { projects: [] };
  if (after.problems.length || KeyRecord.checkCode(saved) !== KeyRecord.checkCode(next)) {
    throw hostError_('key-record-not-saved', 'The key record in this file could not be confirmed after saving, so the run was not marked complete.');
  }
  return after;
}
