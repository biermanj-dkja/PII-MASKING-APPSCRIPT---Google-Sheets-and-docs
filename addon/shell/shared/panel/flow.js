/**
 * The order of saving, shared by the Sheets and Docs workflows. No page code, so it can be tested in Node.
 *
 *   1. save and verify the key   2. make and verify the masked file
 *   3. save and verify the pointer in the original   4. mark the run complete
 *
 * The passphrase and unlocked keys stay in the arguments here. safeToSend refuses to let them out.
 */
var PmuFlow = (function () {
  'use strict';

  var PRIVATE_FIELDS = ['passphrase', 'confirmation', 'entries', 'index', 'original', 'variants', 'labelMemory', 'importKey'];

  function PmuError(code, message, details) {
    var e = new Error(message);
    e.pmuCode = code;
    e.details = details || null;
    return e;
  }

  /**
   * Throws if a request to the server holds a passphrase or any part of an unlocked key.
   * `secrets` are the passphrases typed in this panel.
   */
  function safeToSend(value, secrets) {
    (function look(v) {
      if (typeof v === 'string') {
        if (secrets.some(function (s) { return s && v.indexOf(s) !== -1; })) throw PmuError('blocked', 'The add-on stopped a request because it contained your passphrase. Nothing was sent.');
        // Text that is itself JSON, such as a key file, could hide a private field.
        if (/^\s*[{\[]/.test(v)) { var inner; try { inner = JSON.parse(v); } catch (e) { return; } look(inner); }
        return;
      }
      if (v && typeof v === 'object') Object.keys(v).forEach(function (k) {
        if (PRIVATE_FIELDS.indexOf(k) !== -1) throw PmuError('blocked', 'The add-on stopped a request because it contained unencrypted key details. Nothing was sent.');
        look(v[k]);
      });
    })(value);
    return value;
  }

  /**
   * Saves one masked output.
   * o.call(method, args), o.host(method, args): return promises
   * o.core: PiiCore          o.passphrase
   * o.project: { projectId, headFileId, label, keyDigest, keyText } or null for a new project
   * o.built: what PiiCore.buildNextKey returned, or null when no new label was needed
   * o.write(file), o.verify(file): workflow functions; verify must throw unless the file read back is right
   * o.onStep(stepName, run)
   */
  async function saveOutput(o) {
    var saved;
    if (o.built) {
      saved = await o.call('commitKey', {
        projectId: o.built.projectId, headFileId: o.project ? o.project.headFileId : null, keyVersion: o.built.keyVersion,
        text: o.built.text, digest: o.built.digest, baseDigest: o.project ? o.project.keyDigest : null
      });
      await o.core.verifySavedKey({ built: o.built, saved: saved.savedText, passphrase: o.passphrase });
    } else {
      if (!o.project) throw PmuError('bad-request', 'A new project needs a key before it can be used.');
      saved = await o.call('startRun', { projectId: o.project.projectId, headFileId: o.project.headFileId, keyDigest: o.project.keyDigest });
      await o.core.loadKey(saved.savedText, o.passphrase, { projectId: saved.projectId, keyVersion: saved.keyVersion });
    }
    var run = { projectId: saved.projectId, headFileId: saved.headFileId, runId: saved.runId, keyVersion: saved.keyVersion, matchingCode: saved.matchingCode, label: o.built ? o.built.projectLabel : o.project.label, step: saved.step };
    return continueRun(o, run);
  }

  /**
   * Carries on from wherever a run stopped. A run that has not reached 'file-verified' needs o.write and
   * o.verify, and therefore a fresh review; later steps need no content.
   */
  async function continueRun(o, run) {
    var id = { projectId: run.projectId, headFileId: run.headFileId, runId: run.runId };
    var say = o.onStep || function () {};
    var send = function (step) { return o.call('advanceRun', Object.assign({ step: step }, id)); };
    say(run.step, run);
    if (run.step === 'key-saved' || run.step === 'file-created') {
      if (!o.write || !o.verify) throw PmuError('needs-review', 'The masked file was not finished. Review this file again to finish it, or clean up.');
      var file = await o.call('createMaskedFile', id);
      run = Object.assign({}, run, { step: 'file-created', maskedFileId: file.fileId, maskedUrl: file.url });
      say(run.step, run);
      await o.write(file);
      await o.verify(file);
      run = Object.assign({}, run, await send('file-verified'));
      say(run.step, run);
    }
    if (run.step === 'file-verified') {
      // The server reads the original again after writing, and fails unless the pointer is there.
      await o.host('addToKeyRecord', { projectId: run.projectId, label: run.label, keyVersion: run.keyVersion, url: run.maskedUrl });
      run = Object.assign({}, run, await send('pointer-saved'));
      say(run.step, run);
    }
    if (run.step === 'pointer-saved') {
      run = Object.assign({}, run, await send('complete'));
      say(run.step, run);
    }
    if (run.step !== 'complete') throw PmuError('wrong-step', 'This run is not complete.');
    return run;
  }

  /** Gives up a run: pointer first, so the original never points at a file in the trash. */
  async function cleanUp(o, run) {
    if (run.maskedUrl) await o.host('removeFromKeyRecord', { projectId: run.projectId, url: run.maskedUrl });
    return o.call('cleanUpRun', { projectId: run.projectId, headFileId: run.headFileId, runId: run.runId });
  }

  return { PmuError: PmuError, safeToSend: safeToSend, saveOutput: saveOutput, continueRun: continueRun, cleanUp: cleanUp };
})();
if (typeof module !== 'undefined') module.exports = PmuFlow;
