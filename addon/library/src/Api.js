/**
 * Shared storage library for the PII masking add-ons (Google Sheets and Google Docs).
 *
 * `handle` is the only public function. Every other function name ends in "_", which Apps Script
 * hides from scripts that use the library.
 *
 * This code never sees a passphrase, an unlocked key, or cell or document contents.
 * It never logs anything.
 */

var PMU_API_VERSION_ = 1;

/**
 * Runs one storage request.
 * @param {string} method One of the names in methods_().
 * @param {Object=} args Plain JSON values from the panel.
 * @param {Object=} context Set by the add-on's own server code, never by the panel:
 *     { kind: 'sheets' | 'docs', sourceFileId: string }.
 * @return {Object} { ok: true, value } or { ok: false, error: { code, message, details } }.
 */
function handle(method, args, context) {
  try {
    var methods = methods_();
    if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(methods, method)) {
      throw pmuError_('bad-request', 'This add-on asked for something the storage library does not know. The add-on may need an update.');
    }
    return { ok: true, value: methods[method](args || {}, cleanContext_(context)) };
  } catch (e) {
    if (e && e.pmuCode) {
      return { ok: false, error: { code: e.pmuCode, message: e.message, details: e.pmuDetails || null } };
    }
    // Details of an unexpected error could hold names, so they are neither returned nor logged.
    return { ok: false, error: { code: 'internal', message: 'Something unexpected went wrong while working with Google Drive. Nothing was marked complete. Try again.', details: null } };
  }
}

function methods_() {
  var methods = {
    about: function () { return { apiVersion: PMU_API_VERSION_, lockHoldLimitSeconds: LOCK_WAIT_MS_ / 1000 }; },
    listProjects: listProjects_,
    openProject: openProject_,
    getKeyVersion: getKeyVersion_,
    checkPickedFolder: checkPickedFolder_,
    confirmPickedRecord: confirmPickedRecord_,
    commitKey: commitKey_,
    startRun: startRun_,
    findUnfinishedRun: findUnfinishedRun_,
    createMaskedFile: createMaskedFile_,
    advanceRun: advanceRun_,
    cleanUpRun: cleanUpRun_,
    resaveLatestKey: resaveLatestKey_,
    outputFolderStatus: outputFolderStatus_,
    replaceOutputFolder: replaceOutputFolder_,
    createRestoredFile: createRestoredFile_
  };
  // Diagnostics.js is only included in the test build.
  if (typeof diagnosticMethods_ === 'function') {
    var extra = diagnosticMethods_();
    Object.keys(extra).forEach(function (k) { methods[k] = extra[k]; });
  }
  return methods;
}

function cleanContext_(context) {
  var c = context || {};
  return {
    kind: c.kind === 'docs' ? 'docs' : c.kind === 'sheets' ? 'sheets' : null,
    sourceFileId: typeof c.sourceFileId === 'string' ? c.sourceFileId : null
  };
}
