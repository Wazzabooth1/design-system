/* Single sign-on (Authentik) for a homelab Express app. Sits next to the app's own password login, which stays as the
   fallback. Uses a public client with PKCE, so there's no secret to store in the app.

     require('./ds-sso.cjs')({ app, clientId: 'warrdash', origins: ['http://192.168.1.100:3000'],
       loginPage: '/login.html', signIn: (req, res) => { ...set the app's session cookie... } });

   origins: every address the app is opened at; the one matching the Host header is used, else the first.
   Mount it where signed-out visitors can reach it. Adds:
     GET /api/auth/sso?next=/path     off to Authentik (back to the password page if Authentik is down)
     GET /api/auth/sso/callback       checks the answer, calls signIn, goes to next
   The Authentik app is made by setup-apps.py in the authentik repo; its redirect address is <origin>/api/auth/sso/callback. */
'use strict';
const crypto = require('crypto');

module.exports = function sso({ app, clientId, origin, origins = [origin], signIn, loginPage = '/login.html', base = '/api/auth/sso',
  issuer = 'https://auth.wbooth.co.uk', group = 'homelab-admins' }) {
  const COOKIE = 'ds_sso', O = issuer + '/application/o';
  const redirectUri = req => (origins.find(o => new URL(o).host === req.headers.host) || origins[0]) + base + '/callback';
  const b64 = b => b.toString('base64url');
  const safeNext = n => (typeof n === 'string' && /^\/(?![/\\])/.test(n) && !/[\r\n]/.test(n) ? n : '/');
  const ask = (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(6000) });
  const back = (res, why, next) => res.redirect(302, `${loginPage}?sso=${why}&next=${encodeURIComponent(next || '/')}`);
  const clear = `${COOKIE}=; Path=${base}; Max-Age=0; HttpOnly; SameSite=Lax`;

  app.get(base, async (req, res) => {
    const next = safeNext(req.query.next);
    res.setHeader('Cache-Control', 'no-store');
    try {
      const up = await ask(`${O}/${clientId}/.well-known/openid-configuration`);
      if (!up.ok) throw new Error('Authentik answered ' + up.status);
    } catch (e) { console.error('sso:', e.message); return back(res, 'down', next); }
    const state = b64(crypto.randomBytes(24)), verifier = b64(crypto.randomBytes(48));
    const jar = b64(Buffer.from(JSON.stringify({ state, verifier, next })));
    res.setHeader('Set-Cookie', `${COOKIE}=${jar}; Path=${base}; Max-Age=600; HttpOnly; SameSite=Lax`);
    res.redirect(302, `${O}/authorize/?` + new URLSearchParams({ response_type: 'code', client_id: clientId,
      redirect_uri: redirectUri(req), scope: 'openid email profile', state, code_challenge_method: 'S256',
      code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()) }));
  });

  app.get(base + '/callback', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let saved = {};
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`).exec(req.headers.cookie || '');
    try { saved = JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch (_) {}
    const next = safeNext(saved.next), { code, state } = req.query;
    if (!saved.state || typeof code !== 'string' || state !== saved.state) { res.setHeader('Set-Cookie', clear); return back(res, 'failed', next); }
    try {
      const t = await ask(`${O}/token/`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(req), client_id: clientId, code_verifier: saved.verifier }) });
      if (!t.ok) throw new Error('token ' + t.status);
      const u = await ask(`${O}/userinfo/`, { headers: { Authorization: 'Bearer ' + (await t.json()).access_token } });
      if (!u.ok) throw new Error('userinfo ' + u.status);
      const user = await u.json();
      if (!Array.isArray(user.groups) || !user.groups.includes(group)) { res.setHeader('Set-Cookie', clear); return back(res, 'denied', next); }
      signIn(req, res, user);
      res.append('Set-Cookie', clear);
      res.redirect(302, next);
    } catch (e) { console.error('sso:', e.message); res.setHeader('Set-Cookie', clear); back(res, 'failed', next); }
  });
};
