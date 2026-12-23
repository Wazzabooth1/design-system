"""ds_sso: single sign-on (Authentik) for a homelab Python app. Same thing as ds-sso.cjs, standard library only.

Sits next to the app's own password login, which stays as the fallback. Public client with PKCE, so no secret in the app.

    sso = DsSso('tubeyard', ['http://192.168.1.131:8945'], cookies=lambda https: [login.new_cookie()])
    FastAPI:      sso.install_fastapi(app)      # LAST, so it runs before the app's login check
    http.server:  r = sso.handle(method, self.path, self.headers) -> None to carry on, else (status, [(k, v)], body)

origins: every address the app is opened at; the one matching the Host header is used, else the first.
cookies(https): the Set-Cookie value(s) that sign Warren in to this app.
Opening the app (typed, bookmark, link from elsewhere) always goes back through Authentik, which asks for the passkey.
Moving around inside the app, refreshing, and the 20 seconds after signing in don't count. shared=True (apps other people
use with the password) does that only for browsers that signed in with a passkey.
Adds GET /api/auth/sso?next=/path (back to the password page if Authentik is down) and /api/auth/sso/callback.
The Authentik side is made by setup-apps.py in the authentik repo.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import html
import json
import re
import secrets
import sys
import urllib.request
from urllib.parse import parse_qs, quote, urlencode, urlsplit

COOKIE = "ds_sso"


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _safe_next(n) -> str:
    return n if isinstance(n, str) and re.match(r"^/(?![/\\])", n) and not re.search(r"[\x00-\x1f]", n) else "/"


class DsSso:
    def __init__(self, client_id: str, origins: list[str], cookies, login_page: str = "/login",
                 base: str = "/api/auth/sso", issuer: str = "https://auth.wbooth.co.uk", group: str = "homelab-admins",
                 shared: bool = False):
        self.client_id, self.origins, self.cookies = client_id, list(origins), cookies
        self.login_page, self.base, self.group, self.shared = login_page, base, group, shared
        self.o = issuer + "/application/o"
        self._clear = f"{COOKIE}=; Path={base}; Max-Age=0; HttpOnly; SameSite=Lax"

    def _ask(self, url: str, data: dict | None = None, token: str | None = None) -> dict:
        req = urllib.request.Request(url, data=urlencode(data).encode() if data else None,
                                     headers={"Accept": "application/json", "User-Agent": "ds-sso",
                                              **({"Authorization": "Bearer " + token} if token else {})})
        with urllib.request.urlopen(req, timeout=6) as r:
            return json.load(r)

    def _origin(self, host: str) -> str:
        return next((o for o in self.origins if urlsplit(o).netloc == host), self.origins[0])

    def _back(self, why: str, nxt: str):
        return 302, [("Location", f"{self.login_page}?sso={why}&next={quote(nxt, safe='')}"), ("Set-Cookie", self._clear),
                     ("Cache-Control", "no-store")], b""

    def handle(self, method: str, target: str, headers):
        """None if it isn't ours. Talks to Authentik, so call it off the event loop."""
        u = urlsplit(target)
        opened = self._opening(method, target, u.path, headers)
        if opened:
            return opened
        if method != "GET" or u.path not in (self.base, self.base + "/callback"):
            return None
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        redirect = self._origin(headers.get("host") or headers.get("Host") or "") + self.base + "/callback"
        if u.path == self.base:
            return self._start(_safe_next(q.get("next")), redirect)
        return self._finish(q, headers.get("cookie") or headers.get("Cookie") or "", redirect)

    def _opening(self, method: str, target: str, path: str, headers):
        """The answer to someone opening the app with an old sign-in: sign out and ask again. None if it isn't that."""
        def h(k):
            return headers.get(k) or headers.get(k.title()) or ""
        if (method != "GET" or path == self.login_page or path.startswith("/api/") or "text/html" not in h("accept")
                or re.search(r"max-age=0|no-cache", h("cache-control")) or h("sec-fetch-site") == "same-origin"
                or urlsplit(h("referer")).netloc == h("host")):
            return None
        have = {c.partition("=")[0].strip() for c in h("cookie").split(";")}
        mine = [n for n in (c.partition("=")[0] for c in self.cookies(False)) if n in have]
        if not mine or "ds_fresh" in have or (self.shared and "ds_via" not in have):
            return None
        if "prefetch" in h("sec-purpose") + h("purpose"):
            return 503, [("Cache-Control", "no-store")], b""  # the browser guessing ahead: let it ask again for real
        return 302, [("Location", f"{self.base}?next={quote(_safe_next(target), safe='')}"), ("Cache-Control", "no-store"),
                     *(("Set-Cookie", f"{n}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax") for n in mine)], b""

    def _start(self, nxt: str, redirect: str):
        try:
            self._ask(f"{self.o}/{self.client_id}/.well-known/openid-configuration")
        except Exception as e:  # noqa: BLE001
            print("sso: Authentik isn't answering:", e, file=sys.stderr, flush=True)
            return self._back("down", nxt)
        state, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(48)
        jar = _b64(json.dumps({"state": state, "verifier": verifier, "next": nxt}).encode())
        url = f"{self.o}/authorize/?" + urlencode({
            "response_type": "code", "client_id": self.client_id, "redirect_uri": redirect, "scope": "openid email profile",
            "state": state, "code_challenge_method": "S256", "code_challenge": _b64(hashlib.sha256(verifier.encode()).digest())})
        return 302, [("Location", url), ("Cache-Control", "no-store"),
                     ("Set-Cookie", f"{COOKIE}={jar}; Path={self.base}; Max-Age=600; HttpOnly; SameSite=Lax")], b""

    def _finish(self, q: dict, cookie: str, redirect: str):
        saved = {}
        m = re.search(rf"(?:^|;\s*){COOKIE}=([A-Za-z0-9_-]+)", cookie)
        try:
            saved = json.loads(base64.urlsafe_b64decode(m[1] + "=" * (-len(m[1]) % 4)))
        except Exception:  # noqa: BLE001
            pass
        saved = saved if isinstance(saved, dict) else {}
        nxt = _safe_next(saved.get("next"))
        if not saved.get("state") or not q.get("code") or not hmac.compare_digest(str(saved["state"]).encode(), q.get("state", "").encode()):
            return self._back("failed", nxt)
        try:
            tok = self._ask(f"{self.o}/token/", {"grant_type": "authorization_code", "code": q["code"], "redirect_uri": redirect,
                                                 "client_id": self.client_id, "code_verifier": str(saved.get("verifier"))})
            user = self._ask(f"{self.o}/userinfo/", token=tok["access_token"])
        except Exception as e:  # noqa: BLE001
            print("sso: sign-in failed:", e, file=sys.stderr, flush=True)
            return self._back("failed", nxt)
        if self.group not in (user.get("groups") or []):
            return self._back("denied", nxt)
        # A page rather than a redirect: a SameSite=Strict session cookie isn't sent on a redirect that began at Authentik.
        to = html.escape(nxt, quote=True)
        body = (f'<!doctype html><meta charset="utf-8"><title>Signing in</title><meta http-equiv="refresh" content="0;url={to}">'
                f'<a href="{to}">Carry on</a>').encode()
        return 200, [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store"), ("Set-Cookie", self._clear),
                     ("Set-Cookie", "ds_fresh=1; Path=/; Max-Age=20; HttpOnly; SameSite=Lax"),
                     ("Set-Cookie", "ds_via=sso; Path=/; Max-Age=5184000; HttpOnly; SameSite=Lax"),
                     *(("Set-Cookie", c) for c in self.cookies(redirect.startswith("https://")))], body

    def install_fastapi(self, app) -> None:
        me = self

        class DsSsoMiddleware:
            def __init__(self, app, *args, **kwargs):
                self.inner = app

            async def __call__(self, scope, receive, send):
                if scope["type"] != "http" or scope["method"] != "GET":
                    return await self.inner(scope, receive, send)
                hdrs = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
                qs = scope.get("query_string", b"").decode("latin-1")
                target = scope["path"] + ("?" + qs if qs else "")
                r = (await asyncio.to_thread(me.handle, "GET", target, hdrs) if scope["path"].startswith(me.base)
                     else me._opening("GET", target, scope["path"], hdrs))
                if r is None:
                    return await self.inner(scope, receive, send)
                h = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in r[1]]
                h.append((b"content-length", str(len(r[2])).encode()))
                await send({"type": "http.response.start", "status": r[0], "headers": h})
                await send({"type": "http.response.body", "body": r[2]})

        app.add_middleware(DsSsoMiddleware)
