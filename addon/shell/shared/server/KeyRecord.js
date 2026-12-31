/**
 * The key record kept in an original: which project and key version go with each masked copy.
 * It is a pointer. It never holds a key, encrypted or not.
 *
 * Model: { projects: [{ projectId, label, active, outputs: [{ keyVersion, url, made }] }] }
 *
 * A tab or page counts as a key record only if writing out what was read gives back exactly the same
 * text. Anything extra, missing or edited makes it "not recognized", and the user is asked.
 */
var KeyRecord = (function () {
  var TITLE = 'PII masking - key record';
  var NOTE = 'This record says which project key goes with each masked copy of this file. It does not hold the key. Please do not edit it.';
  var COLUMNS = ['Project', 'Project ID', 'Active', 'Key version', 'Masked copy', 'Made on'];
  var URL_RE = /^https:\/\/docs\.google\.com\/(spreadsheets|document)\/d\/[A-Za-z0-9_-]{10,200}\/edit$/;

  /** A project name that a sheet cell or a paragraph will keep exactly as written. */
  function cleanLabel(label) {
    return String(label).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ue000-\uf8ff]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s=+\-@']+/, '').trim() || 'Project';
  }

  function isValid(r) {
    if (!r || !Array.isArray(r.projects) || !r.projects.length) return false;
    var ids = {};
    var ok = r.projects.every(function (p) {
      if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(p.projectId) || ids[p.projectId] || cleanLabel(p.label) !== p.label || typeof p.active !== 'boolean' || !p.outputs.length) return false;
      ids[p.projectId] = true;
      return p.outputs.every(function (o) {
        return typeof o.keyVersion === 'number' && o.keyVersion >= 1 && Math.floor(o.keyVersion) === o.keyVersion && URL_RE.test(o.url) && /^\d{4}-\d{2}-\d{2}$/.test(o.made);
      });
    });
    return ok && r.projects.filter(function (p) { return p.active; }).length <= 1;
  }

  function checkCode(r) {
    var plain = r.projects.map(function (p) {
      return [p.projectId, p.label, p.active, p.outputs.map(function (o) { return [o.keyVersion, o.url, o.made]; })];
    });
    return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(plain), Utilities.Charset.UTF_8)
      .slice(0, 8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  }

  /** Rows of text for a key tab, one row per masked copy. */
  function toRows(r) {
    var rows = [[TITLE, '', '', '', '', ''], [NOTE, '', '', '', '', ''], ['Format 1', 'Check code', checkCode(r), '', '', ''], COLUMNS.slice()];
    r.projects.forEach(function (p) {
      p.outputs.forEach(function (o) { rows.push([p.label, p.projectId, p.active ? 'Yes' : 'No', String(o.keyVersion), o.url, o.made]); });
    });
    return rows;
  }

  /** The record, or null when the rows are anything other than exactly one key record. */
  function fromRows(rows) {
    if (rows.length < 5 || rows[0].length !== COLUMNS.length) return null;
    var projects = [], byId = {};
    rows.slice(4).forEach(function (row) {
      var p = byId[row[1]];
      if (!p) {
        p = byId[row[1]] = { projectId: row[1], label: row[0], active: row[2] === 'Yes', outputs: [] };
        projects.push(p);
      }
      p.outputs.push({ keyVersion: /^[1-9]\d{0,8}$/.test(row[3]) ? Number(row[3]) : 0, url: row[4], made: row[5] });
    });
    var r = { projects: projects };
    return isValid(r) && JSON.stringify(toRows(r)) === JSON.stringify(rows) ? r : null;
  }

  /** Paragraphs of text for a key page. Labels cannot hold a tab character, so it separates the fields. */
  function toLines(r) {
    return toRows(r).map(function (row, i) { return i < 2 ? row[0] : row.filter(function (c) { return c !== ''; }).join('\t'); });
  }

  function fromLines(lines) {
    var rows = lines.map(function (line, i) {
      var row = i < 2 ? [line] : line.split('\t');
      while (row.length < COLUMNS.length) row.push('');
      return row;
    });
    var r = rows.length && rows.every(function (row) { return row.length === COLUMNS.length; }) ? fromRows(rows) : null;
    return r && JSON.stringify(toLines(r)) === JSON.stringify(lines) ? r : null;
  }

  function copy(r) { return JSON.parse(JSON.stringify(r)); }

  /** Adds one masked copy and makes its project the active one. Other projects' entries stay. */
  function addOutput(record, a) {
    var r = copy(record);
    var project = r.projects.filter(function (p) { return p.projectId === a.projectId; })[0];
    if (!project) {
      project = { projectId: a.projectId, label: cleanLabel(a.label), active: true, outputs: [] };
      r.projects.push(project);
    }
    r.projects.forEach(function (p) { p.active = p === project; });
    // Adding the same copy twice happens when a run is resumed, and must not make two entries.
    if (!project.outputs.some(function (o) { return o.url === a.url; })) {
      project.outputs.push({ keyVersion: a.keyVersion, url: a.url, made: new Date().toISOString().slice(0, 10) });
    }
    if (!isValid(r)) throw hostError_('bad-request', 'The details for the key record are not valid, so it was not changed.');
    return r;
  }

  /** Removes one abandoned masked copy from its own project only. */
  function removeOutput(record, a) {
    var r = copy(record);
    r.projects = r.projects.filter(function (p) {
      if (p.projectId === a.projectId) p.outputs = p.outputs.filter(function (o) { return o.url !== a.url; });
      return p.outputs.length > 0;
    });
    return r;
  }

  function looksSimilar(name) { return /key\s*(record|tab|page)|pii\s*mask/i.test(String(name)); }

  return {
    TITLE: TITLE, isValid: isValid, checkCode: checkCode, toRows: toRows, fromRows: fromRows, toLines: toLines, fromLines: fromLines,
    addOutput: addOutput, removeOutput: removeOutput, cleanLabel: cleanLabel, looksSimilar: looksSimilar
  };
})();
