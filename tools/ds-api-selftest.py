#!/usr/bin/env python3
"""Check an app's app-to-app API end to end, on the app's own host.

    python3 /opt/.design-system/tools/ds-api-selftest.py <base url> <ds-api.json path> [read-only probe path] [--open]
    e.g. python3 /opt/.design-system/tools/ds-api-selftest.py http://localhost:8080 /opt/partfinder/data/ds-api.json /api/history

Makes a temporary read-only key straight in the store, checks: no key -> 401, key -> info 200, probe GET 200,
a POST with it -> 403, key can't manage keys, revoked -> 401. Then deletes the key. Exit 0 if all pass.
"""
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
from ds_api import DsApi  # noqa: E402

OPEN = "--open" in sys.argv  # the app has no login of its own, so no-key calls are let in too
args = [a for a in sys.argv[1:] if a != "--open"]
base, store = args[0].rstrip("/"), args[1]
probe = args[2] if len(args) > 2 else None
owner = os.stat(store) if os.path.exists(store) else os.stat(os.path.dirname(store))
api = DsApi("selftest", os.path.dirname(store), store=store)


def hit(path, token=None, method="GET"):
    h = {"Authorization": "Bearer " + token} if token else {}
    req = urllib.request.Request(base + path, method=method, headers=h, data=b"{}" if method != "GET" else None)
    if method != "GET":
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


for _ in range(60):  # give a freshly restarted app time to come up
    try:
        urllib.request.urlopen(base + "/api/ds/info", timeout=3)
        break
    except urllib.error.HTTPError:
        break
    except Exception:  # noqa: BLE001
        import time
        time.sleep(1)
for k in api.list_keys():  # leftovers from an interrupted run
    if k["name"] == "ds-api selftest (temporary)":
        api.revoke_key(k["id"], purge=True)
rec, tok = api.create_key("ds-api selftest (temporary)", "read")


def give_back():  # writes replace the file as root; hand it back to the app's user so the app can read it
    os.chown(store, owner.st_uid, owner.st_gid)


give_back()
try:
    checks = [("info without a key " + ("works (no login app)" if OPEN else "is refused"), hit("/api/ds/info"), 200 if OPEN else 401),
              ("info with the key works", hit("/api/ds/info", tok), 200),
              ("the key can't list keys", hit("/api/ds/keys", tok), 401),
              ("read-only key can't POST", hit("/api/ds/keys", tok, "POST"), 403)]
    if probe:
        checks.append((f"GET {probe} with the key", hit(probe, tok), 200))
    api.revoke_key(rec["id"])
    give_back()
    checks.append(("revoked key is refused", hit("/api/ds/info", tok), 401))
finally:
    api.revoke_key(rec["id"], purge=True)
give_back()
bad = 0
for name, got, want in checks:
    ok = got == want
    bad += not ok
    print(("PASS " if ok else "FAIL ") + f"{name} ({got}, want {want})")
sys.exit(1 if bad else 0)
