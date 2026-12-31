/** Listing, opening and saving project keys. */

function listProjects_() {
  var files = findByProperties_({ pmuType: 'project-head' });
  var seen = {};
  files.forEach(function (f) { var id = (f.properties || {}).pmuProject; seen[id] = (seen[id] || 0) + 1; });
  return files.filter(function (f) { return isProjectId_((f.properties || {}).pmuProject); }).map(function (f) {
    var p = f.properties;
    return {
      projectId: p.pmuProject,
      headFileId: f.id,
      label: p.pmuLabel || 'Project',
      matchingCode: p.pmuCode || '',
      ownedByMe: f.ownedByMe === true,
      ownerName: f.ownedByMe ? null : ((f.owners || [])[0] || {}).displayName || null,
      canEdit: !!(f.capabilities || {}).canEdit,
      lastSaved: f.modifiedTime || null,
      hasCopies: seen[p.pmuProject] > 1
    };
  });
}

/**
 * args: { projectId, headFileId?, minKeyVersion? }
 * minKeyVersion is the highest key version named in the original's key record. A record that is
 * older than that has been rolled back, and extending it could give one label two meanings.
 */
function openProject_(args) {
  var file = requireHeadFile_(args.projectId, args.headFileId);
  var head = readHead_(file);
  if (head.projectId !== args.projectId) throw pmuError_('wrong-project', 'That file belongs to a different project.');
  if (head.pending && (file.capabilities || {}).canEdit) {
    head = withLock_(function () { return finishPending_(readHead_(file), file.id); });
  }
  if (!head.latest) {
    throw pmuError_('unfinished-save', 'The first save of this project did not finish. Ask the person who started it to open the project once, which finishes the save.');
  }
  PropertiesService.getUserProperties().setProperty('pmu.head.' + head.projectId, file.id);

  var folder = getFileOrNull_(head.folderId);
  var reason = null;
  var minimum = isWhole_(args.minKeyVersion, 1) ? args.minKeyVersion : 0;
  if (head.pending) reason = 'A colleague\'s save did not finish. Someone who can edit this project needs to open it first.';
  else if (!(file.capabilities || {}).canEdit) reason = 'You can view this project but not add to it. Ask its owner for edit access to the project\'s key folder.';
  else if (!folder || folder.trashed) reason = 'The add-on cannot open this project\'s key folder. Restore it from the trash, or choose "Open a project a colleague shared" again.';
  else if (!(folder.capabilities || {}).canAddChildren) reason = 'You can view this project\'s key folder but not add to it. Ask its owner for edit access.';
  else if (head.latest.keyVersion < minimum || newerFileExists_(head)) reason = 'This project\'s record is older than keys already in use, so adding labels now could give one label two meanings. Restore the newest version of the record file in Google Drive.';

  return {
    projectId: head.projectId,
    headFileId: file.id,
    label: head.projectLabel,
    matchingCode: head.matchingCode,
    keyVersion: head.latest.keyVersion,
    keyText: head.latest.text,
    keyDigest: head.latest.digest,
    keyUpdated: head.latest.updated,
    canExtend: reason === null,
    cannotExtendReason: reason,
    folderUrl: 'https://drive.google.com/drive/folders/' + head.folderId,
    sharing: folder ? sharingOf_(folder) : null,
    versions: head.versions.map(function (v) { return { keyVersion: v.keyVersion, updated: v.updated }; }),
    unfinishedRuns: head.runs.filter(isOpenRun_).length
  };
}

/** A version file newer than the record says means the record was rolled back. */
function newerFileExists_(head) {
  return findByProperties_({ pmuType: 'key-version', pmuProject: head.projectId }).some(function (f) {
    return Number((f.properties || {}).pmuVersion) > head.latest.keyVersion;
  });
}

/** args: { projectId, headFileId?, keyVersion }. Returns the text of one version. */
function getKeyVersion_(args) {
  var head = readHead_(requireHeadFile_(args.projectId, args.headFileId));
  var v = head.versions[args.keyVersion - 1];
  if (!v) throw pmuError_('no-such-version', 'This project has no key with that version number.');
  if (head.latest.keyVersion === v.keyVersion) return { keyVersion: v.keyVersion, text: head.latest.text, digest: v.digest };
  var text;
  try { text = readText_(v.fileId); } catch (e) {
    if (e.pmuCode !== 'not-found') throw e;
    throw pmuError_('version-unavailable', 'That older key file cannot be opened. It may be in the trash, or a colleague may have made it. The latest key still restores every earlier output of this project.');
  }
  if (!isKeyWithDigest_(text, v.digest)) throw pmuError_('version-changed', 'That older key file was changed after it was saved, so it will not be used.');
  return { keyVersion: v.keyVersion, text: text, digest: v.digest };
}

/**
 * After a colleague picks a shared project folder. With drive.file, picking the folder does not
 * give access to the files in it, so the record file usually has to be picked as a second step.
 */
function checkPickedFolder_(args) {
  var folder = getFile_(args.folderId);
  var p = folder.properties || {};
  if (folder.mimeType !== MIME_FOLDER_ || p.pmuType !== 'project-folder' || !isProjectId_(p.pmuProject) || !isFileId_(p.pmuHead)) {
    throw pmuError_('not-a-project-folder', 'That is not a project key folder made by this add-on. Ask the project\'s owner which folder they shared.');
  }
  var headFile = getFileOrNull_(p.pmuHead);
  return { projectId: p.pmuProject, headFileId: p.pmuHead, label: p.pmuLabel || 'Project', needsRecordPick: !headFile };
}

/** After the record file itself was picked. Checks it and remembers it. args: { projectId, headFileId } */
function confirmPickedRecord_(args) {
  need_(isFileId_(args.headFileId), 'record file');
  var file = requireHeadFile_(args.projectId, args.headFileId);
  var head = readHead_(file);
  PropertiesService.getUserProperties().setProperty('pmu.head.' + head.projectId, file.id);
  return { projectId: head.projectId, label: head.projectLabel };
}

/**
 * Saves a new key version. The panel has already built and encrypted it.
 * args: { projectId, headFileId?, keyVersion, text, digest, baseDigest (null for a new project) }
 * Sending the same key again after a lost connection is safe: it returns the first result.
 */
function commitKey_(args, context) {
  var key = inspectKeyText_(args.text);
  need_(isDigest_(args.digest) && keyDigest_(args.text) === args.digest, 'key check');
  need_(key.projectId === args.projectId && key.keyVersion === args.keyVersion, 'key details');
  need_(args.baseDigest === null ? key.keyVersion === 1 : isDigest_(args.baseDigest) && key.keyVersion > 1, 'previous key');

  return withLock_(function () {
    var started = Date.now();
    var file = findHeadFile_(key.projectId, args.headFileId);
    var head;
    if (!file) {
      if (key.keyVersion !== 1) return requireHeadFile_(key.projectId, args.headFileId);
      file = createProject_(key, args, context);
    }
    head = finishPending_(readHead_(file), file.id);
    // Already saved, perhaps by an earlier try whose answer was lost, even if newer versions followed.
    var alreadySaved = head.versions.some(function (v) { return v.digest === args.digest; });
    if (!alreadySaved) {
      if (head.latest.digest !== args.baseDigest) throw conflict_();
      if (key.projectLabel !== head.projectLabel) need_(false, 'project name');
      if (newerFileExists_(head)) throw pmuError_('head-behind', 'This project\'s record is older than keys already in use, so nothing was saved. Restore the newest version of the record file in Google Drive.');
      head.pending = {
        keyVersion: key.keyVersion, digest: args.digest, updated: key.updated, text: args.text,
        run: newRun_(head, key.keyVersion, context)
      };
      head = finishPending_(writeHead_(head, file.id), file.id);
    }
    var run = runForKey_(head, key.keyVersion, context);
    rememberRun_(head, file.id, run, context);
    return {
      projectId: head.projectId, headFileId: file.id, keyVersion: key.keyVersion, matchingCode: head.matchingCode,
      savedText: head.latest.keyVersion === key.keyVersion ? head.latest.text : readText_(head.versions[key.keyVersion - 1].fileId), runId: run.runId, step: run.step, lockHeldMs: Date.now() - started
    };
  });
}

/** The run made together with a key version. */
function runForKey_(head, keyVersion, context) {
  var ref = sourceRef_(head.projectId, context);
  var run = head.runs.filter(function (r) { return r.keyVersion === keyVersion && r.sourceRef === ref; })[0];
  if (!run) throw pmuError_('internal-state', 'The key was saved, but its masking run is missing. Start masking again; the saved key is safe.');
  return run;
}

/** Makes the project's folder and its first record, with the whole first key in "pending". */
function createProject_(key, args, context) {
  var props = PropertiesService.getUserProperties();
  var root = ensureFolder_('keys-root');
  var folder = null;
  var folderId = props.getProperty('pmu.newfolder.' + key.projectId);
  if (folderId) folder = getFileOrNull_(folderId);
  if (!folder || folder.trashed) {
    folder = createFile_({
      name: fileNamePart_(key.projectLabel) + ' - project key', mimeType: MIME_FOLDER_, parents: [root.id],
      properties: { pmuType: 'project-folder', pmuProject: key.projectId, pmuLabel: cutToBytes_(key.projectLabel, 100) }
    });
    props.setProperty('pmu.newfolder.' + key.projectId, folder.id);
  }
  if (!sharingOf_(folder).isPrivate) {
    throw pmuError_('folder-not-private', 'The new project folder did not start out private, so no key was saved. Check who can open your "' + FOLDER_NAMES_['keys-root'] + '" folder in Google Drive.', { sharedWith: sharingOf_(folder).sharedWith });
  }
  var time = now_();
  var head = {
    format: HEAD_FORMAT_, version: 1, projectId: key.projectId, projectLabel: key.projectLabel, matchingCode: makeMatchingCode_(),
    folderId: folder.id, headFileId: null, revision: 1, created: time, updated: time, latest: null, versions: [], pending: null, runs: []
  };
  head.pending = { keyVersion: 1, digest: args.digest, updated: key.updated, text: args.text, run: newRun_(head, 1, context) };
  var file = createFile_({
    name: fileNamePart_(key.projectLabel) + ' - project record (do not edit).json', mimeType: MIME_JSON_, parents: [folder.id],
    properties: { pmuType: 'project-head', pmuProject: key.projectId, pmuLabel: cutToBytes_(key.projectLabel, 100), pmuCode: head.matchingCode }
  }, JSON.stringify(head));
  props.setProperty('pmu.head.' + key.projectId, file.id);
  props.deleteProperty('pmu.newfolder.' + key.projectId);
  updateMeta_(folder.id, { properties: { pmuHead: file.id } });
  return file;
}

/**
 * Completes a save whose key is already in "pending": writes the version file, checks it, then makes
 * it the latest. Finishing is always safe, because the key was checked against the version before it
 * and only adds labels. Call only while holding the lock.
 */
function finishPending_(head, headFileId) {
  var p = head.pending;
  if (!p) return head;
  var fileId = findVersionFile_(head, p) || createVersionFile_(head, p);
  var next = JSON.parse(JSON.stringify(head));
  next.latest = { keyVersion: p.keyVersion, fileId: fileId, digest: p.digest, updated: p.updated, text: p.text };
  next.versions.push({ keyVersion: p.keyVersion, fileId: fileId, digest: p.digest, updated: p.updated });
  next.runs.push(p.run);
  next.pending = null;
  next = writeHead_(next, headFileId);
  // Again here in case the first save stopped before the folder learned where its record is.
  if (p.keyVersion === 1) {
    var folder = getFileOrNull_(head.folderId);
    if (folder && (folder.properties || {}).pmuHead !== headFileId) updateMeta_(folder.id, { properties: { pmuHead: headFileId } });
  }
  return next;
}

function findVersionFile_(head, p) {
  var files = findByProperties_({ pmuType: 'key-version', pmuProject: head.projectId, pmuVersion: String(p.keyVersion) });
  for (var i = 0; i < files.length; i++) {
    if (isKeyWithDigest_(readText_(files[i].id), p.digest)) return files[i].id;
  }
  // Two different keys with one version number should be impossible while the lock works. Going on
  // could give one label two meanings, so stop.
  if (files.length) {
    throw pmuError_('two-keys', 'This project has two different key files with the same version number, so the add-on stopped instead of guessing. Do not delete either file. Ask whoever looks after this add-on for help.');
  }
  return null;
}

function createVersionFile_(head, p) {
  var file = createFile_({
    name: fileNamePart_(head.projectLabel) + '_v' + ('0000' + p.keyVersion).slice(-Math.max(4, String(p.keyVersion).length)) + '.pmkey.json',
    mimeType: MIME_JSON_, parents: [head.folderId],
    properties: { pmuType: 'key-version', pmuProject: head.projectId, pmuVersion: String(p.keyVersion) }
  }, p.text);
  if (!isKeyWithDigest_(readText_(file.id), p.digest)) {
    throw pmuError_('key-not-verified', 'The new key could not be confirmed after saving, so no masked file will be made. Try again.');
  }
  return file.id;
}

/**
 * Writes the latest key's separate file again from the copy in the record. Use it when that file was
 * deleted. Nothing is removed.
 */
function resaveLatestKey_(args) {
  return withLock_(function () {
    var file = requireHeadFile_(args.projectId, args.headFileId);
    var head = finishPending_(readHead_(file), file.id);
    var id = findVersionFile_(head, head.latest);
    if (id === head.latest.fileId) return { keyVersion: head.latest.keyVersion, resaved: false };
    id = id || createVersionFile_(head, head.latest);
    head.latest.fileId = id;
    head.versions[head.versions.length - 1].fileId = id;
    writeHead_(head, file.id);
    return { keyVersion: head.latest.keyVersion, resaved: true };
  });
}
