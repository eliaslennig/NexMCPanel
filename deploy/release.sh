#!/usr/bin/env bash
# Builds a NexMCPanel release bundle: Go binaries (linux/amd64) + panel dist.
#
# Usage:  bash deploy/release.sh [version]      (default: v0.1.0)
# Output: release/nex-<version>.tar.gz plus loose binaries in release/bin/
#         for upload as individual GitHub release assets.
set -euo pipefail

VERSION="${1:-v0.1.0}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/release"
BINARIES=(nex-api nex-scheduler nex-agent nex-cli nex-shim)

cd "$ROOT"

# --- Go binaries (linux/amd64, static) ---------------------------------------
mkdir -p "$OUT/bin"
for b in "${BINARIES[@]}"; do
  echo "==> building $b ($VERSION)"
  # Stamp without the leading "v" — the API reports this verbatim and UIs
  # add the prefix themselves.
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w -X main.version=${VERSION#v}" -o "$OUT/bin/$b" "./cmd/$b"
done

# --- Panel --------------------------------------------------------------------
echo "==> building panel"
if [ ! -d apps/panel/node_modules ]; then
  (cd apps/panel && npm ci --no-audit --no-fund)
fi
(cd apps/panel && npm run build)
rm -rf "$OUT/panel"
cp -r apps/panel/dist "$OUT/panel"
# Strip CRLF: scripts must stay LF-clean for direct ./ execution on Linux.
sed 's/\r$//' deploy/install.sh > "$OUT/install.sh"
sed 's/\r$//' deploy/publish.sh > "$OUT/publish.sh"
sed 's/\r$//' deploy/nex-apply.sh > "$OUT/nex-apply.sh"
chmod +x "$OUT/install.sh" "$OUT/publish.sh" "$OUT/nex-apply.sh"

# --- Archives -----------------------------------------------------------------
tar -czf "$OUT/nex-$VERSION.tar.gz" -C "$OUT" bin panel install.sh publish.sh nex-apply.sh

cat <<EOF

Release bundle ready:
  $OUT/nex-$VERSION.tar.gz   (full bundle: bin/ + panel/ + install.sh)
  $OUT/bin/                  (loose binaries -> upload as release assets)

To publish:
  1. git tag $VERSION && git push origin $VERSION
  2. Create a GitHub release for $VERSION
  3. Upload nex-$VERSION.tar.gz AND each binary in bin/ as assets
     (install.sh downloads binaries individually from the release)
EOF
