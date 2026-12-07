#!/usr/bin/env bash
# nex-apply — privileged helper for the NexMCPanel in-panel updater.
#
# Installed root-owned at /usr/local/sbin/nex-apply and invoked by the
# unprivileged nex-api service via passwordless sudo:
#   nex ALL=(root) NOPASSWD: /usr/local/sbin/nex-apply
#
# Performs the filesystem swaps and service restarts the nex user cannot
# do itself, so updates work regardless of directory ownership.
#
# Usage:
#   nex-apply binary <nex-api|nex-agent|nex-shim> <src-file>
#   nex-apply panel <panel.tar.gz>
#   nex-apply rollback-binary <nex-api|nex-agent|nex-shim>
#   nex-apply rollback-panel
set -euo pipefail

BIN_DIR=/opt/nex/bin
PANEL_DIR=/opt/nex/panel

restart_unit() {
  local unit="$1.service"
  if [ "$1" = "nex-api" ]; then
    # Restarting nex-api kills the API request that triggered this; defer
    # so the HTTP response can flush first. The orphaned subshell survives.
    ( sleep 2; systemctl restart "$unit" >/dev/null 2>&1 ) &
  else
    systemctl restart "$unit"
  fi
}

cmd="${1:-}"
case "$cmd" in
  binary)
    comp="${2:?component required}"
    src="${3:?source file required}"
    case "$comp" in nex-api|nex-agent|nex-shim) ;; *) echo "nex-apply: bad component '$comp'" >&2; exit 2 ;; esac
    target="$BIN_DIR/$comp"
    stage="$target.new"
    install -m 0755 "$src" "$stage"
    [ -s "$stage" ] || { rm -f "$stage"; echo "nex-apply: staged binary is empty" >&2; exit 1; }
    if [ -f "$target" ]; then cp -a "$target" "$target.bak"; fi
    mv -f "$stage" "$target"
    # nex-shim has no service: running shims keep their old inode, new
    # container starts pick up the new binary automatically.
    if [ "$comp" != "nex-shim" ]; then restart_unit "$comp"; fi
    echo "installed $comp"
    ;;
  panel)
    src="${2:?panel.tar.gz required}"
    tmp="$(mktemp -d /opt/nex/.panel-new-XXXXXX)"
    if ! tar -xzf "$src" -C "$tmp"; then
      rm -rf "$tmp"; echo "nex-apply: cannot extract panel archive" >&2; exit 1
    fi
    if [ ! -f "$tmp/panel/index.html" ]; then
      rm -rf "$tmp"; echo "nex-apply: panel archive missing index.html" >&2; exit 1
    fi
    bak="$PANEL_DIR.bak"
    rm -rf "$bak"
    if [ -d "$PANEL_DIR" ]; then mv "$PANEL_DIR" "$bak"; fi
    if ! mv "$tmp/panel" "$PANEL_DIR"; then
      [ -d "$bak" ] && mv "$bak" "$PANEL_DIR"
      rm -rf "$tmp"; echo "nex-apply: panel swap failed" >&2; exit 1
    fi
    rm -rf "$tmp"
    chown -R nex:nex "$PANEL_DIR" 2>/dev/null || true
    echo "panel updated (previous kept at $bak)"
    ;;
  rollback-binary)
    comp="${2:?component required}"
    case "$comp" in nex-api|nex-agent|nex-shim) ;; *) echo "nex-apply: bad component '$comp'" >&2; exit 2 ;; esac
    target="$BIN_DIR/$comp"
    bak="$target.bak"
    [ -f "$bak" ] || { echo "nex-apply: no backup for $comp" >&2; exit 1; }
    install -m 0755 "$bak" "$target"
    if [ "$comp" != "nex-shim" ]; then restart_unit "$comp"; fi
    echo "rolled back $comp"
    ;;
  rollback-panel)
    bak="$PANEL_DIR.bak"
    [ -d "$bak" ] || { echo "nex-apply: no panel backup" >&2; exit 1; }
    cur="$PANEL_DIR.failed"
    rm -rf "$cur"
    [ -d "$PANEL_DIR" ] && mv "$PANEL_DIR" "$cur"
    mv "$bak" "$PANEL_DIR"
    chown -R nex:nex "$PANEL_DIR" 2>/dev/null || true
    echo "panel rolled back"
    ;;
  *)
    echo "usage: nex-apply binary|panel|rollback-binary|rollback-panel ..." >&2
    exit 2
    ;;
esac
