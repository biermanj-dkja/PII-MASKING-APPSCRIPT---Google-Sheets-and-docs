/**
 * The only code that talks to Google Drive.
 *
 * It calls the Drive REST API with UrlFetchApp because, with the narrow drive.file permission,
 * DriveApp does not work and the advanced Drive service cannot reliably read file contents.
 * The manifest limits UrlFetchApp to the two Google Drive addresses below.
 */

var DRIVE_API_ = 'https://www.googleapis.com/drive/v3/files';
var DRIVE_UPLOAD_ = 'https://www.googleapis.com/upload/drive/v3/files';
var FILE_FIELDS_ = 'id,name,mimeType,trashed,ownedByMe,shared,driveId,parents,properties,createdTime,modifiedTime,webViewLink,' +
  'capabilities(canEdit,canAddChildren,canShare),owners(displayName,me),permissions(id,type,role,displayName,emailAddress,domain,deleted)';
var MIME_FOLDER_ = 'application/vnd.google-apps.folder';
var MIME_SHEET_ = 'application/vnd.google-apps.spreadsheet';
var MIME_DOC_ = 'application/vnd.google-apps.document';
var MIME_JSON_ = 'application/json';
/** Google documents 5 MB as the most one simple or multipart upload may hold. */
var MAX_UPLOAD_BYTES_ = 5000000;

function driveFetch_(httpMethod, url, options) {
  var o = options || {};
  var params = {
    method: httpMethod,
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
  };
  if (o.contentType) {
    params.contentType = o.contentType;
    params.payload = o.payload;
  }
  // A repeated create could make two files, so only reads and updates are tried again.
  var tries = httpMethod === 'post' ? 1 : 3;
  for (var i = 1; ; i++) {
    var response = null;
    try {
      response = UrlFetchApp.fetch(url, params);
    } catch (e) {
      if (i >= tries) throw pmuError_('drive-unavailable', 'Google Drive did not answer. Check your connection and try again.');
    }
    if (response) {
      var status = response.getResponseCode();
      if (status >= 200 && status < 300) return response.getContentText('UTF-8');
      var body = response.getContentText('UTF-8') || '';
      var tooFast = status === 429 || (status === 403 && /rateLimitExceeded|userRateLimitExceeded/i.test(body));
      if (!(tooFast || status >= 500) || i >= tries) throw driveError_(status, tooFast, body);
    }
    Utilities.sleep(500 * Math.pow(2, i - 1));
  }
}

function driveError_(status, tooFast, body) {
  if (tooFast) return pmuError_('drive-busy', 'Google Drive is limiting requests right now. Wait a minute and try again.');
  if (status === 404) return pmuError_('not-found', 'Google Drive could not find that file, or this add-on has not been given access to it.');
  if (status === 401) return pmuError_('needs-permission', 'The add-on needs permission to work with its files. Close this panel, open the add-on again and allow access.');
  if (status === 403 && /storageQuotaExceeded/i.test(body)) return pmuError_('storage-full', 'Your Google Drive is full. Free some space and try again.');
  if (status === 403) return pmuError_('no-access', 'You do not have permission to do that in Google Drive.');
  if (status >= 500) return pmuError_('drive-unavailable', 'Google Drive is not responding properly. Try again in a few minutes.');
  return pmuError_('drive-refused', 'Google Drive refused the request (code ' + status + '). Nothing was marked complete.');
}

function query_(values) {
  return '?' + Object.keys(values).map(function (k) { return k + '=' + encodeURIComponent(values[k]); }).join('&');
}

function getFile_(id) {
  need_(isFileId_(id), 'file');
  return JSON.parse(driveFetch_('get', DRIVE_API_ + '/' + id + query_({ fields: FILE_FIELDS_, supportsAllDrives: true })));
}

/** getFile_, or null when the file is gone or this add-on cannot see it. The two look the same. */
function getFileOrNull_(id) {
  try {
    return getFile_(id);
  } catch (e) {
    if (e.pmuCode === 'not-found') return null;
    throw e;
  }
}

function readText_(id) {
  need_(isFileId_(id), 'file');
  return driveFetch_('get', DRIVE_API_ + '/' + id + query_({ alt: 'media', supportsAllDrives: true }));
}

/** Files this add-on can see that carry all of these public properties and are not in the trash. */
function findByProperties_(properties, extraQuery) {
  var q = Object.keys(properties).map(function (k) {
    return "properties has { key='" + quote_(k) + "' and value='" + quote_(properties[k]) + "' }";
  });
  q.push('trashed = false');
  if (extraQuery) q.push(extraQuery);
  return listFiles_(q.join(' and '));
}

function listFiles_(q) {
  var files = [], token = null;
  for (var page = 0; page < 20; page++) {
    var values = { q: q, pageSize: 100, orderBy: 'createdTime', fields: 'nextPageToken,files(' + FILE_FIELDS_ + ')' };
    if (token) values.pageToken = token;
    var result = JSON.parse(driveFetch_('get', DRIVE_API_ + query_(values)));
    files = files.concat(result.files || []);
    token = result.nextPageToken;
    if (!token) return files;
  }
  throw pmuError_('too-many-files', 'There are too many matching files in Google Drive to list safely.');
}

function quote_(v) { return String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

/**
 * Creates a file or folder that starts private, even when the school's default is to share new files
 * with everyone in the domain.
 * @param {Object} meta { name, mimeType, parents, properties }
 * @param {string=} text Contents, for JSON files.
 */
function createFile_(meta, text) {
  var values = { fields: FILE_FIELDS_, ignoreDefaultVisibility: true };
  if (text === undefined) {
    return JSON.parse(driveFetch_('post', DRIVE_API_ + query_(values), { contentType: MIME_JSON_, payload: utf8Bytes_(JSON.stringify(meta)) }));
  }
  var boundary = 'pmu' + randomHex_();
  var body = utf8Bytes_('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) +
    '\r\n--' + boundary + '\r\nContent-Type: ' + meta.mimeType + '\r\n\r\n' + text + '\r\n--' + boundary + '--');
  checkSize_(body);
  values.uploadType = 'multipart';
  return JSON.parse(driveFetch_('post', DRIVE_UPLOAD_ + query_(values), { contentType: 'multipart/related; boundary=' + boundary, payload: body }));
}

function updateText_(id, text) {
  var body = utf8Bytes_(text);
  checkSize_(body);
  driveFetch_('patch', DRIVE_UPLOAD_ + '/' + id + query_({ uploadType: 'media', fields: 'id', supportsAllDrives: true }), { contentType: MIME_JSON_, payload: body });
}

function updateMeta_(id, meta) {
  return JSON.parse(driveFetch_('patch', DRIVE_API_ + '/' + id + query_({ fields: FILE_FIELDS_, supportsAllDrives: true }), { contentType: MIME_JSON_, payload: utf8Bytes_(JSON.stringify(meta)) }));
}

function checkSize_(bytes) {
  if (bytes.length > MAX_UPLOAD_BYTES_) {
    throw pmuError_('project-too-large', 'This project has grown past the size the add-on can save safely. Your existing key is unchanged. Start a separate project for new files.');
  }
}

/**
 * Who can open a file. "private" is true only when Google confirms that the current user owns it
 * and nobody else has access. If Google does not say, the answer is not private.
 */
function sharingOf_(file) {
  var known = Array.isArray(file.permissions);
  var others = (file.permissions || []).filter(function (p) {
    return !p.deleted && !(p.type === 'user' && p.role === 'owner');
  }).map(function (p) {
    var who = p.type === 'anyone' ? 'Anyone with the link' : p.type === 'domain' ? 'Everyone at ' + (p.domain || 'the organization') : (p.displayName || p.emailAddress || 'Someone else');
    return { who: who, type: p.type, canEdit: ['writer', 'fileOrganizer', 'organizer'].indexOf(p.role) !== -1 };
  });
  return {
    known: known,
    ownedByMe: file.ownedByMe === true,
    isPrivate: known && file.ownedByMe === true && !file.driveId && file.shared !== true && others.length === 0,
    sharedWith: others
  };
}
