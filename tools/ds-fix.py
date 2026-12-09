#!/usr/bin/env python3
"""ds-fix: the mechanical half of bringing an app onto the design system. Pairs with ds-lint.

Rewrites only declarations where the token is unambiguous, and prints everything it changed:
  font-size   px/rem/pt -> var(--fs-*) (big display text -> calc(var(--fs-2xl) * n), so it still scales)
  radius      px -> var(--r-sm|--r|--r-lg|--r-pill), circles (radius >= half a square's side) -> 50%
  font-family -> var(--font) / var(--mono)
  shadow      black drop shadows -> var(--shadow)
  colour      exact or near matches of a token -> var(--token); white/black overlays -> color-mix of --text/--bg
Never touches ds/, never adds color-mix to files listed with --legacy (old browsers: LG TV, old iPad, Fire 7);
there colours get "prop:#old;prop:var(--token)" so old browsers keep the fallback.
Anything it can't decide (status colours, odd colours, animations, classes, emoji) is left for a person.

  ds-fix <static dir> [--legacy glob,glob] [--dry-run]
"""
from __future__ import annotations

import fnmatch
import re
import sys
from pathlib import Path

TOK = {  # dark theme values from tokens.css (nearest-match source)
    "bg": "#14161a", "surface": "#1e2127", "surface-2": "#262a31", "surface-3": "#2f343c", "border": "#2b2f37",
    "border-strong": "#3a3f49", "text": "#e6e6e6", "muted": "#9aa0a8", "faint": "#6b717b",
    "ok": "#4ade80", "info": "#60a5fa", "warn": "#fb923c", "bad": "#f87171",
}
CAT = {"media": "#f5b82e", "network": "#3b82f6", "home": "#22c55e", "monitoring": "#a855f7", "dev": "#ec4899", "tools": "#14b8a6"}
NAMEDC = {"white": "#ffffff", "black": "#000000"}


def rgb(h: str):
    h = h.lstrip("#")
    if len(h) in (3, 4):
        h = "".join(c * 2 for c in h[:3])
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def dist(a, b):
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5


def px(v: str) -> float | None:
    m = re.fullmatch(r"\s*(-?[\d.]+)(px|rem|pt)?\s*", v)
    if not m:
        return None
    n = float(m.group(1))
    return n * 16 if m.group(2) == "rem" else n * 4 / 3 if m.group(2) == "pt" else n if m.group(2) == "px" or n == 0 else None


def fs_token(v: str) -> str | None:
    n = px(v)
    if n is None or n <= 0:
        return None
    sizes = {"xs": 12, "sm": 13, "md": 15, "lg": 18, "xl": 24, "2xl": 32}
    t = min(sizes, key=lambda k: abs(sizes[k] - n))
    if abs(sizes[t] - n) / sizes[t] <= 0.12:
        return f"var(--fs-{t})"
    t = "xs" if n < 12 else t
    return f"calc(var(--fs-{t}) * {round(n / sizes[t], 2):g})"


def r_token(v: str, side: float | None, height: float | None = None) -> str | None:
    out = []
    for part in v.split():
        if "/" in part:
            return None
        n = px(part) if part != "50%" else None
        if part in ("50%", "0", "inherit") or part.startswith("var("):
            out.append(part)
            continue
        if n is None:
            return None
        if n == 0:
            out.append("0")
        elif side and n >= side / 2 - 0.5:
            out.append("50%")
        elif height and n >= height / 2 - 0.5:
            out.append("var(--r-pill)")
        elif n >= 99:
            out.append("var(--r-pill)")
        elif n <= 7:
            out.append("var(--r-sm)")
        elif n <= 12:
            out.append("var(--r)")
        else:
            out.append("var(--r-lg)")
    return " ".join(out)


class Fixer:
    def __init__(self, category: str | None, legacy: bool):
        self.cat = category
        self.legacy = legacy
        self.log: list[str] = []

    def colour(self, prop: str, val: str, body: str) -> str | None:
        """Return the new value or None. Only near-exact token matches and white/black overlays."""
        def swap(m):
            s = m.group(0)
            low = s.lower()
            if low in NAMEDC:
                s, low = NAMEDC[low], NAMEDC[low]
            if low.startswith("#"):
                c, a = rgb(low), (int(low[7:9], 16) / 255 if len(low) == 9 else 1)
            else:
                nums = [float(x) for x in re.findall(r"[\d.]+%?", low.replace("%", ""))[:4]]
                if len(nums) < 3:
                    raise ValueError
                c, a = tuple(int(x) for x in nums[:3]), (nums[3] if len(nums) > 3 else 1)
            if a < 1:
                if self.legacy:
                    raise ValueError
                base = "text" if sum(c) > 600 else "bg" if sum(c) < 120 else None
                if not base:
                    raise ValueError
                return f"color-mix(in srgb, var(--{base}) {round(a * 100)}%, transparent)"
            if c == (255, 255, 255):
                bg = re.search(r"background(-color)?\s*:\s*([^;]+)", body)
                if prop == "color" and bg and re.search(r"--accent|--cat-", bg.group(2)):
                    return "var(--accent-fg)"
                if prop == "color" and bg and re.search(r"--(ok|info|warn|bad)|#|rgb", bg.group(2)):
                    raise ValueError                 # white on a status/odd colour: decide by hand
                return "var(--text)"
            if c == (0, 0, 0):
                return "var(--bg)"
            if self.cat and dist(c, rgb(CAT[self.cat])) < 30:
                return "var(--accent)"
            best = min(TOK, key=lambda k: dist(c, rgb(TOK[k])))
            if dist(c, rgb(TOK[best])) < 22:
                return f"var(--{best})"
            raise ValueError
        try:
            new = re.sub(r"#[0-9a-fA-F]{3,8}\b|\brgba?\([^()]*\)|\b(white|black)\b", swap, val)
        except ValueError:
            return None
        return new if new != val else None

    def decl(self, prop: str, val: str, body: str, sel: str) -> str | None:
        p = prop.lower()
        if p.startswith("--") or "mask" in p:
            return None
        # colours only inside var(--x, #fallback): deliberate fallbacks, leave them
        if re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(", val) and not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(", re.sub(r"var\((?:[^()]|\([^()]*\))*\)", "", val)) \
                and p not in ("font-size",) and "radius" not in p:
            return None
        if "var(--" in val and not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|\b\d+(px|rem|pt)\b", val):
            return None
        if p == "font-size":
            return fs_token(val)
        if "radius" in p and p.startswith("border"):
            w = re.search(r"(?<![-\w])width\s*:\s*([\d.]+)px", body)
            h = re.search(r"(?<![-\w])height\s*:\s*([\d.]+)px", body)
            side = float(w.group(1)) if w and h and w.group(1) == h.group(1) else None
            return r_token(val, side, float(h.group(1)) if h else None)
        if p == "font-family":
            return "var(--mono)" if re.search(r"mono|consol|courier|menlo", val, re.I) else "var(--font)"
        if p == "box-shadow" and re.search(r"rgba?\(\s*0\s*,\s*0\s*,\s*0|#000\b", val) and not re.match(r"\s*(inset\s+)?0\s+0\s+0\s", val):
            return "var(--shadow)"
        if re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\b(white|black)\b", val) and p not in ("content", "font-family"):
            return self.colour(p, val, body)
        return None

    def fix_body(self, body: str, sel: str, where: str) -> str:
        if "ds-lint: allow" in body and body.count(";") <= 1:
            return body
        out, pieces = [], re.split(r"(;)", body)
        names = [x.split(":", 1)[0].strip().lower() for x in pieces if ":" in x]
        for i, piece in enumerate(pieces):
            if ":" not in piece or piece == ";" or "ds-lint: allow" in piece:
                out.append(piece)
                continue
            lead = re.match(r"\s*", piece).group(0)
            prop, val = piece.strip().split(":", 1)
            # already has an old-browser fallback pair: leave it
            if names.count(prop.strip().lower()) > 1:
                out.append(piece)
                continue
            imp = " !important" if "!important" in val else ""
            v0 = val.replace("!important", "").strip()
            new = self.decl(prop.strip(), v0, body, sel)
            if new and new != v0:
                if self.legacy and "var(" in new:
                    if "color-mix" in new:
                        out.append(piece)
                        continue
                    out.append(f"{lead}{prop.strip()}:{v0}{imp};{prop.strip()}:{new}{imp}")
                else:
                    out.append(f"{lead}{prop.strip()}:{new}{imp}")
                self.log.append(f"{where}  {sel[:40]} {{ {prop.strip()}: {v0} -> {new} }}")
            else:
                out.append(piece)
        return "".join(out)

    def fix_css(self, css: str, where: str) -> str:
        def rule(m):
            return m.group(1) + "{" + self.fix_body(m.group(2), m.group(1).strip(), where) + "}"
        if "{" not in css and ":" in css:
            return self.fix_body(css, "style", where)
        return re.sub(r"([^{}]+)\{([^{}]*)\}", rule, css)

    def fix_file(self, path: Path, rel: str) -> str:
        t = path.read_text(errors="replace")
        if path.suffix == ".css":
            return self.fix_css(t, rel)
        t = re.sub(r"(<style[^>]*>)(.*?)(</style>)", lambda m: m.group(1) + self.fix_css(m.group(2), rel) + m.group(3), t, flags=re.S)
        t = re.sub(r"""(style\s*=\s*)(["'`])(.*?)\2""",
                   lambda m: m.group(1) + m.group(2) + (self.fix_body(m.group(3), "style", rel) if "${" not in m.group(3) else m.group(3)) + m.group(2),
                   t, flags=re.S)
        if path.suffix in (".js", ".mjs"):
            t = re.sub(r"""(['"`])((?:(?!\1)[^\n\\]|\\.)*?\{[^{}'"`\n]*:[^{}'"`\n]*\}(?:(?!\1)[^\n\\]|\\.)*)\1""",
                       lambda m: m.group(1) + (self.fix_css(m.group(2), rel) if "${" not in m.group(2) else m.group(2)) + m.group(1), t)
        return t


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    root = Path(argv[0]).resolve()
    legacy = []
    if "--legacy" in argv:
        legacy = argv[argv.index("--legacy") + 1].split(",")
    dry = "--dry-run" in argv
    cat = None
    for f in (root / "ds" / "CATEGORY",):
        if f.exists():
            cat = f.read_text().strip()
    changed = 0
    for p in sorted(root.rglob("*")):
        rel = str(p.relative_to(root))
        if not p.is_file() or rel.split("/")[0] == "ds" or not re.search(r"\.(html?|css|js|mjs)$", p.name) \
                or re.search(r"\.(bak|orig|old)", p.name) or "node_modules" in p.parts or p.name.endswith(".min.js"):
            continue
        fx = Fixer(cat, any(fnmatch.fnmatch(rel, g) for g in legacy))
        before = p.read_text(errors="replace")
        after = fx.fix_file(p, rel)
        if after != before:
            changed += 1
            print("\n".join(fx.log))
            if not dry:
                p.write_text(after)
    print(f"-- {changed} file(s) {'would change' if dry else 'changed'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
