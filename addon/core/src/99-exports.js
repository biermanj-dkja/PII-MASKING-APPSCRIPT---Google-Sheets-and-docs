// The public interface. See INTERFACE.md.

const PiiCore = {
  UserError: UserError,
  capabilities: function () { return { random: caps.random, encryption: caps.encryption }; },
  messages: {
    randomUnavailable: MSG_RANDOM_UNAVAILABLE, encryptionUnavailable: MSG_ENCRYPTION_UNAVAILABLE,
    unlockFailed: MSG_UNLOCK_FAILED, reviewReminder: MSG_REVIEW_REMINDER, aiInstructions: AI_INSTRUCTIONS
  },
  COLUMN_TYPES: COLUMN_TYPES,
  LOOK_REASON_TEXT: LOOK_REASON_TEXT,
  WARNING_KIND_TEXT: WARNING_KIND_TEXT,

  // Project keys
  makeProjectId: makeProjectId, isProjectId: isProjectId,
  checkNewPassphrase: checkNewPassphrase, parseKeyFile: parseKeyFile, unlockKey: unlockKey, loadKey: loadKey,
  buildNextKey: buildNextKey, verifySavedKey: verifySavedKey, keyDigest: keyDigest,
  labelsAddedSince: labelsAddedSince, keyFileName: keyFileName,

  // Tables
  detectHeaderRow: detectHeaderRow, suggestColumnType: suggestColumnType, columnLetter: columnLetter,

  // Masking and review
  parseExtraWords: parseExtraWords, parseKnownValues: parseKnownValues, freshLabelMemory: freshLabelMemory,
  preflight: preflight, maskSource: maskSource, reapplyFreeText: reapplyFreeText, fingerprintSource: fingerprintSource,
  expectedGrid: expectedGrid, verifyOutput: verifyOutput, recheckOutput: recheckOutput,
  maskContext: maskContext, checkStrings: checkStrings, downloadGate: downloadGate,

  // Names
  checkProjectLabel: checkProjectLabel, makeFileCode: makeFileCode, makeOutputId: makeOutputId,
  maskedFileName: maskedFileName, restoredFileName: restoredFileName,

  // Restoring
  scanForUnmask: scanForUnmask, keyMayNotMatch: keyMayNotMatch, buildUnmaskGroups: buildUnmaskGroups,
  describeUnmaskItem: describeUnmaskItem, applyUnmask: applyUnmask
};
