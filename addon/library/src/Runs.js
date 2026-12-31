/**
 * Masking runs. A run records how far one output has got, so an interrupted run is never shown as
 * complete and can be resumed or cleaned up.
 *
 * key-saved -> file-created -> file-verified -> pointer-saved -> complete
 */

/** A one-way reference to the original, so the project record never holds a link to it. */
function sourceRef_(projectId, context) {
  need_(context.sourceFileId && context.kind, 'original file');
  return sha256Hex_('source:' + projectId + ':' + context.sourceFileId);
}

function newRun_(head, keyVersion, context) {
  var time = now_();
  return {
    runId: randomHex_(), kind: context.kind, sourceRef: sourceRef_(head.projectId, context), keyVersion: keyVersion, step: 'key-saved',
    fileName: fileNamePart_(head.projectLabel) + '_code-' + head.matchingCode + '_' + randomHex_().slice(0, 24) + '_MASKED',
    maskedFileId: null, created: time, updated: time
  };
}

function isOpenRun_(r) { return r.step !== 'complete' && r.step !== RUN_CLEANED_; }

/** Lets the same user find an unfinished run again from the same original, before it has a key record. */
function runMemoryName_(context) { return 'pmu.run.' + sha256Hex_('run:' + context.sourceFileId).slice(0, 32); }

function rememberRun_(head, headFileId, run, context) {
  PropertiesService.getUserProperties().setProperty(runMemoryName_(context), JSON.stringify({ projectId: head.projectId, headFileId: headFileId, runId: run.runId }));
}

function forgetRun_(run, context) {
  var props = PropertiesService.getUserProperties(), saved = props.getProperty(runMemoryName_(context));
  if (saved && JSON.parse(saved).runId === run.runId) props.deleteProperty(runMemoryName_(context));
}

/**
 * Starts a run that needs no new labels, so no new key version either.
 * args: { projectId, headFileId?, keyDigest } where keyDigest is the key the user reviewed with.
 */
function startRun_(args, context) {
  need_(isDigest_(args.keyDigest), 'key check');
  return changeHead_(args, function (head, fileId) {
    if (head.latest.digest !== args.keyDigest) throw conflict_();
    var run = newRun_(head, head.latest.keyVersion, context);
    head.runs.push(run);
    return function (saved) {
      rememberRun_(saved, fileId, run, context);
      return { projectId: saved.projectId, headFileId: fileId, keyVersion: run.keyVersion, matchingCode: saved.matchingCode, savedText: saved.latest.text, runId: run.runId, step: run.step };
    };
  });
}

/** Reads the record under the lock, lets `change` edit it, saves it, then calls what `change` returned. */
function changeHead_(args, change) {
  return withLock_(function () {
    var file = requireHeadFile_(args.projectId, args.headFileId);
    var head = finishPending_(readHead_(file), file.id);
    var after = change(head, file.id);
    return after(writeHead_(head, file.id));
  });
}

function findRun_(head, args, context) {
  need_(isHex_(args.runId, 32), 'run');
  var run = head.runs.filter(function (r) { return r.runId === args.runId; })[0];
  if (!run) throw pmuError_('no-such-run', 'The add-on could not find that masking run in the project record.');
  if (run.sourceRef !== sourceRef_(head.projectId, context)) throw pmuError_('wrong-original', 'That masking run belongs to a different file. Open the original it was started from.');
  return run;
}

function describeRun_(head, headFileId, run) {
  return {
    projectId: head.projectId, headFileId: headFileId, label: head.projectLabel, matchingCode: head.matchingCode,
    runId: run.runId, keyVersion: run.keyVersion, step: run.step, stepsDone: RUN_STEPS_.slice(0, RUN_STEPS_.indexOf(run.step) + 1),
    started: run.created, maskedFileId: run.maskedFileId, maskedUrl: run.maskedFileId ? outputUrl_(run.kind, run.maskedFileId) : null
  };
}

/** The current user's unfinished run for the open original, or null. */
function findUnfinishedRun_(args, context) {
  need_(context.sourceFileId, 'original file');
  var props = PropertiesService.getUserProperties(), saved = props.getProperty(runMemoryName_(context));
  if (!saved) return null;
  var memory = JSON.parse(saved);
  var file = requireHeadFile_(memory.projectId, memory.headFileId);
  var head = readHead_(file);
  var run = head.runs.filter(function (r) { return r.runId === memory.runId; })[0];
  if (!run || !isOpenRun_(run)) {
    props.deleteProperty(runMemoryName_(context));
    return null;
  }
  return describeRun_(head, file.id, run);
}

/**
 * Makes the empty masked file. Refused unless the run's key version is saved, so a masked file whose
 * labels are not in a saved key cannot exist. Asking again before the file is checked throws the
 * partial file away and starts with a new empty one.
 */
function createMaskedFile_(args, context) {
  return withLock_(function () {
    var file = requireHeadFile_(args.projectId, args.headFileId);
    var head = finishPending_(readHead_(file), file.id);
    var run = findRun_(head, args, context);
    if (run.step !== 'key-saved' && run.step !== 'file-created') throw pmuError_('wrong-step', 'This run already has a checked masked file. Resume it or clean it up.');
    var folder = requirePrivateFolder_('masked');
    // An interrupted try may have left a partial file, recorded or not. Its name is unique to this run.
    var partial = run.maskedFileId ? getFileOrNull_(run.maskedFileId) : null;
    if (partial && !partial.trashed) updateMeta_(partial.id, { trashed: true });
    trashByName_(folder.id, run.fileName);
    var made = createEmptyOutput_('masked', run.kind, run.fileName);
    run.maskedFileId = made.id;
    run.step = 'file-created';
    run.updated = now_();
    try {
      writeHead_(head, file.id);
    } catch (e) {
      updateMeta_(made.id, { trashed: true });
      throw e;
    }
    return { fileId: made.id, url: outputUrl_(run.kind, made.id), name: made.name, step: run.step };
  });
}

function trashByName_(folderId, name) {
  var files = listFiles_("'" + quote_(folderId) + "' in parents and name = '" + quote_(name) + "' and trashed = false");
  files.forEach(function (f) { updateMeta_(f.id, { trashed: true }); });
  return files.length;
}

/** args: { projectId, headFileId?, runId, step }. Moves a run forward one step. Repeating a step is safe. */
function advanceRun_(args, context) {
  return changeHead_(args, function (head, fileId) {
    var run = findRun_(head, args, context);
    var from = RUN_STEPS_.indexOf(run.step), to = RUN_STEPS_.indexOf(args.step);
    if (from < 1 || to < 2 || (to !== from && to !== from + 1)) throw pmuError_('wrong-step', 'The steps of this run are out of order, so it was not marked complete.');
    if (args.step === 'complete') {
      var made = getFileOrNull_(run.maskedFileId);
      if (!made || made.trashed) throw pmuError_('masked-file-missing', 'The masked file is missing or in the trash, so this run was not marked complete.');
      var sharing = sharingOf_(made);
      if (!sharing.isPrivate) throw pmuError_('file-not-private', 'The masked file was shared before it was finished, so this run was not marked complete. Remove the sharing and try again.', { sharedWith: sharing.sharedWith });
    }
    run.step = args.step;
    run.updated = now_();
    return function (saved) {
      if (run.step === 'complete') forgetRun_(run, context);
      return describeRun_(saved, fileId, run);
    };
  });
}

/**
 * Gives up an unfinished run. The add-on removes the output from the original's key record first.
 * This moves its partial masked file to the trash. Keys are never removed.
 */
function cleanUpRun_(args, context) {
  return changeHead_(args, function (head, fileId) {
    var run = findRun_(head, args, context);
    if (run.step === 'complete') throw pmuError_('wrong-step', 'This run is complete, so there is nothing to clean up.');
    if (run.maskedFileId) {
      var made = getFileOrNull_(run.maskedFileId);
      if (made && !made.trashed) updateMeta_(made.id, { trashed: true });
    } else if (run.step === 'key-saved') {
      trashByName_(ensureFolder_('masked').id, run.fileName);
    }
    run.step = RUN_CLEANED_;
    run.updated = now_();
    return function () {
      forgetRun_(run, context);
      return { runId: run.runId, step: run.step };
    };
  });
}
