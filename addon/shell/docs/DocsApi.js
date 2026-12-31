/**
 * Google Docs and Sheets reading and writing for the Docs add-on's panel.
 *
 * DocumentApp cannot see suggested edits, so documents are read with Google's Docs service instead.
 * With the narrow drive.file permission that works only for files the add-on made or the user picked,
 * so the user picks the open document once.
 *
 * File contents pass through here on their way to and from the panel. Nothing is kept or logged.
 */

var DOCS_API_ = 'https://docs.googleapis.com/v1/documents/';
var SHEETS_API_ = 'https://sheets.googleapis.com/v4/spreadsheets/';
var FILES_API_ = 'https://www.googleapis.com/drive/v3/files/';
var DOCX_ = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** Larger documents are refused in plain words. The real limit has not been measured inside Google. */
var MAX_DOC_CHARACTERS_ = 30000000;
var ROSTER_ROWS_ = 5000;

function hostMethods_() {
  return {
    readDoc: readDoc_, readComments: readComments_, writeDoc: writeDoc_, exportDocx: exportDocx_,
    rosterTabs: rosterTabs_, rosterRows: rosterRows_
  };
}

function apiFetch_(method, url, body) {
  var params = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) { params.contentType = 'application/json'; params.payload = JSON.stringify(body); }
  for (var i = 1; ; i++) {
    var response = null;
    try { response = UrlFetchApp.fetch(url, params); } catch (e) {
      if (method !== 'get' || i >= 3) throw hostError_('google-unavailable', 'Google did not answer. Check your connection and try again.');
    }
    if (response) {
      var status = response.getResponseCode();
      if (status >= 200 && status < 300) return response;
      // A refused-for-now write was not carried out, so it is safe to repeat. A failed one may have been.
      if (!(status === 429 || (status >= 500 && method === 'get')) || i >= 4) throw apiError_(status, response.getContentText());
    }
    Utilities.sleep(status === 429 ? 10000 * i : 1000 * i);
  }
}

function apiError_(status, body) {
  if (/exportSizeLimitExceeded/.test(body)) return hostError_('too-large', 'This document is too large for Google to turn into a Word file (its limit is 10 MB).');
  if (/SERVICE_DISABLED|accessNotConfigured/.test(body)) return hostError_('service-off', 'A Google service this add-on needs is not turned on. Ask the person who set up the add-on.');
  if (status === 403 || status === 404) return hostError_('needs-file-access', 'The add-on has not been given access to this file yet, or you cannot edit it.');
  if (status === 429) return hostError_('google-busy', 'Google is limiting requests right now. Wait a minute and try again.');
  if (status >= 500) return hostError_('google-unavailable', 'Google is not responding properly. Try again in a few minutes.');
  return hostError_('google-refused', 'Google refused the request (code ' + status + '). Nothing was marked complete.');
}

function fileArg_(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{10,200}$/.test(id)) throw hostError_('bad-request', 'The add-on sent an invalid file.');
  return id;
}

/**
 * args: { fileId? }; without it, the open document. Suggested edits are always included, so they
 * cannot go unnoticed. keyLines is what this document's own key page must say, or null.
 */
function readDoc_(args) {
  var open = host_().fileId();
  var id = args.fileId ? fileArg_(args.fileId) : open;
  var keyLines = null;
  if (id === open) {
    var key = readKeyRecord_();
    if (key.problems.length) throw hostError_('key-record-unclear', 'The add-on is not sure about ' + key.problems[0].place + '. ' + key.problems[0].reason, key.problems);
    if (key.record) keyLines = KeyRecord.toLines(key.record);
  }
  var text = apiFetch_('get', DOCS_API_ + id + '?includeTabsContent=true&suggestionsViewMode=SUGGESTIONS_INLINE').getContentText('UTF-8');
  if (text.length > MAX_DOC_CHARACTERS_) throw hostError_('too-large', 'This document is too large for the add-on. Split it into smaller documents.');
  return { fileId: id, json: text, keyLines: keyLines };
}

/** How many comments there are. Their text is only read for a masked file that is about to be downloaded. */
function readComments_(args) {
  var id = args.fileId ? fileArg_(args.fileId) : host_().fileId();
  var fields = args.withText ? 'nextPageToken,comments(content,quotedFileContent(value),author(displayName),replies(content,author(displayName)))' : 'nextPageToken,comments(id)';
  var count = 0, texts = [], token = null;
  do {
    var page = JSON.parse(apiFetch_('get', FILES_API_ + id + '/comments?pageSize=100&fields=' + encodeURIComponent(fields) + (token ? '&pageToken=' + encodeURIComponent(token) : '')).getContentText('UTF-8'));
    (page.comments || []).forEach(function (c) {
      count++;
      if (!args.withText) return;
      [c].concat(c.replies || []).forEach(function (x) {
        [x.content, x.quotedFileContent && x.quotedFileContent.value, x.author && x.author.displayName].forEach(function (t) { if (t) texts.push(t); });
      });
    });
    token = page.nextPageToken;
  } while (token);
  return { count: count, texts: texts };
}

/**
 * args: { fileId, requests }. Requests are in Google's own form, except that a position is called
 * "at" instead of "index". The panel's guard refuses any field called "index", because an unlocked
 * key has one.
 */
function writeDoc_(args) {
  var id = fileArg_(args.fileId);
  if (id === host_().fileId()) throw hostError_('bad-request', 'The add-on never writes to the document you have open.');
  var requests = JSON.parse(JSON.stringify(args.requests), function (k, v) {
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, 'at')) { v.index = v.at; delete v.at; }
    return v;
  });
  var reply = JSON.parse(apiFetch_('post', DOCS_API_ + id + ':batchUpdate', { requests: requests }).getContentText('UTF-8'));
  return (reply.replies || []).map(function (r) {
    return (r.createFootnote || {}).footnoteId || (r.createHeader || {}).headerId || (r.createFooter || {}).footerId || ((r.addDocumentTab || {}).tabProperties || {}).tabId || null;
  });
}

/** The Word file Google makes, refused if the document changed after the panel checked it. */
function exportDocx_(args) {
  var id = fileArg_(args.fileId);
  var bytes = apiFetch_('get', FILES_API_ + id + '/export?mimeType=' + encodeURIComponent(DOCX_)).getContent();
  var now = JSON.parse(apiFetch_('get', DOCS_API_ + id + '?fields=revisionId').getContentText('UTF-8')).revisionId;
  if (!now || now !== args.revisionId) throw hostError_('changed', 'The masked copy changed while it was being downloaded. Check it again.');
  return { base64: Utilities.base64Encode(bytes) };
}

function rosterTabs_(args) {
  var fields = 'sheets.properties(sheetId,title,sheetType,hidden,gridProperties(rowCount,columnCount))';
  var found = JSON.parse(apiFetch_('get', SHEETS_API_ + fileArg_(args.fileId) + '?fields=' + encodeURIComponent(fields)).getContentText('UTF-8'));
  return (found.sheets || []).map(function (s) { return s.properties; }).filter(function (p) { return p.sheetType === 'GRID'; })
    .map(function (p) { return { title: p.title, hidden: !!p.hidden, rowCount: p.gridProperties.rowCount }; });
}

/** Displayed text, a batch of rows at a time. args: { fileId, title, start } with start counted from 0. */
function rosterRows_(args) {
  var start = Math.max(0, Math.floor(Number(args.start) || 0));
  var range = "'" + String(args.title).replace(/'/g, "''") + "'!" + (start + 1) + ':' + (start + ROSTER_ROWS_);
  var found = JSON.parse(apiFetch_('get', SHEETS_API_ + fileArg_(args.fileId) + '/values/' + encodeURIComponent(range) + '?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS').getContentText('UTF-8'));
  return { rows: found.values || [], next: start + ROSTER_ROWS_ };
}
