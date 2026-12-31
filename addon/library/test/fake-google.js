/**
 * Stand-ins for the Google services the library uses. They imitate documented behavior; they do not
 * prove how Google really behaves. In particular the lock here works by construction.
 *
 * drive.file is imitated per user: a user's add-on sees only files it created or the user picked.
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

class FakeGoogle {
  constructor() {
    this.files = new Map();
    this.nextId = 1;
    this.clock = 0;
    this.lockHeld = false;
    this.scriptProps = new Map();
    this.userProps = new Map();
    this.fetches = 0;
    this.hook = null;           // hook(info) runs before each Drive request; may throw or return a response
    this.afterHook = null;      // runs after Drive has done the work, before the answer arrives
    this.domainSharesByDefault = false;
    this.requests = [];
  }

  /** What one user's copy of one add-on runs against. */
  session(user, addon) {
    const g = this;
    const store = (map) => ({
      getProperty: (k) => (map.has(k) ? map.get(k) : null),
      setProperty: (k, v) => { if (Buffer.byteLength(String(v)) > 9000) throw new Error('Argument too large'); map.set(k, String(v)); },
      setProperties: (o) => Object.keys(o).forEach((k) => map.set(k, String(o[k]))),
      deleteProperty: (k) => { map.delete(k); }
    });
    const key = user + '|' + addon;
    if (!g.userProps.has(key)) g.userProps.set(key, new Map());
    const context = {
      PropertiesService: { getUserProperties: () => store(g.userProps.get(key)), getScriptProperties: () => store(g.scriptProps) },
      LockService: {
        getScriptLock: () => {
          let mine = false;
          return {
            tryLock: () => { if (mine) return true; if (g.lockHeld && !g.lockBroken) return false; g.lockHeld = mine = true; return true; },
            releaseLock: () => { if (mine) { g.lockHeld = false; mine = false; } }
          };
        }
      },
      Utilities: FakeGoogle.utilities(),
      ScriptApp: { getOAuthToken: () => 'token-for-' + user },
      UrlFetchApp: { fetch: (url, params) => g.fetch(url, params, user) },
      console: { log() { throw new Error('logging is not allowed'); }, error() { throw new Error('logging is not allowed'); } },
      Logger: { log() { throw new Error('logging is not allowed'); } }
    };
    vm.createContext(context);
    const dir = path.join(__dirname, '..', 'src');
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.js')) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), context, { filename: f });
    const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    return {
      context,
      handle: (method, args, source) => copy(context.handle(method, copy(args), copy(source))),
      /** Like the panel: the value, or a thrown error with .code. */
      call(method, args, source) {
        const r = this.handle(method, args, source);
        if (r.ok) return r.value;
        throw Object.assign(new Error(r.error.message), { code: r.error.code, details: r.error.details });
      }
    };
  }

  static utilities() {
    return {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (a, text) => signed(crypto.createHash('sha256').update(String(text), 'utf8').digest()),
      getUuid: () => crypto.randomUUID(),
      sleep: () => {},
      newBlob: () => ({ setDataFromString(t) { this.b = Buffer.from(t, 'utf8'); return this; }, getBytes() { return signed(this.b); } })
    };
  }

  // ---------- Drive ----------

  fetch(url, params, user) {
    this.fetches++;
    const u = new URL(url);
    if (!url.startsWith('https://www.googleapis.com/drive/v3/') && !url.startsWith('https://www.googleapis.com/upload/drive/v3/')) throw new Error('Not on the allowlist: ' + url);
    if (url.length > 2048) throw new Error('URL too long');
    if (params.headers.Authorization !== 'Bearer token-for-' + user) throw new Error('bad token');
    const info = { n: this.fetches, method: params.method, path: u.pathname, user };
    this.requests.push(info);
    const answer = (code, body) => ({ getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (this.hook) { const r = this.hook(info); if (r) return answer(r.code, r.body || '{}'); }
    let result;
    try { result = this.route(u, params, user); } catch (e) { if (!e.status) throw e; result = [e.status, { error: { message: 'secret detail ' + e.message } }]; }
    if (this.afterHook) this.afterHook(info);
    return answer(result[0], result[1]);
  }

  route(u, params, user) {
    const q = u.searchParams;
    const id = (u.pathname.match(/\/files\/([^/]+)$/) || [])[1];
    const body = params.payload ? Buffer.from(params.payload.map((b) => b & 255)).toString('utf8') : null;
    if (params.method === 'get' && !id) return [200, { files: this.search(q.get('q'), user).map((f) => this.view(f, user)) }];
    if (params.method === 'get') {
      const f = this.need(id, user);
      if (q.get('alt') === 'media') return [200, f.content];
      return [200, this.view(f, user)];
    }
    if (params.method === 'post') {
      let meta, content = null;
      if (q.get('uploadType') === 'multipart') {
        const boundary = params.contentType.match(/boundary=(.+)$/)[1];
        const parts = body.split('--' + boundary);
        meta = JSON.parse(parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, ''));
        content = parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      } else meta = JSON.parse(body);
      for (const pid of meta.parents || []) if (this.role(this.need(pid, user), user) === 'reader') throw Object.assign(new Error('forbidden'), { status: 403 });
      return [200, this.view(this.add(meta, content, user, q.get('ignoreDefaultVisibility') === 'true'), user)];
    }
    if (params.method === 'patch') {
      const f = this.need(id, user);
      if (this.role(f, user) === 'reader') throw Object.assign(new Error('forbidden'), { status: 403 });
      if (u.pathname.startsWith('/upload/')) f.content = body;
      else {
        const m = JSON.parse(body);
        if (m.trashed !== undefined) { if (f.owner !== user) throw Object.assign(new Error('owner only'), { status: 403 }); f.trashed = m.trashed; }
        if (m.properties) Object.assign(f.properties, m.properties);
      }
      return [200, this.view(f, user)];
    }
    throw new Error('Not imitated: ' + params.method);
  }

  add(meta, content, user, ignoreDefault) {
    for (const [k, v] of Object.entries(meta.properties || {})) if (Buffer.byteLength(k + v) > 124) throw Object.assign(new Error('property too long'), { status: 400 });
    const f = {
      id: 'file_' + String(this.nextId++).padStart(8, '0'), name: meta.name, mimeType: meta.mimeType, parents: meta.parents || ['root-' + user],
      properties: Object.assign({}, meta.properties), content, owner: user, trashed: false, created: ++this.clock,
      shares: this.domainSharesByDefault && !ignoreDefault ? [{ id: 'd', type: 'domain', role: 'reader', domain: 'school.example' }] : [], seenBy: new Set([user])
    };
    this.files.set(f.id, f);
    return f;
  }

  sharesOf(f) {
    let out = f.shares.slice();
    for (const p of f.parents) if (this.files.has(p)) {
      const parent = this.files.get(p);
      out = out.concat(this.sharesOf(parent));
      if (parent.owner !== f.owner) out.push({ id: 'o', type: 'user', role: 'writer', emailAddress: parent.owner, displayName: parent.owner });
    }
    return out;
  }
  role(f, user) {
    if (f.owner === user) return 'owner';
    const s = this.sharesOf(f).filter((x) => x.type !== 'user' || x.emailAddress === user);
    return s.some((x) => x.role === 'writer') ? 'writer' : s.length ? 'reader' : null;
  }
  canSee(f, user) { return f && f.seenBy.has(user) && this.role(f, user) !== null; }
  need(id, user) {
    const f = this.files.get(id);
    if (!this.canSee(f, user)) throw Object.assign(new Error('not found'), { status: 404 });
    return f;
  }
  isTrashed(f) { return f.trashed || f.parents.some((p) => this.files.has(p) && this.isTrashed(this.files.get(p))); }
  view(f, user) {
    const role = this.role(f, user), shares = this.sharesOf(f), edit = role !== 'reader';
    const v = {
      id: f.id, name: f.name, mimeType: f.mimeType, trashed: this.isTrashed(f), ownedByMe: f.owner === user, shared: shares.length > 0, parents: f.parents,
      properties: Object.assign({}, f.properties), capabilities: { canEdit: edit, canAddChildren: edit, canShare: edit }, owners: [{ displayName: f.owner, me: f.owner === user }],
      createdTime: String(f.created), modifiedTime: '2026-01-01T00:00:00.000Z'
    };
    if (edit && !this.hidePermissions) v.permissions = [{ id: 'own', type: 'user', role: 'owner', displayName: f.owner, emailAddress: f.owner }].concat(shares);
    return v;
  }
  search(q, user) {
    const tests = q.split(' and ').reduce((a, x) => { if (/^value=/.test(x)) a[a.length - 1] += ' and ' + x; else a.push(x); return a; }, []).map((t) => {
      let m;
      if ((m = t.match(/^properties has \{ key='([^']*)' and value='([^']*)' \}$/))) return (f) => f.properties[m[1]] === m[2];
      if (t === 'trashed = false') return (f) => !this.isTrashed(f);
      if (t === "'me' in owners") return (f) => f.owner === user;
      if ((m = t.match(/^'([^']*)' in parents$/))) return (f) => f.parents.includes(m[1]);
      if ((m = t.match(/^name = '([^']*)'$/))) return (f) => f.name === m[1];
      throw new Error('Search not imitated: ' + t);
    });
    return [...this.files.values()].filter((f) => this.canSee(f, user) && tests.every((x) => x(f)));
  }

  // ---------- What a person does in Google Drive ----------
  share(id, email, role) { this.files.get(id).shares.push({ id: email, type: 'user', role: role || 'writer', emailAddress: email, displayName: email }); }
  pick(id, user) { const f = this.files.get(id); if (this.role(f, user) === null) throw new Error('cannot pick'); f.seenBy.add(user); }
  byType(type) { return [...this.files.values()].filter((f) => f.properties.pmuType === type); }
}

module.exports = { FakeGoogle };
