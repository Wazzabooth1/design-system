# App-to-app API

Every homelab app has an API other apps can call, protected by keys that Warren makes and revokes in that app's **Settings → API**. This is part of the design system: new apps get it from day one, and it's on the checklist in DESIGN-SPEC.md.

> **For Claude:** every app you build or change must have this. Use the libraries in `server/`, never roll your own key handling, and never edit an app's copy of the library (ds-sync replaces it nightly).

## How it works

- **Keys (inbound).** App B makes a key for App A in B's Settings → API → *New key*. The key is shown once; B stores only a SHA-256 hash, the name, access level, when it was last used and from which IP.
- **Connections (outbound).** In App A's Settings → API → *Connect an app*, pick B, check its address and paste the key. A tests it straight away (`GET /api/ds/info`) and shows Connected / Failing.
- **Revoke** in B cuts A off on the next request. Revoked keys stay listed (greyed) until deleted.
- **Access:** `full` (any method) or `read` (GET/HEAD only).
- Keys look like `bk_<8 hex id>_<secret>`. Only `bk_` tokens are handled by the library; an app's older tokens (e.g. BookHound's service token, Offsite's HA key) keep working alongside.
- Keys can never reach `/api/ds/*` management. Only a logged-in person can make, revoke or connect.
- Store: `<app data dir>/ds-api.json`, mode 600. Include it in the app's backups like any other data.

## Calling an app

```bash
curl -H "Authorization: Bearer bk_…" http://192.168.1.140:3000/api/ds/info   # or X-Api-Key: bk_…
```

`/api/ds/info` returns the app's id, name, version, your access level and a list of its `/api/*` endpoints, so another app (or Claude) can see what it offers. Any other `/api/*` route accepts the key exactly as if Warren were logged in, subject to read-only.

From code, use the saved connection rather than storing keys yourself:

```python
dsapi.call("mediafinder", "GET", "/api/requests")          # Python
```
```js
await dsApi.call('offsite', 'GET', '/api/status');          // Node
```

## Endpoints every app serves

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/api/ds/info` | key or login | App id, name, version, caller, access, endpoint list |
| GET/POST | `/api/ds/keys` | login | List / make keys (`{name, scope, client_app}`; POST returns the token once) |
| DELETE | `/api/ds/keys/<id>` | login | Revoke (`?purge=1` deletes a revoked key) |
| GET/POST | `/api/ds/connections` | login | List / add outbound connections (`{app_id, name, url, key}`) |
| DELETE | `/api/ds/connections/<id>` | login | Remove |
| POST | `/api/ds/connections/<id>/test` | login | Check it answers |

## Adding it to an app

1. Copy the library into the app's code folder (ds-sync keeps it current from then on):
   - Python: `server/ds_api.py` next to the app's main module (stdlib only)
   - Node: `server/ds-api.cjs` next to `server.js` (Node 18+, no dependencies)
2. Wire it in:
   - **FastAPI**: (plain ASGI middleware, safe with streaming/SSE/websockets) `dsapi = DsApi('<app-id>', DATA_DIR, name='<App name>')`. At the **end** of the module call `dsapi.install_fastapi(app, is_logged_in=<fn(request) -> bool>)`, so its middleware runs before the app's login check. In the app's own login check, allow `dsapi.keyed(request)`.
   - **Express**: `const dsApi = require('./ds-api.cjs')({ app, appId, name, dataDir, isLoggedIn: req => … })` straight after `express()`; `app.use(dsApi.late)` after the session middleware; in the app's auth middleware allow `req.dsKey`.
   - **http.server**: call `dsapi.handle_raw(...)` first thing in each handler; see the docstring.
3. Settings page: `<section data-ds-api></section>` and `<script src="…/ds/js/ds-api.js" defer></script>` after `ds.js`. Single-page apps just include the section in the Settings markup; it mounts itself when it appears.
4. Give the app an `api` address (LAN, `http://192.168.1.<vmid>:<port>`) in `apps.json`. That's what *Connect an app* fills in.
5. Test on the app's host: `python3 /opt/.design-system/tools/ds-api-selftest.py http://localhost:<port> <data dir>/ds-api.json /api/<some GET>` (all PASS), and open Settings → API.

## Security notes

- Only a SHA-256 of each key is stored; the key itself is shown once.
- `/api/ds/*` answers never carry CORS headers and only read JSON bodies, so another web page can't make or read keys through your browser.
- Apps with no login of their own (TubeYard, Wall Player, Display Studio, Wine Tracker, Speedcheck) let anyone on the LAN manage their keys, same as the rest of those apps. Giving them a login fixes both.
