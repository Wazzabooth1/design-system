/* ds-api: app-to-app API keys for Warren's homelab apps (Booth design system).
   Synced from github.com/Wazzabooth1/design-system/server/ds-api.cjs by ds-sync. Never edit an app's copy:
   change the repo and run `ds-sync --all`. No dependencies (Node 18+ for fetch).

   Express:
     const dsApi = require('./ds-api.cjs')({ app, appId: 'mediafinder', name: 'Media finder', dataDir: DATA,
                                             isLoggedIn: req => !!(req.session && req.session.user) });
     // put this straight after `const app = express()` (before sessions and routes), then once sessions are set up:
     app.use(dsApi.late);   // answers /api/ds/* with the login session available
     ... and in the app's own auth middleware let keyed calls through:   if (req.dsKey) return next();
     dsApi.call('offsite', 'GET', '/api/status')   -> calls another app via a saved connection

   Keys:  Authorization: Bearer bk_...  (or X-Api-Key). Read-only keys may only GET. Keys can't reach
   /api/ds/* management; only a logged-in person can. Full spec: API.md in the design-system repo. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DS_API_VERSION = '1';
const PREFIX = 'bk_';
const KEY_RE = /^bk_([a-z0-9]{8})_([A-Za-z0-9_-]{20,})$/;
const READ = ['GET', 'HEAD', 'OPTIONS'];
const now = () => Math.floor(Date.now() / 1000);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const strip = r => { const { hash, ...o } = r; return o; };

module.exports = function dsApi({ app, appId, name, version, dataDir, store, isLoggedIn = () => true, mount = true }) {
  const file = store || path.join(dataDir, 'ds-api.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let db, mtime = null;
  const stamp = () => { try { return fs.statSync(file).mtimeMs; } catch (_) { return null; } };
  function load() {
    mtime = stamp();
    try { db = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) {
      if (e.code === 'ENOENT') db = {};
      else if (db) return;            // couldn't read it this time: keep what we had rather than lose every key
      else { try { fs.renameSync(file, `${file}.broken-${now()}`); } catch (_) {} db = {}; }
    }
    db.keys = db.keys || []; db.connections = db.connections || [];
  }
  load();
  const fresh = () => { if (stamp() !== mtime) load(); };  // picks up changes from another process or a script
  const touched = {};
  const save = () => { const t = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`; fs.writeFileSync(t, JSON.stringify(db, null, 1), { mode: 0o600 }); fs.renameSync(t, file); mtime = stamp(); };

  // ---------------------------------------------------------------- keys (inbound)
  const listKeys = () => { fresh(); return db.keys.map(strip); };
  function createKey({ name: n, scope = 'full', client_app = null, note = '' } = {}) { fresh();
    n = String(n || '').trim().slice(0, 80);
    if (!n) throw new Error('Enter a name for the key, usually the app that will use it');
    if (!['read', 'full'].includes(scope)) throw new Error('Access must be read or full');
    const id = crypto.randomBytes(4).toString('hex');
    const token = `${PREFIX}${id}_${crypto.randomBytes(30).toString('base64url')}`;
    const rec = { id, name: n, client_app: client_app || null, scope, note: String(note || '').slice(0, 200), hint: token.slice(-4),
      hash: sha(token), created: now(), last_used: null, last_ip: null, uses: 0, revoked: null };
    db.keys.push(rec); save();
    return { key: strip(rec), token };
  }
  function revokeKey(id, purge) { fresh();
    const rec = db.keys.find(k => k.id === id);
    if (!rec) return false;
    if (purge) db.keys = db.keys.filter(k => k !== rec); else if (!rec.revoked) rec.revoked = now();
    save(); return true;
  }
  function verify(token, method = 'GET', ip = null) { fresh();
    const m = KEY_RE.exec(token || '');
    if (!m) return [null, [401, "This isn't a valid API key"]];
    const rec = db.keys.find(k => k.id === m[1]);
    if (!rec) return [null, [401, 'API key not recognised']];
    const a = Buffer.from(rec.hash), b = Buffer.from(sha(token));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return [null, [401, 'API key not recognised']];
    if (rec.revoked) return [null, [401, 'This API key has been revoked']];
    if (rec.scope === 'read' && !READ.includes(String(method).toUpperCase())) return [null, [403, 'This API key is read only']];
    rec.uses = (rec.uses || 0) + 1;
    const t = now();
    if (t - (touched[rec.id] || 0) >= 60 || rec.last_ip !== ip) { rec.last_used = t; rec.last_ip = ip; touched[rec.id] = t; save(); }
    return [strip(rec), null];
  }
  function tokenFrom(headers) {
    const auth = String(headers.authorization || '');
    if (/^bearer /i.test(auth) && auth.slice(7).trim().startsWith(PREFIX)) return auth.slice(7).trim();
    const x = String(headers['x-api-key'] || '').trim();
    return x.startsWith(PREFIX) ? x : null;
  }

  // ---------------------------------------------------------------- connections (outbound)
  const listConnections = () => { fresh(); return db.connections.map(c => { const { key, ...o } = c; return { ...o, hint: String(key || '').slice(-4) }; }); };
  const conn = ref => (fresh(), db.connections.find(c => c.id === ref || c.app_id === ref));
  async function request(c, method, p, body, timeoutMs = 15000) {
    const headers = { Authorization: `Bearer ${c.key}`, 'X-DS-App': appId, Accept: 'application/json' };
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetch(c.url + p, { method: method.toUpperCase(), headers, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) { throw new Error(`Couldn't reach ${c.name} at ${c.url} (${e.cause?.code || e.name})`); }
    const text = await r.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    if (!r.ok) throw new Error(`${c.name} said ${r.status}: ${(data && data.error) || String(text).slice(0, 200)}`);
    return data;
  }
  function mark(id, ok, err, remote) { fresh();
    const c = db.connections.find(x => x.id === id); if (!c) return;
    c.last_check = now();
    if (ok) { c.last_ok = now(); c.last_error = null; if (remote) c.remote = { app: remote.app, name: remote.name, version: remote.version, scope: remote.scope }; }
    else c.last_error = err;
    save();
  }
  async function testConnection(ref) {
    const c = conn(ref); if (!c) throw new Error('No connection like that');
    try { const info = await request(c, 'GET', '/api/ds/info', null, 8000); mark(c.id, true, null, info); return { ok: true, info }; }
    catch (e) { mark(c.id, false, e.message); return { ok: false, error: e.message }; }
  }
  async function addConnection({ app_id, url, key, name: n } = {}) { fresh();
    app_id = String(app_id || '').trim(); url = String(url || '').trim().replace(/\/+$/, ''); key = String(key || '').trim();
    if (!app_id || !/^https?:\/\//.test(url)) throw new Error('Select the app and enter its address, such as http://192.168.1.140:3000');
    if (!KEY_RE.test(key)) throw new Error("Enter the bk_ key created in the other app, under Settings, API");
    db.connections = db.connections.filter(c => c.app_id !== app_id);
    const rec = { id: crypto.randomBytes(4).toString('hex'), app_id, name: n || app_id, url, key, added: now(), last_ok: null, last_error: null, last_check: null, remote: null };
    db.connections.push(rec); save();
    await testConnection(rec.id);
    return listConnections().find(c => c.id === rec.id);
  }
  function removeConnection(id) { fresh();
    const n = db.connections.length; db.connections = db.connections.filter(c => c.id !== id);
    if (db.connections.length !== n) { save(); return true; } return false;
  }
  async function call(ref, method, p, body, timeoutMs) {
    const c = conn(ref);
    if (!c) throw new Error(`${name || appId} isn't connected to ${ref} yet (Settings, API, Connect an app)`);
    return request(c, method, p, body, timeoutMs);
  }

  // ---------------------------------------------------------------- discovery
  function routes() {
    const out = [];
    const walk = (stack, prefix = '') => (stack || []).forEach(l => {
      if (l.route && l.route.path) {
        const ps = Array.isArray(l.route.path) ? l.route.path : [l.route.path];
        ps.filter(p => typeof p === 'string').forEach(p => {
          const full = prefix + p;
          if (full.startsWith('/api/') && !full.startsWith('/api/ds/') && !/login|logout/.test(full))
            Object.keys(l.route.methods).filter(m => m !== '_all').forEach(m => out.push({ method: m.toUpperCase(), path: full }));
        });
      } else if (l.name === 'router' && l.handle && l.handle.stack) walk(l.handle.stack, prefix);
    });
    const r = app && (app._router || app.router);
    if (r) walk(r.stack);
    return out;
  }
  const info = key => ({ app: appId, name: name || appId, version: version || null, ds_api: DS_API_VERSION,
    scope: key ? key.scope : 'session', caller: key ? key.name : null, endpoints: routes() });

  // ---------------------------------------------------------------- /api/ds/* router
  async function route(method, url, body, loggedIn, key) {
    method = method.toUpperCase();
    const [p, q = ''] = url.split('?');
    const parts = p.split('/').filter(Boolean).slice(2);
    if (parts.join('/') === 'info' && method === 'GET') return (key || loggedIn) ? [200, info(key)] : [401, { error: 'Send an API key or sign in' }];
    if (!loggedIn) return [401, { error: key ? "API keys can't manage API keys" : 'Sign in to manage API keys' }];
    body = body || {};
    try {
      if (parts.join('/') === 'keys' && method === 'GET') return [200, { keys: listKeys() }];
      if (parts.join('/') === 'keys' && method === 'POST') return [201, createKey(body)];
      if (parts.length === 2 && parts[0] === 'keys' && method === 'DELETE')
        return revokeKey(parts[1], body.purge || /(^|&)purge=1/.test(q)) ? [200, { ok: true }] : [404, { error: 'No key like that' }];
      if (parts.join('/') === 'connections' && method === 'GET') return [200, { connections: listConnections() }];
      if (parts.join('/') === 'connections' && method === 'POST') return [201, { connection: await addConnection(body) }];
      if (parts.length === 2 && parts[0] === 'connections' && method === 'DELETE')
        return removeConnection(parts[1]) ? [200, { ok: true }] : [404, { error: 'Not found' }];
      if (parts.length === 3 && parts[0] === 'connections' && parts[2] === 'test' && method === 'POST') return [200, await testConnection(parts[1])];
    } catch (e) { return [400, { error: e.message }]; }
    return [404, { error: 'Unknown /api/ds route' }];
  }

  // Only JSON bodies count, so a cross-site form post can't make keys (it can't send application/json).
  const readBody = req => !/json/.test(req.headers['content-type'] || '') ? Promise.resolve(null) : new Promise(res => {
    if (req._body || req.readableEnded) return res(req.body && typeof req.body === 'object' ? req.body : null);
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return res(null);
    let s = ''; req.on('data', c => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on('end', () => { try { res(s ? JSON.parse(s) : null); } catch (_) { res(null); } });
    req.on('error', () => res(null));
  });

  // Express middleware: verifies bk_ keys (sets req.dsKey) and serves /api/ds/*.
  async function middleware(req, res, next) {
    try {
      const ip = (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
      const token = tokenFrom(req.headers);
      let key = null;
      if (token) {
        const [k, err] = verify(token, req.method, ip);
        if (err) return res.status(err[0]).json({ error: err[1] });
        key = req.dsKey = k;
      }
      if (!(req.path || '').startsWith('/api/ds/')) return next();
      // session middleware usually runs after this one, so check login once it has
      const finish = async () => {
        const logged = key ? false : !!(await isLoggedIn(req));
        const [status, payload] = await route(req.method, req.originalUrl || req.url, await readBody(req), logged, key);
        res.removeHeader('Access-Control-Allow-Origin');
        res.status(status).json(payload);
      };
      req.dsFinish = finish; return next();  // answered by api.late, mounted after the app's session middleware
    } catch (e) { next(e); }
  }
  // Mounted after the app's session middleware (see installRoutes), answers /api/ds/* with the session available.
  function late(req, res, next) { if (req.dsFinish) return req.dsFinish().catch(next); next(); }

  const api = { middleware, late, verify, tokenFrom, route, call, listKeys, createKey, revokeKey, listConnections,
    addConnection, removeConnection, testConnection, info, DS_API_VERSION };
  if (app && mount) app.use(middleware);
  return api;
};
