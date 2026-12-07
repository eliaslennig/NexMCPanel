#!/usr/bin/env bash
# Publishes a NexMCPanel release into the self-hosted release repository that
# the in-panel updater reads (default /opt/nex/releases).
#
# Usage (run on the panel host, or anywhere with write access to the dir):
#   sudo ./deploy/publish.sh v0.2.0 release/ ["release notes"]
#
# <srcdir> is the output of deploy/release.sh and must contain:
#   bin/nex-api, bin/nex-agent, panel/   (built panel dist)
#
# Layout created:
#   $RELEASES_DIR/<version>/nex-api
#   $RELEASES_DIR/<version>/nex-agent
#   $RELEASES_DIR/<version>/panel.tar.gz   (top-level "panel/" dir)
#   $RELEASES_DIR/<version>/manifest.json  (sha256 + sizes)
#   $RELEASES_DIR/latest                    -> "<version>"
set -euo pipefail

VERSION="${1:-}"
SRC="${2:-}"
NOTES="${3:-}"
RELEASES_DIR="${NEX_RELEASES_DIR:-/opt/nex/releases}"

[ -n "$VERSION" ] && [ -n "$SRC" ] || {
  echo "usage: $0 <version> <release-src-dir> [notes]" >&2; exit 2; }
case "$VERSION" in v*) ;; *) VERSION="v$VERSION";; esac
[ -f "$SRC/bin/nex-api" ] || { echo "missing $SRC/bin/nex-api (run deploy/release.sh first)" >&2; exit 1; }
[ -f "$SRC/bin/nex-agent" ] || { echo "missing $SRC/bin/nex-agent" >&2; exit 1; }
[ -d "$SRC/panel" ] || { echo "missing $SRC/panel" >&2; exit 1; }

DEST="$RELEASES_DIR/$VERSION"
mkdir -p "$DEST"

echo "==> staging $VERSION into $DEST"
cp "$SRC/bin/nex-api" "$DEST/nex-api"
cp "$SRC/bin/nex-agent" "$DEST/nex-agent"
chmod 0755 "$DEST/nex-api" "$DEST/nex-agent"
if [ -f "$SRC/bin/nex-shim" ]; then
  cp "$SRC/bin/nex-shim" "$DEST/nex-shim"
  chmod 0755 "$DEST/nex-shim"
fi

# panel.tar.gz with a top-level "panel/" directory (matches applyPanel).
TAR_TMP="$(mktemp -d)"
trap 'rm -rf "$TAR_TMP"' EXIT
mkdir -p "$TAR_TMP/panel"
cp -a "$SRC/panel/." "$TAR_TMP/panel/"
tar -czf "$DEST/panel.tar.gz" -C "$TAR_TMP" panel
rm -rf "$TAR_TMP"
trap - EXIT

# manifest.json with sha256 + sizes for all components.
sha() { sha256sum "$1" | awk '{print $1}'; }
size() { stat -c %s "$1"; }

API_SUM="$(sha "$DEST/nex-api")";      API_SIZE="$(size "$DEST/nex-api")"
AGT_SUM="$(sha "$DEST/nex-agent")";   AGT_SIZE="$(size "$DEST/nex-agent")"
PNL_SUM="$(sha "$DEST/panel.tar.gz")"; PNL_SIZE="$(size "$DEST/panel.tar.gz")"

SHIM_ENTRY=""
if [ -f "$DEST/nex-shim" ]; then
  SHIM_SUM="$(sha "$DEST/nex-shim")"; SHIM_SIZE="$(size "$DEST/nex-shim")"
  SHIM_ENTRY="    \"nex-shim\": {\"path\": \"nex-shim\", \"sha256\": \"$SHIM_SUM\", \"size\": $SHIM_SIZE},"
fi

cat > "$DEST/manifest.json" <<EOF
{
  "version": "$VERSION",
  "released_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "notes": $(python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$NOTES" 2>/dev/null || printf '""'),
  "files": {
    "nex-api":   {"path": "nex-api",   "sha256": "$API_SUM", "size": $API_SIZE},
    "nex-agent": {"path": "nex-agent", "sha256": "$AGT_SUM", "size": $AGT_SIZE},
$SHIM_ENTRY
    "panel":     {"path": "panel.tar.gz", "sha256": "$PNL_SUM", "size": $PNL_SIZE}
  }
}
EOF

# Atomic "latest" pointer.
echo "$VERSION" > "$DEST/../latest.tmp"
mv "$DEST/../latest.tmp" "$RELEASES_DIR/latest"

# Full install bundle nex-<version>.tar.gz (bin/ + panel/ + scripts) so
# install.sh works with --release-base <site>/releases — no GitHub needed.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)" || SCRIPT_DIR="."
BUNDLE_TMP="$(mktemp -d)"
mkdir -p "$BUNDLE_TMP/bin"
cp "$SRC"/bin/nex-api "$SRC"/bin/nex-agent "$BUNDLE_TMP/bin/"
for b in nex-cli nex-scheduler nex-shim; do
  [ -f "$SRC/bin/$b" ] && cp "$SRC/bin/$b" "$BUNDLE_TMP/bin/"
done
mkdir -p "$BUNDLE_TMP/panel"
cp -a "$SRC/panel/." "$BUNDLE_TMP/panel/"
[ -f "$SCRIPT_DIR/install.sh" ] && sed 's/\r$//' "$SCRIPT_DIR/install.sh" > "$BUNDLE_TMP/install.sh"
[ -f "$SCRIPT_DIR/publish.sh" ] && sed 's/\r$//' "$SCRIPT_DIR/publish.sh" > "$BUNDLE_TMP/publish.sh"
tar -czf "$DEST/nex-$VERSION.tar.gz" -C "$BUNDLE_TMP" bin panel install.sh publish.sh 2>/dev/null \
  || tar -czf "$DEST/nex-$VERSION.tar.gz" -C "$BUNDLE_TMP" bin panel
rm -rf "$BUNDLE_TMP"

# Top-level install.sh so `curl <base>/install.sh | sudo bash` works.
if [ -f "$SCRIPT_DIR/install.sh" ]; then
  sed 's/\r$//' "$SCRIPT_DIR/install.sh" > "$RELEASES_DIR/install.sh"
  chmod +x "$RELEASES_DIR/install.sh"
fi

echo "published $VERSION -> $DEST"
echo "latest -> $VERSION"
echo "install via: curl -fsSL <panel-url>/releases/install.sh | sudo bash"
echo "  (install.sh resolves 'latest' from <release-base>/<version>/; pass"
echo "   --release-base http://<panel>/releases for fully self-hosted installs)"
