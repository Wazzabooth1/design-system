#!/usr/bin/env bash
# ds-sync: keep an app's copy of the Booth design system up to date.
#
#   ds-sync --install <static dir> <category> <app-id>   register an app, sync now, add the nightly job
#   ds-sync --all                                        sync every registered app (the nightly job runs this)
#   ds-sync --status                                     one line per app: app|dir|category|version|synced(epoch)
#   ds-sync <static dir> <category> [app-id]             one-off sync without registering
#   ds-sync --stamp <static dir>                         rewrite the app's version stamp (ds/APP_VERSION) only
#
#   e.g.  curl -fsSL https://raw.githubusercontent.com/Wazzabooth1/design-system/main/tools/ds-sync.sh \
#           | bash -s -- --install /opt/bookhound/static media bookhound
#
# Copies css/, js/, glyphs/, fonts/, apps.json and the app's own icons (brand/<app-id>/) into
# <static dir>/ds/. Never edit files under ds/ in an app: change the design-system repo instead.
# The nightly job runs at 19:43 and logs to /var/log/ds-sync.log. Switchboard's Design page reads --status.
# If the app lives in a git repo, the ?v= cache-bust stamp is committed (and pushed if it can) automatically;
# pages with uncommitted edits are stamped but left for you to commit. A ds/ folder kept in git is committed too. --all also updates this script itself.
# App version: every sync writes ds/APP_VERSION (version from VERSION/CHANGELOG.md if kept, else build = commit count; commit, date) from the app's own git repo,
# and adds git hooks so it's rewritten after every commit, pull or checkout. ds.js shows it at the bottom of the
# sidebar (bottom of the page on phones). The stamp is kept out of git via .git/info/exclude.
set -euo pipefail

REPO="${DS_REPO:-https://github.com/Wazzabooth1/design-system.git}"
CACHE="${DS_CACHE:-/opt/.design-system}"
CONF_DIR=/etc/ds-sync.d
BIN=/usr/local/bin/ds-sync

need_git() {
  command -v git >/dev/null && return
  if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get -qq update && apt-get -qq install -y git >/dev/null
  elif command -v apk >/dev/null; then apk add --quiet git
  else echo "ds-sync: git is needed and I can't install it here" >&2; exit 1; fi
}

fetch() {
  need_git
  if [ -d "$CACHE/.git" ]; then
    git -C "$CACHE" fetch -q --depth 1 origin main
    git -C "$CACHE" reset -q --hard origin/main
  else
    rm -rf "$CACHE"; git clone -q --depth 1 "$REPO" "$CACHE"
  fi
}

# ---------- App version stamp ----------
stamp_one() {  # dest
  local dest="$1" repo="" tmp ds="" n h d
  [ -d "$dest/ds" ] || return 0
  [ -f "$dest/ds/VERSION" ] && ds=$(cut -c1-7 "$dest/ds/VERSION")
  repo=$(git -C "$dest" rev-parse --show-toplevel 2>/dev/null || true)
  tmp="$dest/ds/.APP_VERSION.$$"
  if [ -n "$repo" ] && git -C "$repo" rev-parse -q --verify HEAD >/dev/null 2>&1; then
    n=$(git -C "$repo" rev-list --count HEAD); h=$(git -C "$repo" rev-parse --short=7 HEAD); d=$(git -C "$repo" log -1 --format=%cs)
    # a real version number wins if the app keeps one: VERSION file or the top "## x.y.z" of CHANGELOG.md
    local sv=""
    [ -f "$repo/VERSION" ] && sv=$(grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)?' "$repo/VERSION" | head -1)
    [ -z "$sv" ] && [ -f "$repo/CHANGELOG.md" ] && sv=$(grep -m1 -oE '^##+ *v?[0-9]+\.[0-9]+(\.[0-9]+)?' "$repo/CHANGELOG.md" | grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)?')
    printf '{"version":%s,"build":%s,"commit":"%s","date":"%s","ds":"%s"}\n' "${sv:+\"$sv\"}" "$n" "$h" "$d" "$ds" > "$tmp"
    sed -i 's/"version":,/"version":null,/' "$tmp"
    local prefix ex hooks hk line q
    prefix=$(git -C "$dest" rev-parse --show-prefix)
    ex=$(git -C "$repo" rev-parse --git-path info/exclude); case "$ex" in /*) ;; *) ex="$repo/$ex" ;; esac
    mkdir -p "$(dirname "$ex")"
    grep -qxF "/${prefix}ds/APP_VERSION" "$ex" 2>/dev/null || echo "/${prefix}ds/APP_VERSION" >> "$ex"
    hooks=$(git -C "$repo" rev-parse --git-path hooks); case "$hooks" in /*) ;; *) hooks="$repo/$hooks" ;; esac
    mkdir -p "$hooks"; q=$(printf %q "$dest")
    line="[ -x $BIN ] && env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE $BIN --stamp $q >/dev/null 2>&1 || true  # ds-sync: app version"
    for hk in post-commit post-merge post-rewrite post-checkout; do
      if [ ! -f "$hooks/$hk" ]; then printf '#!/bin/sh\n%s\n' "$line" > "$hooks/$hk"
      elif ! grep -qF -- "--stamp $q " "$hooks/$hk"; then
        if head -1 "$hooks/$hk" | grep -q '^#!'; then sed -i "1a\\
$line" "$hooks/$hk"; else sed -i "1i\\
$line" "$hooks/$hk"; fi
      fi
      chmod +x "$hooks/$hk"
    done
  else  # not in git: fall back to when the pages last changed
    d=$(find "$dest" -maxdepth 2 -name '*.html' -not -path "$dest/ds/*" -printf '%TF\n' 2>/dev/null | sort | tail -1)
    printf '{"version":null,"build":null,"commit":null,"date":"%s","ds":"%s"}\n' "${d:-$(date +%F)}" "$ds" > "$tmp"
  fi
  chmod 644 "$tmp"; mv -f "$tmp" "$dest/ds/APP_VERSION"
}

sync_one() {  # dest category app
  local dest="$1" cat="$2" app="${3:-}"
  mkdir -p "$dest/ds"
  for d in css js glyphs fonts; do rm -rf "$dest/ds/$d"; cp -r "$CACHE/$d" "$dest/ds/$d"; done
  # the tablet version (css/tablet*.css, for the old iPad): worked out from the tokens just copied
  if command -v python3 >/dev/null && [ -f "$CACHE/tools/make-tablet.py" ]; then
    python3 "$CACHE/tools/make-tablet.py" "$dest/ds/css" || echo "  couldn't build the tablet stylesheet for $dest"
  fi
  cp "$CACHE/apps.json" "$dest/ds/apps.json"
  rm -rf "$dest/ds/brand"
  if [ -n "$app" ] && [ -d "$CACHE/brand/$app" ]; then cp -r "$CACHE/brand/$app" "$dest/ds/brand"; fi
  git -C "$CACHE" log -1 --format='%h %cs %s' > "$dest/ds/VERSION"
  echo "$cat" > "$dest/ds/CATEGORY"
  # Cache-bust: stamp the version onto /ds/ CSS and JS links in the app's HTML, so Cloudflare
  # and browsers fetch the new files straight after a sync instead of serving a cached copy.
  local v; v=$(cut -c1-7 "$dest/ds/VERSION")
  local roots=("$dest"); [ -d "$(dirname "$dest")/templates" ] && roots+=("$(dirname "$dest")/templates")  # Flask-style apps
  local html=() clean=() f
  while IFS= read -r -d '' f; do html+=("$f"); done < <(find "${roots[@]}" -maxdepth 3 -name '*.html' -not -path "$dest/ds/*" -print0 2>/dev/null)
  local repo=""; repo=$(git -C "$dest" rev-parse --show-toplevel 2>/dev/null || true)
  if [ -n "$repo" ]; then  # remember which pages had no uncommitted edits before stamping
    for f in "${html[@]}"; do
      git -C "$repo" ls-files --error-unmatch -- "$f" >/dev/null 2>&1 &&
        git -C "$repo" diff --quiet -- "$f" && git -C "$repo" diff --cached --quiet -- "$f" && clean+=("$f")
    done
  fi
  # Server-side API library (app-to-app keys): any copy of ds_api.py / ds-api.cjs in the app's code is
  # replaced with the repo's latest, so every app's API stays on the same version.
  local libroot="${repo:-$(dirname "$dest")}" lib
  while IFS= read -r -d '' lib; do
    if [ -n "$repo" ] && git -C "$repo" ls-files --error-unmatch -- "$lib" >/dev/null 2>&1 && git -C "$repo" diff --quiet -- "$lib"; then clean+=("$lib"); fi
    cp "$CACHE/server/$(basename "$lib")" "$lib"
  done < <(find "$libroot" -maxdepth 3 \( -name node_modules -o -name venv -o -name .venv -o -name ds -o -name .git \) -prune -o \
             \( -name ds_api.py -o -name ds-api.cjs -o -name ds-sso.cjs -o -name ds_sso.py \) -type f -print0 2>/dev/null)
  [ ${#html[@]} -gt 0 ] && sed -i -E "s#(/ds/[A-Za-z0-9_./-]+\.(css|js))(\?v=[A-Za-z0-9]*)?#\1?v=$v#g" "${html[@]}"
  # Auto-commit the stamp so the app's repo stays clean. Only pages that were clean before are
  # committed (never anyone's work in progress); push is best-effort.
  if [ ${#clean[@]} -gt 0 ]; then
    local changed=()
    for f in "${clean[@]}"; do git -C "$repo" diff --quiet -- "$f" || changed+=("$f"); done
    if [ ${#changed[@]} -gt 0 ]; then
      git -C "$repo" -c user.name="${DS_GIT_NAME:-ds-sync}" -c user.email="${DS_GIT_EMAIL:-ds-sync@localhost}" \
        commit -q -m "Design system: sync to $v (asset stamp, API library)" -- "${changed[@]}" &&
        { timeout 60 git -C "$repo" push -q 2>/dev/null && echo "  committed + pushed version stamp in $repo" ||
          echo "  committed version stamp in $repo (push failed, will go with the next push)"; }
    fi
  fi
  # If the app keeps its ds/ copy in git, commit that too, so a sync never leaves the repo looking half-edited.
  # ds/ is never edited by hand, and "-- paths" keeps anything else that's staged or in progress out of the commit.
  if [ -n "$repo" ] && [ -n "$(git -C "$repo" ls-files -- "$dest/ds" | head -1)" ]; then
    git -C "$repo" add -A -- "$dest/ds" 2>/dev/null || git -C "$repo" add -u -- "$dest/ds" 2>/dev/null || true
    if ! git -C "$repo" diff --cached --quiet -- "$dest/ds"; then
      git -C "$repo" -c user.name="${DS_GIT_NAME:-ds-sync}" -c user.email="${DS_GIT_EMAIL:-ds-sync@localhost}" \
        commit -q -m "Design system: files for $v" -- "$dest/ds" &&
        { timeout 60 git -C "$repo" push -q 2>/dev/null && echo "  committed + pushed the design system files in $repo" ||
          echo "  committed the design system files in $repo (not pushed, will go with the next push)"; }
    fi
  fi
  stamp_one "$dest" || echo "  couldn't write the app version stamp for $dest"
  echo "$(date '+%F %T') ${app:-app} -> $dest/ds ($(cut -c1-7 "$dest/ds/VERSION"))"
}

case "${1:-}" in
  --install)
    dest="${2:?usage: ds-sync --install <static dir> <category> <app-id>}"; cat="${3:?category}"; app="${4:?app-id}"
    fetch
    install -m 755 "$CACHE/tools/ds-sync.sh" "$BIN"
    mkdir -p "$CONF_DIR"
    printf 'APP=%q\nDEST=%q\nCATEGORY=%q\n' "$app" "$dest" "$cat" > "$CONF_DIR/$app.conf"
    echo "43 19 * * * root $BIN --all >> /var/log/ds-sync.log 2>&1" > /etc/cron.d/ds-sync
    chmod 644 /etc/cron.d/ds-sync
    command -v cron >/dev/null || command -v crond >/dev/null || \
      { command -v apt-get >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get -qq install -y cron >/dev/null && systemctl enable --now cron >/dev/null 2>&1 || true; }
    sync_one "$dest" "$cat" "$app"
    echo "registered $app: syncs nightly at 19:43"
    ;;
  --all)
    shopt -s nullglob; confs=("$CONF_DIR"/*.conf)
    [ ${#confs[@]} -eq 0 ] && { echo "no apps registered"; exit 0; }
    fetch
    # keep the installed copy of this script current, then carry on with the new one
    if [ -z "${DS_REEXEC:-}" ] && [ -f "$CACHE/tools/ds-sync.sh" ] && ! cmp -s "$CACHE/tools/ds-sync.sh" "$BIN"; then
      install -m 755 "$CACHE/tools/ds-sync.sh" "$BIN"; DS_REEXEC=1 exec "$BIN" --all
    fi
    for c in "${confs[@]}"; do ( . "$c"; sync_one "$DEST" "$CATEGORY" "$APP" ) || echo "$(date '+%F %T') failed: $c"; done
    ;;
  --stamp)
    stamp_one "${2:?usage: ds-sync --stamp <static dir>}"
    ;;
  --status)
    shopt -s nullglob
    for c in "$CONF_DIR"/*.conf; do
      ( . "$c"; v=$(cat "$DEST/ds/VERSION" 2>/dev/null || echo "missing"); t=$(stat -c %Y "$DEST/ds/VERSION" 2>/dev/null || echo 0)
        printf '%s|%s|%s|%s|%s\n' "$APP" "$DEST" "$CATEGORY" "$v" "$t" )
    done
    ;;
  ""|-h|--help) sed -n '2,16p' "$0"; exit 0 ;;
  *)
    fetch; sync_one "$1" "${2:-tools}" "${3:-}" ;;
esac
