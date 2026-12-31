/** The current user's own folders: project keys, masked files and restored files. */

var FOLDER_NAMES_ = {
  'keys-root': 'PII masking - project keys (keep private)',
  masked: 'PII masking - Masked',
  restored: 'PII masking - Restored (contains real names)'
};

function folderProblem_(f, type) {
  return !f || f.trashed || f.mimeType !== MIME_FOLDER_ || f.ownedByMe !== true || !!f.driveId || (f.properties || {}).pmuType !== 'folder-' + type;
}

/** Finds or makes one of the folders. Call only while holding the lock, so two runs cannot both make it. */
function ensureFolder_(type) {
  var props = PropertiesService.getUserProperties();
  var name = 'pmu.folder.' + type;
  var id = props.getProperty(name);
  var folder = id ? getFileOrNull_(id) : null;
  if (folderProblem_(folder, type)) {
    // The other add-on may have made it. The oldest one wins, so both add-ons agree.
    folder = findByProperties_({ pmuType: 'folder-' + type }, "'me' in owners").filter(function (f) { return !folderProblem_(f, type); })[0] ||
      createFile_({ name: FOLDER_NAMES_[type], mimeType: MIME_FOLDER_, properties: { pmuType: 'folder-' + type } });
    props.setProperty(name, folder.id);
  }
  return folder;
}

function outputType_(args) {
  need_(args.type === 'masked' || args.type === 'restored', 'folder type');
  return args.type;
}

function describeFolder_(folder) {
  return { name: folder.name, url: 'https://drive.google.com/drive/folders/' + folder.id, sharing: sharingOf_(folder) };
}

/** args: { type: 'masked' | 'restored' }. Shows where files will go and whether that place is private. */
function outputFolderStatus_(args) {
  var type = outputType_(args);
  return withLock_(function () { return describeFolder_(ensureFolder_(type)); });
}

/**
 * Makes a fresh private folder and uses it from now on. The old folder, its files and its sharing
 * stay as they are.
 */
function replaceOutputFolder_(args) {
  var type = outputType_(args);
  return withLock_(function () {
    findByProperties_({ pmuType: 'folder-' + type }, "'me' in owners").forEach(function (f) {
      updateMeta_(f.id, { properties: { pmuType: 'old-folder-' + type } });
    });
    var folder = createFile_({ name: FOLDER_NAMES_[type], mimeType: MIME_FOLDER_, properties: { pmuType: 'folder-' + type } });
    PropertiesService.getUserProperties().setProperty('pmu.folder.' + type, folder.id);
    return describeFolder_(folder);
  });
}

function requirePrivateFolder_(type) {
  var folder = ensureFolder_(type);
  var sharing = sharingOf_(folder);
  if (!sharing.isPrivate) {
    throw pmuError_('folder-not-private', 'Your "' + folder.name + '" folder can be opened by other people, so no new file was made there. Choose "Use a new private folder", or remove the sharing in Google Drive.', { type: type, sharedWith: sharing.sharedWith });
  }
  return folder;
}

/** Makes an empty native file in one of the output folders, and checks that it is private. */
function createEmptyOutput_(type, kind, name) {
  var folder = requirePrivateFolder_(type);
  var file = createFile_({ name: name, mimeType: kind === 'docs' ? MIME_DOC_ : MIME_SHEET_, parents: [folder.id] });
  var sharing = sharingOf_(file);
  if (!sharing.isPrivate) {
    updateMeta_(file.id, { trashed: true });
    throw pmuError_('file-not-private', 'The new file did not start out private, so it was moved to the trash while still empty.', { sharedWith: sharing.sharedWith });
  }
  return file;
}

function outputUrl_(kind, id) {
  return 'https://docs.google.com/' + (kind === 'docs' ? 'document' : 'spreadsheets') + '/d/' + id + '/edit';
}

/** args: { matchingCode? }. The name never uses the original's title. */
function createRestoredFile_(args, context) {
  need_(context.kind, 'file kind');
  var code = /^[A-Z2-9]{4}$/.test(args.matchingCode || '') ? '_code-' + args.matchingCode : '';
  return withLock_(function () {
    var file = createEmptyOutput_('restored', context.kind, 'real-names' + code + '_' + randomHex_().slice(0, 24) + '_RESTORED');
    return { fileId: file.id, url: outputUrl_(context.kind, file.id), name: file.name };
  });
}
