#!/usr/bin/env bash
# site-release.sh — publish a built release into the website mirror at
# apps/site/public/releases/ (served by Vercel at nexmcpanel.xyz/releases).
#
# Usage (run from repo root, after deploy/release.sh <version>):
#   bash deploy/site-release.sh v0.3.0 release/
#
# Afterwards: git add apps/site/public/releases && git commit && git push
# → Vercel deploys the files automatically.
set -euo pipefail

VERSION="${1:?usage: site-release.sh <version> <srcdir>}"
SRC="${2:?usage: site-release.sh <version> <srcdir>}"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$REPO_ROOT/apps/site/public/releases"
VDIR="$DEST/$VERSION"

[ -f "$SRC/bin/nex-api" ] || { echo "error: $SRC/bin/nex-api not found — run deploy/release.sh first"; exit 1; }
[ -d "$SRC/panel" ] || { echo "error: $SRC/panel not found"; exit 1; }

mkdir -p "$VDIR"

# Binaries (panel UI itself ships as panel.tar.gz like on the VPS publisher)
for b in nex-api nex-agent nex-cli nex-scheduler nex-shim; do
  [ -f "$SRC/bin/$b" ] && cp "$SRC/bin/$b" "$VDIR/$b"
done

# Panel tarball: top-level "panel/" dir, same layout publish.sh produces
TMP="$(mktemp -d)"
mkdir -p "$TMP/panel"
cp -r "$SRC/panel/." "$TMP/panel/"
tar -czf "$VDIR/panel.tar.gz" -C "$TMP" panel
rm -rf "$TMP"

# Full bundle for install.sh downloads
cp "$SRC/nex-$VERSION.tar.gz" "$VDIR/nex-$VERSION.tar.gz" 2>/dev/null || true

# install.sh + publish.sh + nex-apply helper at releases root (stable URLs)
sed 's/\r$//' "$REPO_ROOT/deploy/install.sh" > "$DEST/install.sh"
[ -f "$SRC/publish.sh" ] && sed 's/\r$//' "$SRC/publish.sh" > "$DEST/publish.sh" || true
sed 's/\r$//' "$REPO_ROOT/deploy/nex-apply.sh" > "$DEST/nex-apply.sh"
chmod +x "$DEST/install.sh" "$DEST/publish.sh" "$DEST/nex-apply.sh" 2>/dev/null || true

# manifest.json with sha256 + size for every artifact (pure bash)
VDIR="$VDIR" VERSION="$VERSION" bash -s <<'EOF'
set -euo pipefail
entry() { # name path
  local name="$1" path="$2" fp="$VDIR/$2"
  [ -f "$fp" ] || return 0
  local sum size
  sum="$(sha256sum "$fp" | awk '{print $1}')"
  size="$(stat -c %s "$fp")"
  printf '    "%s": {"path": "%s", "sha256": "%s", "size": %s}%s\n' \
    "$name" "$path" "$sum" "$size" "$3"
}
{
  printf '{\n  "version": "%s",\n  "released_at": "%s",\n  "notes": "",\n  "files": {\n' \
    "$VERSION" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  first=1
  for pair in "nex-api nex-api" "nex-agent nex-agent" "nex-shim nex-shim" "panel panel.tar.gz"; do
    set -- $pair
    if [ -f "$VDIR/$2" ]; then
      [ $first -eq 0 ] && printf ',\n'
      first=0
      entry "$1" "$2" ""
    fi
  done
  printf '\n  }\n}\n'
} > "$VDIR/manifest.json"
EOF

# latest pointer (atomic-ish: write temp + move)
printf '%s\n' "$VERSION" > "$DEST/latest.tmp"
mv "$DEST/latest.tmp" "$DEST/latest"

echo "published $VERSION -> apps/site/public/releases/"
echo "next: git add apps/site/public/releases && git commit && git push"
