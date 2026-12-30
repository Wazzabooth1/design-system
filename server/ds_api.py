"""ds_api: app-to-app API keys for Warren's homelab apps (Booth design system).

Synced from github.com/Wazzabooth1/design-system/server/ds_api.py by ds-sync. Never edit an app's copy:
change the repo and run `ds-sync --all`. Standard library only, so it drops into any app.

What it gives every app (see API.md in the design-system repo):
  * Keys other apps use to call this one:  Authorization: Bearer bk_...   (or X-Api-Key: bk_...)
    Read-only keys may only GET. Keys never reach /api/ds/* (only a logged-in person manages keys).
  * Connections: keys this app holds for calling other apps, plus api.call('mediafinder', 'GET', '/api/...').
  * /api/ds/* endpoints the shared settings section (ds/js/ds-api.js) talks to.

FastAPI / Starlette:
    from ds_api import DsApi
    dsapi = DsApi('offsite', DATA_DIR, name='Offsite')
    ...  # at the END of the file, after the app's own middleware, so this one runs first:
    dsapi.install_fastapi(app, is_logged_in=lambda req: session_ok(req.cookies.get('offsite_session', '')))
  and in the app's own login check, let keyed calls through:   if dsapi.keyed(request): allow

Plain http.server:
    r = dsapi.handle_raw(self.command, self.path, headers=self.headers, body=..., logged_in=..., ip=...)
    if r: status, payload = r -> send JSON and stop. Otherwise dsapi.keyed_raw() is the caller's key (or None):
    let it past the app's own login check.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.request

DS_API_VERSION = "1"
PREFIX = "bk_"
READ_METHODS = ("GET", "HEAD", "OPTIONS")
_KEY_RE = re.compile(r"^bk_([a-z0-9]{8})_([A-Za-z0-9_-]{20,})$")
_TOUCH_EVERY = 60  # seconds between saving "last used" for the same key


def _now() -> int:
    return int(time.time())


class DsApi:
    def __init__(self, app_id: str, data_dir: str, name: str | None = None, version: str | None = None,
                 store: str | None = None, endpoints: list | None = None):
        self.app_id = app_id
        self.name = name or app_id
        self.version = version
        self.path = store or os.path.join(data_dir, "ds-api.json")
        self._lock = threading.Lock()
        self._touched: dict[str, int] = {}
        self._local = threading.local()  # per-request key for http.server apps (see handle_raw)
        self._routes = lambda: list(endpoints or [])  # FastAPI fills this in itself; others can pass a list
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        self._mtime = None
        self._db = self._load()

    # ------------------------------------------------------------------ storage
    def _load(self) -> dict:
        try:
            self._mtime = os.stat(self.path).st_mtime_ns
        except FileNotFoundError:
            self._mtime = None
        db = None
        for attempt in range(3):
            try:
                with open(self.path) as f:
                    db = json.load(f)
                break
            except FileNotFoundError:
                db = {}
                break
            except Exception:  # noqa: BLE001
                if attempt < 2:
                    time.sleep(0.2)  # mid-write by another process: try again
                elif getattr(self, "_db", None) is not None:
                    return self._db  # keep what we had rather than lose every key
                else:
                    os.replace(self.path, self.path + ".broken-%d" % _now())
                    db = {}
        db.setdefault("keys", [])
        db.setdefault("connections", [])
        return db

    def _save(self) -> None:
        tmp = "%s.%d.%s.tmp" % (self.path, os.getpid(), secrets.token_hex(3))  # unique: several processes may save
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self._db, f, indent=1)
        os.replace(tmp, self.path)
        self._mtime = os.stat(self.path).st_mtime_ns

    def _fresh(self) -> None:
        """Pick up changes made by another process (several workers, or a script). Call with the lock held."""
        try:
            m = os.stat(self.path).st_mtime_ns
        except FileNotFoundError:
            m = None
        if m != self._mtime:
            self._db = self._load()

    # ------------------------------------------------------------------ keys (inbound)
    @staticmethod
    def _hash(secret: str) -> str:
        return hashlib.sha256(secret.encode()).hexdigest()

    def list_keys(self) -> list[dict]:
        with self._lock:
            self._fresh()
            return [{k: v for k, v in rec.items() if k != "hash"} for rec in self._db["keys"]]

    def create_key(self, name: str, scope: str = "full", client_app: str | None = None,
                   note: str = "") -> tuple[dict, str]:
        name = (name or "").strip()[:80]
        if not name:
            raise ValueError("Enter a name for the key, usually the app that will use it")
        if scope not in ("read", "full"):
            raise ValueError("Access must be read or full")
        kid = secrets.token_hex(4)
        token = f"{PREFIX}{kid}_{secrets.token_urlsafe(30)}"
        rec = {"id": kid, "name": name, "client_app": (client_app or None), "scope": scope,
               "note": (note or "")[:200], "hint": token[-4:], "hash": self._hash(token),
               "created": _now(), "last_used": None, "last_ip": None, "uses": 0, "revoked": None}
        with self._lock:
            self._fresh()
            self._db["keys"].append(rec)
            self._save()
        return {k: v for k, v in rec.items() if k != "hash"}, token

    def revoke_key(self, kid: str, purge: bool = False) -> bool:
        with self._lock:
            self._fresh()
            for rec in self._db["keys"]:
                if rec["id"] == kid:
                    if purge:
                        self._db["keys"].remove(rec)
                    elif not rec["revoked"]:
                        rec["revoked"] = _now()
                    self._save()
                    return True
        return False

    def verify(self, token: str | None, method: str = "GET", ip: str | None = None):
        """Returns (key record, None) if allowed, else (None, (status, message))."""
        m = _KEY_RE.match(token or "")
        if not m:
            return None, (401, "This isn't a valid API key")
        with self._lock:
            self._fresh()
            rec = next((r for r in self._db["keys"] if r["id"] == m.group(1)), None)
            if not rec or not hmac.compare_digest(rec["hash"], self._hash(token)):
                return None, (401, "API key not recognised")
            if rec["revoked"]:
                return None, (401, "This API key has been revoked")
            if rec["scope"] == "read" and method.upper() not in READ_METHODS:
                return None, (403, "This API key is read only")
            rec["uses"] = rec.get("uses", 0) + 1
            now = _now()
            if now - self._touched.get(rec["id"], 0) >= _TOUCH_EVERY or rec.get("last_ip") != ip:
                rec["last_used"], rec["last_ip"] = now, ip
                self._touched[rec["id"]] = now
                self._save()
            return {k: v for k, v in rec.items() if k != "hash"}, None

    @staticmethod
    def token_from(headers) -> str | None:
        """The bk_ key in a request's headers, or None (other bearer tokens are left to the app)."""
        get = headers.get
        auth = get("authorization") or get("Authorization") or ""
        if auth.lower().startswith("bearer ") and auth[7:].strip().startswith(PREFIX):
            return auth[7:].strip()
        x = (get("x-api-key") or get("X-Api-Key") or "").strip()
        return x if x.startswith(PREFIX) else None

    # ------------------------------------------------------------------ connections (outbound)
    def list_connections(self, reveal: bool = False) -> list[dict]:
        with self._lock:
            self._fresh()
            out = []
            for c in self._db["connections"]:
                c = dict(c)
                if not reveal:
                    c["hint"] = (c.pop("key", "") or "")[-4:]
                out.append(c)
            return out

    def add_connection(self, app_id: str, url: str, key: str, name: str | None = None) -> dict:
        app_id, url, key = (app_id or "").strip(), (url or "").strip().rstrip("/"), (key or "").strip()
        if not app_id or not re.match(r"^https?://", url):
            raise ValueError("Select the app and enter its address, such as http://192.168.1.140:3000")
        if not _KEY_RE.match(key):
            raise ValueError("Enter the bk_ key created in the other app, under Settings, API")
        with self._lock:
            self._fresh()
            self._db["connections"] = [c for c in self._db["connections"] if c["app_id"] != app_id]
            rec = {"id": secrets.token_hex(4), "app_id": app_id, "name": name or app_id, "url": url, "key": key,
                   "added": _now(), "last_ok": None, "last_error": None, "last_check": None, "remote": None}
            self._db["connections"].append(rec)
            self._save()
        self.test_connection(rec["id"])
        return next(c for c in self.list_connections() if c["id"] == rec["id"])

    def remove_connection(self, cid: str) -> bool:
        with self._lock:
            self._fresh()
            n = len(self._db["connections"])
            self._db["connections"] = [c for c in self._db["connections"] if c["id"] != cid]
            if len(self._db["connections"]) != n:
                self._save()
                return True
        return False

    def _conn(self, ref: str) -> dict | None:
        with self._lock:
            self._fresh()
            return next((dict(c) for c in self._db["connections"] if ref in (c["id"], c["app_id"])), None)

    def _mark(self, cid: str, ok: bool, err: str | None = None, remote: dict | None = None) -> None:
        with self._lock:
            self._fresh()
            for c in self._db["connections"]:
                if c["id"] == cid:
                    c["last_check"] = _now()
                    if ok:
                        c["last_ok"], c["last_error"] = _now(), None
                        if remote:
                            c["remote"] = {k: remote.get(k) for k in ("app", "name", "version", "scope")}
                    else:
                        c["last_error"] = err
                    self._save()

    def test_connection(self, ref: str) -> dict:
        c = self._conn(ref)
        if not c:
            raise KeyError("No connection like that")
        try:
            info = self._request(c, "GET", "/api/ds/info", None, 8)
            self._mark(c["id"], True, remote=info)
            return {"ok": True, "info": info}
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            self._mark(c["id"], False, msg)
            return {"ok": False, "error": msg}

    def _request(self, c: dict, method: str, path: str, body, timeout: float):
        data = None
        headers = {"Authorization": "Bearer " + c["key"], "X-DS-App": self.app_id, "Accept": "application/json"}
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(c["url"] + path, data=data, method=method.upper(), headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
        except urllib.error.HTTPError as e:
            detail = e.read()[:300].decode(errors="replace")
            try:
                detail = json.loads(detail).get("error") or detail
            except Exception:  # noqa: BLE001
                pass
            raise RuntimeError(f"{c['name']} said {e.code}: {detail}") from None
        except urllib.error.URLError as e:
            raise RuntimeError(f"Couldn't reach {c['name']} at {c['url']} ({e.reason})") from None
        try:
            return json.loads(raw or b"null")
        except ValueError:
            return raw.decode(errors="replace")

    def call(self, app_id: str, method: str, path: str, body=None, timeout: float = 15):
        """Call another app through a saved connection: dsapi.call('mediafinder', 'GET', '/api/requests')."""
        c = self._conn(app_id)
        if not c:
            raise KeyError(f"{self.name} isn't connected to {app_id} yet (Settings, API, Connect an app)")
        return self._request(c, method, path, body, timeout)

    # ------------------------------------------------------------------ /api/ds/* router
    def info(self, key: dict | None) -> dict:
        return {"app": self.app_id, "name": self.name, "version": self.version, "ds_api": DS_API_VERSION,
                "scope": key["scope"] if key else "session", "caller": key["name"] if key else None,
                "endpoints": self._routes()}

    def route(self, method: str, path: str, body: dict | None, logged_in: bool, key: dict | None):
        """Handles /api/ds/*. Returns (status, payload)."""
        method = method.upper()
        parts = [p for p in path.split("?")[0].split("/") if p][2:]  # after api/ds
        if parts == ["info"] and method == "GET":
            return (200, self.info(key)) if (key or logged_in) else (401, {"error": "Send an API key or sign in"})
        if not logged_in:
            return 401, {"error": "Sign in to manage API keys" if not key else "API keys can't manage API keys"}
        body = body or {}
        try:
            if parts == ["keys"]:
                if method == "GET":
                    return 200, {"keys": self.list_keys()}
                if method == "POST":
                    rec, token = self.create_key(body.get("name"), body.get("scope", "full"),
                                                 body.get("client_app"), body.get("note", ""))
                    return 201, {"key": rec, "token": token}
            if len(parts) == 2 and parts[0] == "keys" and method == "DELETE":
                ok = self.revoke_key(parts[1], purge=bool(body.get("purge")) or "purge=1" in path)
                return (200, {"ok": True}) if ok else (404, {"error": "No key like that"})
            if parts == ["connections"]:
                if method == "GET":
                    return 200, {"connections": self.list_connections()}
                if method == "POST":
                    return 201, {"connection": self.add_connection(body.get("app_id"), body.get("url"),
                                                                   body.get("key"), body.get("name"))}
            if len(parts) == 2 and parts[0] == "connections" and method == "DELETE":
                return (200, {"ok": True}) if self.remove_connection(parts[1]) else (404, {"error": "Not found"})
            if len(parts) == 3 and parts[0] == "connections" and parts[2] == "test" and method == "POST":
                return 200, self.test_connection(parts[1])
        except (ValueError, KeyError) as e:
            return 400, {"error": str(e).strip("'\"")}
        return 404, {"error": "Unknown /api/ds route"}

    # ------------------------------------------------------------------ plain http.server helper
    def handle_raw(self, method: str, path: str, headers, body: bytes | None, logged_in: bool, ip: str | None):
        """For http.server apps. Call first thing in do_GET/do_POST/do_DELETE.
        Returns None to carry on (dsapi.keyed_raw() then gives the verified key, if any), or (status, payload)
        to send as JSON. Safe with ThreadingHTTPServer."""
        self._local.key = None
        token = self.token_from(headers)
        key = None
        if token:
            key, err = self.verify(token, method, ip)
            if err:
                return err[0], {"error": err[1]}
            self._local.key = key
        if path.split("?")[0].startswith("/api/ds/"):
            parsed = None
            if body and "json" in (headers.get("Content-Type") or headers.get("content-type") or ""):  # CSRF: needs a JSON body
                try:
                    parsed = json.loads(body)
                except ValueError:
                    parsed = None
            return self.route(method, path, parsed, logged_in and not key, key)
        return None

    def keyed_raw(self) -> dict | None:
        """The verified API key of the request this thread is handling (after handle_raw), or None."""
        return getattr(self._local, "key", None)

    # ------------------------------------------------------------------ FastAPI / Starlette
    def install_fastapi(self, app, is_logged_in=lambda req: True) -> None:
        """Call at the end of the app module, after its own middleware, so this runs first.
        Plain ASGI (not BaseHTTPMiddleware), so streaming responses, SSE and websockets are untouched:
        a request without a bk_ key that isn't for /api/ds/* goes straight through.
        /api/ds/* answers never carry CORS headers, so other web pages can't read keys from them."""
        import inspect

        from starlette.concurrency import run_in_threadpool
        from starlette.requests import Request
        from starlette.responses import JSONResponse

        ds = self

        def routes():
            out = []
            for r in getattr(app, "routes", []):
                p = getattr(r, "path", "")
                if p.startswith("/api/") and not p.startswith("/api/ds/") and "login" not in p and "logout" not in p:
                    for m in sorted(getattr(r, "methods", None) or []):
                        if m != "HEAD":
                            out.append({"method": m, "path": p})
            return out
        self._routes = routes

        class DsApiMiddleware:
            def __init__(self, app, *args, **kwargs):  # older Starlette passes app= by keyword
                self.inner = app

            async def __call__(self, scope, receive, send):
                if scope["type"] != "http":
                    return await self.inner(scope, receive, send)
                path = scope.get("path", "")
                headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
                token = ds.token_from(headers)
                if not token and not path.startswith("/api/ds/"):
                    return await self.inner(scope, receive, send)
                method = scope.get("method", "GET")
                ip = (scope.get("client") or [None])[0]
                key = None
                if token:
                    key, err = await run_in_threadpool(ds.verify, token, method, ip)
                    if err:
                        return await JSONResponse({"error": err[1]}, status_code=err[0])(scope, receive, send)
                    scope["ds_api_key"] = key
                if not path.startswith("/api/ds/"):
                    return await self.inner(scope, receive, send)
                request = Request(scope, receive)
                body = None
                if method in ("POST", "PUT", "DELETE", "PATCH") and "json" in headers.get("content-type", ""):
                    raw = await request.body()  # only JSON bodies count: a cross-site form can't send one
                    try:
                        body = json.loads(raw) if raw else None
                    except ValueError:
                        body = None
                logged = False
                if not key:
                    logged = is_logged_in(request)
                    if inspect.isawaitable(logged):
                        logged = await logged
                qs = scope.get("query_string", b"").decode()
                status, payload = await run_in_threadpool(ds.route, method, path + ("?" + qs if qs else ""),
                                                          body, bool(logged), key)
                return await JSONResponse(payload, status_code=status)(scope, receive, send)

        app.add_middleware(DsApiMiddleware)

    @staticmethod
    def keyed(request) -> dict | None:
        """The verified API key for this request (FastAPI), or None. Use it in the app's own login check."""
        return getattr(request, "scope", {}).get("ds_api_key")
