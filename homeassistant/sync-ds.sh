#!/bin/sh
# Refresh Home Assistant's copy of the design system in /config/www/ds. Run nightly by an automation.
# Downloads to a side folder, checks it, then swaps it in, so a failed download leaves the old copy alone.
# Only css/, fonts/, glyphs/ and brand/ are updated: the dashboard card itself is put in by hand (see README.md).
set -eu
WWW="${1:-/config/www}" REPO="${DS_REPO:-https://github.com/Wazzabooth1/design-system.git}"
old=$(cat "$WWW/ds/VERSION" 2>/dev/null || true)
new=$(timeout 15 git ls-remote "$REPO" refs/heads/main | cut -f1)
[ -n "$new" ] || { echo "couldn't read the design-system repo" >&2; exit 1; }
[ "$new" != "$old" ] || { echo "already on $(echo "$new" | cut -c1-7)"; exit 0; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp" "$WWW/ds.new"' EXIT
timeout 40 git clone -q --depth 1 --branch main "$REPO" "$tmp/repo"
cd "$tmp/repo"
grep -q -- '--accent' css/tokens.css && grep -q '\.card' css/components.css && [ -s glyphs/icons.svg ] ||
  { echo "the download doesn't look like the design system, keeping the old copy" >&2; exit 1; }
rm -rf "$WWW/ds.new"; mkdir -p "$WWW/ds.new"
cp -r css fonts glyphs "$WWW/ds.new/"; cp -r brand/homeassistant "$WWW/ds.new/brand"
git rev-parse HEAD > "$WWW/ds.new/VERSION"
rm -rf "$WWW/ds.old"; [ ! -d "$WWW/ds" ] || mv "$WWW/ds" "$WWW/ds.old"
mv "$WWW/ds.new" "$WWW/ds"; rm -rf "$WWW/ds.old"
echo "updated to $(cut -c1-7 "$WWW/ds/VERSION")"
