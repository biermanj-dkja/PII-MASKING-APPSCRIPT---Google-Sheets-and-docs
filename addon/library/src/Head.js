/**
 * The project record ("head"): one JSON file per project that says which key version is the latest.
 *
 * It also holds a copy of the latest ENCRYPTED key. With the drive.file permission, a colleague's
 * add-on can read only files the colleague has picked. The record keeps one file ID for life, so a
 * colleague picks it once and can then always read the latest key.
 *
 * "pending" makes an interrupted save repairable: the full encrypted key is written there before the
 * separate version file exists, so whoever comes next can finish the save.
 */

var HEAD_FORMAT_ = 'pii-mask-unmask-project';
var HEAD_FIELDS_ = ['format', 'version', 'projectId', 'projectLabel', 'matchingCode', 'folderId', 'headFileId', 'revision', 'created', 'updated', 'latest', 'versions', 'pending', 'runs'];
var LATEST_FIELDS_ = ['keyVersion', 'fileId', 'digest', 'updated', 'text'];
var VERSION_FIELDS_ = ['keyVersion', 'fileId', 'digest', 'updated'];
var PENDING_FIELDS_ = ['keyVersion', 'digest', 'updated', 'text', 'run'];
var RUN_FIELDS_ = ['runId', 'kind', 'sourceRef', 'keyVersion', 'step', 'fileName', 'maskedFileId', 'created', 'updated'];
/** Steps in order. 'cleaned-up' ends a run that was given up. */
var RUN_STEPS_ = ['key-saved', 'file-created', 'file-verified', 'pointer-saved', 'complete'];
var RUN_CLEANED_ = 'cleaned-up';

var KEY_FIELDS_ = ['format', 'version', 'protection', 'projectId', 'keyVersion', 'projectLabel', 'created', 'updated', 'iterations', 'salt', 'iv', 'ciphertext'];
var MAX_KEY_CHARS_ = 2000000;

/** Checks an encrypted key file's text and returns its readable fields. Refuses anything not encrypted. */
function inspectKeyText_(text) {
  function bad(why) { return pmuError_('bad-key', 'That key was not saved, because ' + why + '.'); }
  if (typeof text !== 'string' || !text) throw bad('it is empty');
  if (text.length > MAX_KEY_CHARS_) throw pmuError_('project-too-large', 'This key is larger than the add-on can save safely. Your existing key is unchanged. Start a separate project for new files.');
  var k;
  try { k = JSON.parse(text); } catch (e) { throw bad('it is not a key file'); }
  if (!hasExactly_(k, KEY_FIELDS_)) throw bad('it does not have exactly the fields of an encrypted key');
  if (k.format !== 'pii-mask-unmask-key' || k.version !== 2 || k.protection !== 'passphrase') throw bad('it is not a passphrase-protected key in the current format');
  if (!isProjectId_(k.projectId) || !isWhole_(k.keyVersion, 1) || !isLabel_(k.projectLabel) || !isIsoTime_(k.created) || !isIsoTime_(k.updated)) throw bad('one of its details is not valid');
  if (k.iterations !== 600000) throw bad('its encryption settings are not the ones this add-on uses');
  if (!isBase64_(k.salt, 24) || !isBase64_(k.iv, 16) || !isBase64_(k.ciphertext) || k.ciphertext.length < 24) throw bad('its encrypted data is not valid');
  return k;
}

/** SHA-256 over the key's field values in a fixed order. PiiCore.keyDigest gives the same result. */
function keyDigest_(text) {
  var k = inspectKeyText_(text);
  return sha256Hex_(JSON.stringify(KEY_FIELDS_.map(function (f) { return k[f]; })));
}

/** Whether text read from Drive is the key with this digest. Damaged text is simply not a match. */
function isKeyWithDigest_(text, digest) {
  try { return keyDigest_(text) === digest; } catch (e) { return false; }
}

function isBase64_(v, length) {
  // Checked in two steps: one repeated-group pattern over a megabyte of text can overflow the regex engine.
  return typeof v === 'string' && v.length % 4 === 0 && (length === undefined || v.length === length) && /^[A-Za-z0-9+\/]+={0,2}$/.test(v);
}

function isLabel_(v) { return typeof v === 'string' && v.length >= 1 && v.length <= 200; }

function validateRun_(r) {
  return hasExactly_(r, RUN_FIELDS_) && isHex_(r.runId, 32) && (r.kind === 'sheets' || r.kind === 'docs') && isHex_(r.sourceRef, 64) &&
    isWhole_(r.keyVersion, 1) && (RUN_STEPS_.indexOf(r.step) !== -1 || r.step === RUN_CLEANED_) && typeof r.fileName === 'string' &&
    (r.maskedFileId === null || isFileId_(r.maskedFileId)) && isIsoTime_(r.created) && isIsoTime_(r.updated);
}

/** Throws unless the record is complete and agrees with itself. */
function validateHead_(h, fileId) {
  function bad() {
    return pmuError_('head-damaged', 'This project\'s record file is damaged or was edited, so the add-on will not guess which key is the latest. Restore an earlier version of the record file in Google Drive, or ask the project\'s owner.');
  }
  if (!hasExactly_(h, HEAD_FIELDS_) || h.format !== HEAD_FORMAT_ || h.version !== 1) throw bad();
  if (!isProjectId_(h.projectId) || !isLabel_(h.projectLabel) || !/^[A-Z2-9]{4}$/.test(h.matchingCode) || !isFileId_(h.folderId) || !isWhole_(h.revision, 1)) throw bad();
  if (!isIsoTime_(h.created) || !isIsoTime_(h.updated) || !Array.isArray(h.versions) || !Array.isArray(h.runs)) throw bad();
  h.versions.forEach(function (v, i) {
    if (!hasExactly_(v, VERSION_FIELDS_) || v.keyVersion !== i + 1 || !isFileId_(v.fileId) || !isDigest_(v.digest) || !isIsoTime_(v.updated)) throw bad();
  });
  var last = h.versions[h.versions.length - 1];
  if (h.latest === null) {
    if (last || !h.pending) throw bad();
  } else {
    if (!hasExactly_(h.latest, LATEST_FIELDS_) || !last || h.latest.keyVersion !== last.keyVersion || h.latest.digest !== last.digest || h.latest.fileId !== last.fileId) throw bad();
    checkStoredKey_(h, h.latest, bad);
  }
  if (h.pending !== null) {
    if (!hasExactly_(h.pending, PENDING_FIELDS_) || h.pending.keyVersion !== h.versions.length + 1 || !validateRun_(h.pending.run)) throw bad();
    checkStoredKey_(h, h.pending, bad);
  }
  if (!h.runs.every(function (r) { return validateRun_(r) && r.keyVersion <= h.versions.length; })) throw bad();
  if (h.headFileId !== null && h.headFileId !== fileId) {
    throw pmuError_('head-copy', 'This is a copy of a project record, not the real one. Open the original project folder instead.');
  }
  if (h.headFileId === null && h.latest !== null) throw bad();
  return h;
}

function checkStoredKey_(h, stored, bad) {
  var k;
  if (!isDigest_(stored.digest) || !isKeyWithDigest_(stored.text, stored.digest)) throw bad();
  k = JSON.parse(stored.text);
  if (k.projectId !== h.projectId || k.keyVersion !== stored.keyVersion || k.projectLabel !== h.projectLabel) throw bad();
}

/** Finds a project's record file. Returns the Drive file, or null. Never chooses between two. */
function findHeadFile_(projectId, headFileId) {
  need_(isProjectId_(projectId), 'project');
  var id = headFileId || PropertiesService.getUserProperties().getProperty('pmu.head.' + projectId);
  if (id) {
    var file = getFileOrNull_(id);
    if (file) {
      if (file.trashed) throw pmuError_('head-trashed', 'This project\'s record file is in the trash in Google Drive. Restore it from the trash, then try again.');
      if ((file.properties || {}).pmuProject !== projectId) throw pmuError_('wrong-project', 'That file belongs to a different project.');
      return file;
    }
  }
  var found = findByProperties_({ pmuType: 'project-head', pmuProject: projectId });
  if (found.length > 1) throw pmuError_('head-duplicate', 'Google Drive holds more than one record file for this project, so the add-on will not guess which is right. Move the copy to the trash, then try again.');
  return found[0] || null;
}

function requireHeadFile_(projectId, headFileId) {
  var file = findHeadFile_(projectId, headFileId);
  if (!file) {
    throw pmuError_('project-unreachable', 'The add-on cannot open this project\'s key folder. If a colleague owns the project, ask them to share the project\'s key folder with you, then choose "Open a project a colleague shared". If it is your own project, look for its folder in the trash in Google Drive.');
  }
  return file;
}

function readHead_(file) {
  var h;
  try { h = JSON.parse(readText_(file.id)); } catch (e) {
    if (e.pmuCode) throw e;
    h = null;
  }
  return validateHead_(h, file.id);
}

/**
 * Saves the record and reads it back. Call only while holding the lock.
 * It first re-reads the stored revision. That is a second line of defense if the lock ever fails.
 */
function writeHead_(head, fileId) {
  var stored = JSON.parse(readText_(fileId));
  if (!stored || stored.revision !== head.revision) throw conflict_();
  var next = JSON.parse(JSON.stringify(head));
  next.revision = head.revision + 1;
  next.updated = now_();
  next.headFileId = fileId;
  validateHead_(next, fileId);
  var text = JSON.stringify(next);
  updateText_(fileId, text);
  if (readText_(fileId) !== text) {
    throw pmuError_('head-not-verified', 'The project record could not be confirmed after saving. Open the project again before going on.');
  }
  return next;
}

function conflict_() {
  return pmuError_('conflict', 'This project\'s key changed while you were reviewing. Nothing from this review was saved. Load the latest key and review again.');
}
