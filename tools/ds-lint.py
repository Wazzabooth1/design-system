#!/usr/bin/env python3
"""ds-lint: check an app's UI against the Booth Homelab design system (DESIGN-SPEC.md).

Run it before shipping any UI change. It reads the app's own HTML, CSS and JS (never the synced ds/ folder), plus the pages
that live next to the static dir: server templates (../templates) and React source (../src, style={{...}} included),
and reports anything that would stop the Design studio's settings reaching the page, or that the spec rules out.

  ds-lint <static dir>            one app (the folder ds-sync installs into, e.g. /opt/proxbridge/static)
  ds-lint <static dir> <file>...  only these files (paths relative to the static dir, or absolute)
  ds-lint --all                   on the Proxmox host: every app registered with ds-sync in any running container
  options: --errors-only, --json

Exit code: 0 clean (warnings allowed), 1 errors found, 2 usage problem.

Errors (must fix):
  colour      hard-coded colour (#hex, rgb(), hsl(), named) instead of a token
  font-size   font size not from var(--fs-*)
  font        font-family not var(--font)/var(--mono)
  radius      border-radius not from var(--r-*) (0 and 50% are fine)
  status-deco a status colour (--ok/--info/--warn/--bad) used outside a status component
  motion      looping animation (spec: calm motion, 150ms fades, nothing bounces)
  undefined   class used in markup that neither the design system nor the app defines
  emoji       emoji in the UI (use glyphs from the sprite)
  copy        a hand-written Copy button: use dsCopy(), which also works on http:// addresses
  shell       <html> missing data-category / data-app, or no app switcher in the top bar, or the top bar isn't title,
              spacer, the app's buttons, switcher, light/dark (spec 5)
  settings    the API section isn't inside a data-ds-settings page (spec 6a: one Settings layout for every app)
  api-bypass  the app's server code calls another app's address directly instead of through its saved app-to-app
              connection (API.md). Checked in the folder that holds ds_api.py / ds-api.cjs, found from the static dir.
Warnings (look at it):
  spacing     raw pixel padding/margin/gap instead of var(--s*)
  shadow      box-shadow not var(--shadow) (inset rings made from tokens are fine)
  important   !important outside utility overrides
  accent-text var(--accent) used as a text colour: use var(--accent-text), which stays readable in light mode
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path

STATUS = ("--ok", "--info", "--warn", "--bad")
# selectors where a status colour means a status (the spec's status components, plus rows/cards marked with a state)
STATUS_SEL = re.compile(r"badge|banner|progress|toast|\b(ok|info|warn|bad|err|error|fail|failed|danger|live|running|clash|done|"
                        r"success|alert|problem|offline|online|down|up|stale|missed|status|state|health|now|is-done|count|needs)\b", re.I)
NAMED = r"\b(white|black|red|green|blue|orange|yellow|purple|grey|gray|pink)\b"
EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-⛿✀-➿\U0001F000-\U0001F2FF]️?")
TEXTY = re.compile(r"\.(html?|css|js|mjs|jsx|tsx)$")

def css_blocks(text: str, path: str):
    """Yield (css, start_line) for a .css file, or each <style> block and style="" attribute in HTML/JS."""
    if path.endswith(".css"):
        yield text, 1
        return
    if path.endswith((".js", ".mjs")):
        # CSS built in JavaScript: string pieces that look like rules, e.g. css.textContent = '.a{color:red}' + ...
        for m in re.finditer(r"""(['"`])((?:(?!\1)[^\n\\]|\\.)*?[.#:\w-][^{}'"`\n]*\{[^{}'"`\n]*:[^{}'"`\n]*\}(?:(?!\1)[^\n\\]|\\.)*)\1""", text):
            yield m.group(2), text.count("\n", 0, m.start(2)) + 1
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", text, re.S):
        yield m.group(1), text.count("\n", 0, m.start(1)) + 1
    for m in re.finditer(r"""style\s*=\s*(["'`])(.*?)\1""", text, re.S):
        yield "x{" + m.group(2) + "}", text.count("\n", 0, m.start(2)) + 1


def rules(css: str):
    """Very small CSS reader: yields (selector, declarations, offset). Handles nesting one level (@media)."""
    raw = css
    css = re.sub(r"/\*.*?\*/", lambda m: " " * len(m.group(0)), css, flags=re.S)
    found = False
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        found = True
        yield m.group(1).strip(), m.group(2), m.start(2), raw[m.start(2):m.end(2)]
    if not found and ":" in css and "{" not in css:          # a bare style="" body
        yield "x", css, 0, raw


def defined_classes(css: str) -> set[str]:
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    return set(re.findall(r"\.(-?[_a-zA-Z][\w-]*)", re.sub(r"\{[^{}]*\}", "{}", css)))


def hook_classes(text: str) -> set[str]:
    """Classes a script looks elements up by (querySelector('.x'), closest, matches): hooks, so they need no CSS."""
    out: set[str] = set()
    for m in re.finditer(r"""(?:querySelector(?:All)?|closest|matches|\bq|\$\$?)\(\s*(["'`])(.*?)\1""", text):
        out |= set(re.findall(r"\.(-?[_a-zA-Z][\w-]*)", m.group(2)))
    return out


def used_classes(text: str):
    """Static class names in markup: class="a b", className = "a b", classList.add('a'). Skips ${...} parts."""
    for m in re.finditer(r"""class(?:Name)?\s*=\s*(\\?["'`])(.*?)\1""", text, re.S):
        raw = re.sub(r"\$\{(?:[^{}]|\{[^{}]*\})*\}", " ", m.group(2))
        raw = re.sub(r"\"\s*\+.*?\+\s*\"", " ", raw)
        raw = re.sub(r"'\s*\+.*?\+\s*'", " ", raw)
        if re.search(r"'\s*\+", raw):          # class="chip' + (a < b ? " warn" : "") + '": the rest is script
            raw = re.split(r"'\s*\+", raw)[0]
        for c in raw.split():
            if re.fullmatch(r"-?[_a-zA-Z][\w-]*", c):
                yield c, text.count("\n", 0, m.start()) + 1
    for m in re.finditer(r"""classList\.(?:add|toggle|contains)\(\s*["']([\w-]+)["']""", text):
        yield m.group(1), text.count("\n", 0, m.start()) + 1


class _Topbar(HTMLParser):
    """The direct children of the page's .topbar, and how deep the switcher sits."""
    VOID = {"img", "input", "br", "hr", "use", "path", "meta", "link"}

    def __init__(self):
        super().__init__()
        self.depth, self.done, self.line, self.kids, self.nested = 0, False, 0, [], 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = (a.get("class") or "").split()
        if not self.depth:
            if "topbar" in cls and not self.done:
                self.depth, self.line = 1, self.getpos()[0]
            return
        kind = ("switcher" if "data-ds-switcher" in a else "spacer" if "spacer" in cls else
                "toggle" if "data-ds-theme-toggle" in a or a.get("aria-label") == "Switch theme" or "dsTheme" in (a.get("onclick") or "")
                else "other")
        if self.depth == 1:
            self.kids.append((kind, self.getpos()[0]))
        elif kind == "switcher":
            self.nested = self.getpos()[0]
        if tag not in self.VOID:
            self.depth += 1

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if self.depth > 1 and tag not in self.VOID:
            self.depth -= 1

    def handle_endtag(self, tag):
        if self.depth and tag not in self.VOID:
            self.depth -= 1
            self.done = self.done or not self.depth


def extra_dirs(root: Path) -> list[Path]:
    """UI that lives beside the static dir: server-side templates, and React source (built into the static files)."""
    out = [root.parent / "templates"] if (root.parent / "templates").is_dir() else []
    src = root.parent / "src"
    if src.is_dir() and any(src.rglob("*.[jt]sx")):
        out.append(src)
    return out


JSX = re.compile(r"""\b(fontSize|borderRadius|fontFamily|color|background|backgroundColor|border|borderColor|borderTop|borderBottom|borderLeft|borderRight|fill|stroke|boxShadow)"""
                 r"""\s*[:=]\s*\{?\s*(?:(['"`])((?:(?!\2).)*)\2|(\d+(?:\.\d+)?)\b)""")


def lint_jsx(text: str):
    """React inline styles: yields (line, rule, message, snippet). Sizes in em are fine: they follow the text around them."""
    lines = text.splitlines()
    for m in JSX.finditer(text):
        prop, val = m.group(1), m.group(3) if m.group(3) is not None else m.group(4)
        line = text.count("\n", 0, m.start()) + 1
        if "ds-lint: allow" in " ".join(lines[max(0, line - 2):line]):
            continue
        number = m.group(4) is not None
        rest = re.sub(r"\$\{(?:[^{}]|\{[^{}]*\})*\}", "VAR", re.sub(r"var\([^()]*(\([^()]*\))?[^()]*\)", "VAR", val))
        if prop == "fontSize":
            if (number and val != "0") or re.search(r"\d(px|rem|pt)\b", rest):
                yield line, "font-size", "font size not from var(--fs-*)", m.group(0)
        elif prop == "borderRadius":
            if (number and val != "0") or re.search(r"[1-9]\d*(px|rem)\b", rest):
                yield line, "radius", "radius not from var(--r-sm|--r|--r-lg|--r-pill)", m.group(0)
        elif prop == "fontFamily":
            if "var(--" not in val and val != "inherit":
                yield line, "font", "use var(--font) or var(--mono)", m.group(0)
        elif not number and re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|" + NAMED, rest):
            yield line, "colour", f"hard-coded colour in {prop}: use a token", m.group(0)


def lint_topbar(text: str) -> list[tuple[int, str]]:
    """Spec 5: title, .spacer, the app's own buttons, switcher, light/dark; all direct children of .topbar."""
    t = _Topbar()
    t.feed(text)
    if not t.line:
        return []
    kinds = [k for k, _ in t.kids]
    out = []
    if t.nested:
        out.append((t.nested, "app switcher is inside a wrapper: make it a direct child of .topbar"))
    if "spacer" not in kinds:
        out.append((t.line, "top bar has no .spacer after the title, so its buttons don't sit on the right"))
    if "toggle" not in kinds:
        out.append((t.line, 'top bar has no light/dark button (aria-label="Switch theme")'))
    if "switcher" in kinds and kinds[kinds.index("switcher") + 1:] not in ([], ["toggle"]):
        out.append((t.kids[kinds.index("switcher")][1], "the switcher and light/dark button come last: put the app's own buttons before them"))
    return out


def clean_markup(text: str) -> str:
    """HTML without its comments and Jinja tags ({% if x %}, {{ y }}), which aren't markup. Line numbers stay the same."""
    blank = lambda m: "\n" * m.group(0).count("\n")  # noqa: E731
    text = re.sub(r"<!--(?!.*?ds-lint).*?-->", blank, text, flags=re.S)
    text = re.sub(r"\{%.*?%\}|\{#.*?#\}", lambda m: " " + blank(m), text, flags=re.S)
    return re.sub(r"\{\{[^{}]*\}\}", lambda m: "${x}" + blank(m), text)


def lint_app(root: Path, only: list[Path] | None = None) -> list[dict]:
    root = root.resolve()
    files = only or sorted(p for base in [root, *extra_dirs(root)] for p in base.rglob("*") if p.is_file() and TEXTY.search(p.name)
                           and "ds" not in p.relative_to(base).parts[:1] and not re.search(r"\.(bak|orig|old)", p.name)
                           and "node_modules" not in p.parts and not p.name.endswith(".min.js"))
    ds_css = ""
    for p in (root / "ds" / "css").glob("*.css") if (root / "ds" / "css").is_dir() else []:
        ds_css += p.read_text(errors="replace")
    texts = {p: clean_markup(p.read_text(errors="replace")) if p.suffix in (".html", ".htm") else p.read_text(errors="replace") for p in files}
    app_css = "".join(t for p, t in texts.items() if p.suffix == ".css")
    app_css += "".join("".join(b for b, _ in css_blocks(t, str(p))) for p, t in texts.items() if p.suffix != ".css")
    known = defined_classes(ds_css) | defined_classes(app_css)
    known |= {c for p, t in texts.items() if p.suffix != ".css" for c in hook_classes(t)}
    out: list[dict] = []

    def add(p, line, rule, level, msg, snip=""):
        out.append({"file": str(p.relative_to(root)) if p.is_relative_to(root) else str(p.relative_to(root.parent)) if p.is_relative_to(root.parent) else str(p), "line": line, "rule": rule,
                    "level": level, "msg": msg, "snip": snip.strip()[:110]})

    for p, text in texts.items():
        is_html = p.suffix in (".html", ".htm")
        if is_html and re.search(r"<html", text, re.I):
            tag = re.search(r"<html[^>]*>", text, re.I).group(0)
            if "data-category" not in tag or "data-app" not in tag:
                add(p, 1, "shell", "error", "<html> needs data-category and data-app", tag)
            if "topbar" in text and "data-ds-switcher" not in text:
                add(p, 1, "shell", "error", "top bar has no app switcher (<div data-ds-switcher>)")
            for line, msg in lint_topbar(text):
                add(p, line, "shell", "error", msg)
        if p.suffix in (".jsx", ".tsx"):
            for line, rule, msg, snip in lint_jsx(text):
                add(p, line, rule, "error", msg, snip)
        m = re.search(r"<\w+[^>]*\bdata-ds-api\b", text)
        if p.suffix != ".css" and m and not any("data-ds-settings" in t for t in texts.values()):
            add(p, text.count("\n", 0, m.start()) + 1, "settings", "error", "Settings isn't on the shared layout: <div data-ds-settings> with a <section data-section> per topic (spec 6a)")
        for css, base in css_blocks(text, str(p)):
            for sel, body, off, rawbody in rules(css):
                line = base + css.count("\n", 0, off)
                if sel.startswith("@font-face") or sel.startswith(":root") and "--" in body:
                    continue
                decls = [d for d in body.split(";") if ":" in d]
                rawdecls = rawbody.split(";")
                for i, decl in enumerate(decls):
                    prop, val = (x.strip() for x in decl.split(":", 1))
                    prop = prop.lower()
                    if prop.startswith("--") or "mask" in prop:
                        continue
                    # an explicit, explained exception: /* ds-lint: allow - reason */ in the declaration
                    if any("ds-lint: allow" in r and decl.strip()[:20] in r for r in rawdecls) or "ds-lint: allow" in rawbody and len(decls) == 1:
                        continue
                    # deliberate old-browser fallback: prop:#hex; prop:var(--token)
                    later = [d.split(":", 1)[1] for d in decls[i + 1:] if d.split(":", 1)[0].strip().lower() == prop]
                    fallback = any("var(--" in x for x in later)
                    v = re.sub(r"var\([^()]*(\([^()]*\))?[^()]*\)", "VAR", val)
                    if not fallback and (re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(", v) or (re.search(NAMED, v) and prop not in ("content", "font-family"))):
                        add(p, line, "colour", "error", f"hard-coded colour in {prop}: use a token", f"{sel} {{ {decl.strip()} }}")
                    # worked out by the script (fit to the tile), or relative to the parent's size: nothing is hard-coded
                    worked_out = re.match(r"""\s*['"`]\s*\+|\s*\$\{""", val) or re.fullmatch(r"[\d.]+(em|%)", val)
                    if prop == "font-size" and not fallback and not worked_out and not re.fullmatch(r"(VAR|inherit|100%|1em|smaller)", v.strip()) and not ("VAR" in v and not re.search(r"\d(px|rem|pt)\b", v)):
                        add(p, line, "font-size", "error", "font size not from var(--fs-*)", f"{sel} {{ {decl.strip()} }}")
                    if prop == "font-family" and not fallback and "var(--font)" not in val and "var(--mono)" not in val and val.strip() != "inherit":
                        add(p, line, "font", "error", "use var(--font) or var(--mono)", f"{sel} {{ {decl.strip()} }}")
                    if prop.startswith("border") and "radius" in prop and not fallback and not re.fullmatch(r"(\s*(VAR|0|50%|inherit|0px)\s*)+", v) and not ("VAR" in v and not re.search(r"\d(px|rem)\b", v)):
                        add(p, line, "radius", "error", "radius not from var(--r-sm|--r|--r-lg|--r-pill)", f"{sel} {{ {decl.strip()} }}")
                    if any(s + ")" in val or s + " " in val or s + "," in val for s in STATUS) and not STATUS_SEL.search(sel):
                        add(p, line, "status-deco", "error", "status colour outside a status component (spec 4: meaning only)",
                            f"{sel} {{ {decl.strip()} }}")
                    if prop in ("animation", "animation-iteration-count") and "infinite" in val and not re.search(r"spin|shimmer|skeleton|load", val + sel, re.I):
                        add(p, line, "motion", "error", "looping animation: the spec wants calm motion", f"{sel} {{ {decl.strip()} }}")
                    if re.fullmatch(r"(padding|margin|gap|row-gap|column-gap)(-\w+)?", prop) and re.search(r"(?<![\w.-])([3-9]|\d\d+)px", v):
                        add(p, line, "spacing", "warn", "raw pixel spacing: use var(--s1..s7)", f"{sel} {{ {decl.strip()} }}")
                    if prop == "box-shadow" and v.strip() not in ("VAR", "none") and not re.fullmatch(r"(inset\s+)?(\d+(px)?\s+){2,3}VAR", v.strip()):
                        add(p, line, "shadow", "warn", "use var(--shadow) or none", f"{sel} {{ {decl.strip()} }}")
                    if prop == "color" and re.fullmatch(r"var\(--accent\)", val.replace("!important", "").strip()):
                        add(p, line, "accent-text", "warn", "accent as text is hard to read in light mode: use var(--accent-text)", f"{sel} {{ {decl.strip()} }}")
                    if "!important" in val and not re.search(r"\[hidden\]|narrow-only|sr-only", sel):
                        add(p, line, "important", "warn", "!important", f"{sel} {{ {decl.strip()} }}")
        if p.suffix != ".css":
            seen = set()
            for c, line in used_classes(text):
                if c not in known and c not in seen:
                    seen.add(c)
                    add(p, line, "undefined", "error", f"class .{c} isn't defined by the design system or the app")
            if p.suffix != ".css":
                for m in re.finditer(r"clipboard\s*(?:\?\.|\.)\s*writeText|execCommand\(\s*['\"]copy", text):
                    add(p, text.count("\n", 0, m.start()) + 1, "copy", "error",
                        "use dsCopy(text, 'Copied'): navigator.clipboard doesn't exist on http:// addresses",
                        text[max(0, m.start() - 30):m.end() + 30].replace("\n", " "))
            body = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", text, flags=re.S) if is_html else text
            body_lines, last = body.splitlines(), 0
            for m in EMOJI.finditer(body):
                ln = body.count("\n", 0, m.start()) + 1
                if ln == last or "ds-lint: allow" in " ".join(body_lines[max(0, ln - 2):ln]):    # one per line is enough
                    continue
                last = ln
                if p.suffix in (".js", ".jsx", ".tsx") and not re.search(r"[`'\"].*" + re.escape(m.group(0)), body[max(0, m.start() - 200):m.end()]):
                    continue
                add(p, text.count("\n", 0, m.start()) + 1, "emoji", "error", "emoji in the UI: use a glyph from the sprite",
                    body[max(0, m.start() - 30):m.end() + 30].replace("\n", " "))
    return out


# ---------------------------------------------------------------- app-to-app API: no direct calls (API.md)
LIBS = ("ds_api.py", "ds-api.cjs")
SHARED = {"ds_api.py", "ds-api.cjs", "ds_sso.py", "ds-sso.cjs", "app_login.py"}
SKIP_DIRS = {"node_modules", "venv", ".venv", ".git", "ds", "static", "public", "dist", "__pycache__", "data", "logs", "tmp",
             "backups", "test", "tests", "frontend", ".design-system"}
CODE = re.compile(r"\.(py|js|cjs|mjs|ts)$")
ADDR = re.compile(r"https?://192\.168\.1\.(\d+)(?::(\d+))?(?![\d.])")


def api_apps() -> list[dict]:
    """apps.json entries that have the app-to-app API: id, name, ip, ports."""
    for f in (Path(__file__).resolve().parent.parent / "apps.json", Path("/opt/.design-system/apps.json"), Path("/opt/design-system/apps.json")):
        try:
            d = json.loads(f.read_text())
        except (OSError, ValueError):
            continue
        out = []
        for a in d.get("apps", []):
            m = [ADDR.match(a.get(k) or "") for k in ("api", "url")]
            if m[0]:
                out.append({"id": a["id"], "name": a["name"], "ip": m[0].group(1),
                            "ports": {x.group(2) or "80" for x in m if x and x.group(1) == m[0].group(1)}})
        return out
    print("ds-lint: no apps.json found, so direct calls between apps weren't checked", file=sys.stderr)
    return []


def code_dir(root: Path) -> Path | None:
    """The app's server folder: the one with the app-to-app library, at or above the static dir (or one level below that)."""
    p = root.resolve()
    for up in [p, *list(p.parents)[:4]]:
        if str(up) in ("/", "/opt", "/srv", "/root", "/home"):
            break
        for d in [up, *sorted(x for x in up.iterdir() if x.is_dir() and x.name not in SKIP_DIRS)]:
            if any((d / lib).is_file() for lib in LIBS):
                return d
    return None


def lint_api(code: Path, app_id: str | None) -> list[dict]:
    apps, out = api_apps(), []
    for p in sorted(code.rglob("*")):
        rel = p.relative_to(code)
        if not p.is_file() or not CODE.search(p.name) or p.name in SHARED or set(rel.parts[:-1]) & SKIP_DIRS or ".bak" in p.name:
            continue
        lines = p.read_text(errors="replace").splitlines()
        for i, ln in enumerate(lines):
            if ln.lstrip().startswith(("#", "//", "*")):
                continue
            for m in ADDR.finditer(ln):
                a = next((x for x in apps if x["ip"] == m.group(1) and (m.group(2) or "80") in x["ports"]), None)
                if not a or a["id"] == app_id:
                    continue
                if "ds-lint: allow" in " ".join(lines[max(0, i - 1):i + 1]):       # with a reason, on this line or the one above
                    continue
                out.append({"file": str(rel), "line": i + 1, "rule": "api-bypass", "level": "error",
                            "msg": f"calls {a['name']} directly: use dsapi.call('{a['id']}', ...) with a saved connection",
                            "snip": ln.strip()[:110]})
    return out


def app_id_of(root: Path) -> str | None:
    """Which app this is: data-app on one of its pages, else the ds-sync registration."""
    for p in list(root.glob("*.html")) + list(root.glob("*/*.html")):
        m = re.search(r'<html[^>]*data-app="([^"]+)"', p.read_text(errors="replace"), re.I)
        if m and "ds" not in p.relative_to(root).parts[:1]:
            return m.group(1)
    for c in Path("/etc/ds-sync.d").glob("*.conf") if Path("/etc/ds-sync.d").is_dir() else []:
        t = c.read_text(errors="replace")
        if re.search(r"^DEST=['\"]?" + re.escape(str(root.resolve())), t, re.M):
            return (re.search(r"^APP=['\"]?([\w-]+)", t, re.M) or [None, None])[1]
    return None


def all_apps() -> list[tuple[str, str, Path]]:
    """Proxmox host only: copy every registered app's static files out of its container, return (ctid, app, dir)."""
    res = []
    tmp = Path(tempfile.mkdtemp(prefix="ds-lint-"))
    lst = subprocess.run(["pct", "list"], capture_output=True, text=True).stdout.splitlines()[1:]
    for ln in lst:
        parts = ln.split()
        if len(parts) < 2 or parts[1] != "running":
            continue
        ct = parts[0]
        conf = subprocess.run(["pct", "exec", ct, "--", "sh", "-c", "cat /etc/ds-sync.d/*.conf 2>/dev/null"],
                              capture_output=True, text=True, timeout=30).stdout
        for blk in re.split(r"(?=^APP=)", conf, flags=re.M):
            app, dest = re.search(r"^APP=(.*)$", blk, re.M), re.search(r"^DEST=(.*)$", blk, re.M)
            if not (app and dest):
                continue
            d = tmp / f"{ct}-{app.group(1)}" / "static"      # its own parent, so templates/ and src/ can sit beside it
            d.mkdir(parents=True, exist_ok=True)
            tar = subprocess.run(["pct", "exec", ct, "--", "tar", "-C", dest.group(1).strip(), "--exclude=node_modules",
                                  "-cf", "-", "."], capture_output=True, timeout=120).stdout
            subprocess.run(["tar", "-C", str(d), "-xf", "-"], input=tar)
            # pages kept beside the static dir: server templates, React source
            sib = subprocess.run(["pct", "exec", ct, "--", "sh", "-c", 'cd "$(dirname "$1")" && find templates src -type f \\( -name "*.html" -o -name "*.css" '
                                  '-o -name "*.js" -o -name "*.jsx" -o -name "*.tsx" \\) 2>/dev/null | tar -cf - -T -', "sh", dest.group(1).strip().strip("'\"")],
                                 capture_output=True, timeout=120).stdout
            if sib:
                subprocess.run(["tar", "-C", str(d.parent), "-xf", "-"], input=sib)
            # the server code next to it, for api-bypass
            sh = ("d=$1; for i in 1 2 3 4 5; do case $d in /|/opt|/srv|/root|/home) break;; esac; "
                  "f=$(find $d -maxdepth 2 \\( -name ds_api.py -o -name ds-api.cjs \\) -not -path '*/node_modules/*' | head -1); "
                  "[ -n \"$f\" ] && { cd $(dirname $f); find . -maxdepth 4 \\( -name '*.py' -o -name '*.js' -o -name '*.cjs' -o -name '*.mjs' \\) "
                  "-not -path '*/node_modules/*' -not -path '*/venv/*' -not -path '*/static/*' -not -path '*/public/*' -size -2000k "
                  "| tar -cf - -T -; exit; }; d=$(dirname $d); done")
            code = subprocess.run(["pct", "exec", ct, "--", "sh", "-c", sh, "sh", dest.group(1).strip().strip("'\"")],
                                  capture_output=True, timeout=120).stdout
            if code:
                (d.parent / "static-code").mkdir(exist_ok=True)
                subprocess.run(["tar", "-C", str(d.parent / "static-code"), "-xf", "-"], input=code)
            res.append((ct, app.group(1).strip(), d))
    return res


def report(results: list[dict], title: str, errors_only: bool) -> tuple[int, int]:
    e = [r for r in results if r["level"] == "error"]
    w = [r for r in results if r["level"] == "warn"]
    print(f"\n== {title}: {len(e)} error(s), {len(w)} warning(s)")
    for r in (e if errors_only else e + w):
        print(f"  {'ERROR' if r['level'] == 'error' else 'warn '} {r['file']}:{r['line']}  [{r['rule']}] {r['msg']}"
              + (f"\n         {r['snip']}" if r["snip"] else ""))
    return len(e), len(w)


def main(argv: list[str]) -> int:
    errors_only = "--errors-only" in argv
    as_json = "--json" in argv
    args = [a for a in argv if not a.startswith("--")]
    if "--all" in argv:
        tot, summary = 0, {}
        for ct, app, d in all_apps():
            r = lint_app(d)
            cd = d.with_name(d.name + "-code")
            r += lint_api(cd, app) if cd.is_dir() else []
            summary[f"{app} (CT {ct})"] = r
            if not as_json:
                tot += report(r, f"{app} (CT {ct})", errors_only)[0]
            else:
                tot += sum(1 for x in r if x["level"] == "error")
        if as_json:
            print(json.dumps({k: v for k, v in summary.items()}, indent=1))
        else:
            print("\nSummary:")
            for k, v in summary.items():
                print(f"  {k:<28} {sum(1 for x in v if x['level'] == 'error'):>4} errors {sum(1 for x in v if x['level'] == 'warn'):>4} warnings")
        return 1 if tot else 0
    if not args:
        print(__doc__)
        return 2
    root = Path(args[0])
    only = [(Path(a) if Path(a).is_absolute() else root / a) for a in args[1:]] or None
    r = lint_app(root, only)
    cd = code_dir(root)
    r += lint_api(cd, app_id_of(root)) if cd else []
    if as_json:
        print(json.dumps(r, indent=1))
        return 1 if any(x["level"] == "error" for x in r) else 0
    n, _ = report(r, str(root), errors_only)
    return 1 if n else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
