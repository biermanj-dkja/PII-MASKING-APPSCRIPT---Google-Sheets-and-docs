/**
 * One lock for every project in the school, held by this library's own script.
 *
 * Google documents LockService as "not shared" with the including script: a library has its own
 * instance, and every script that uses the library gets that same instance. That is why the lock
 * must be taken here and not in the add-ons, and why both add-ons must use the same library project.
 * Only a live test can confirm it for the installed add-ons. See LIVE-TESTS.md.
 */
var LOCK_WAIT_MS_ = 30000;

function withLock_(work) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS_)) {
    throw pmuError_('busy', 'Someone else is saving a project key right now. Wait a few seconds and try again. Nothing was changed.');
  }
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}
