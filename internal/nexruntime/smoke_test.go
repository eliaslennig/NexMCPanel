package nexruntime

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// Smoke test: pull a tiny public image end-to-end (registry auth, manifest,
// blobs, layer extraction). Requires network; skipped by default.
func TestPullSmoke(t *testing.T) {
	if os.Getenv("NEX_SMOKE") == "" {
		t.Skip("set NEX_SMOKE=1 to run")
	}
	root := t.TempDir()
	s := newImageStore(root)
	img, err := s.ensure(context.Background(), "alpine:3.20", func(m string) { t.Log(m) })
	if err != nil {
		t.Fatalf("pull: %v", err)
	}
	if img.Rootfs == "" {
		t.Fatal("empty rootfs")
	}
	// Count extracted entries for debugging.
	count := 0
	_ = filepath.Walk(img.Rootfs, func(_ string, _ os.FileInfo, err error) error {
		if err == nil {
			count++
		}
		return nil
	})
	t.Logf("rootfs entries: %d", count)
	// Spot-check regular files (symlinks need privileges on Windows).
	for _, p := range []string{"bin/busybox", "etc/alpine-release"} {
		if _, err := os.Stat(filepath.Join(img.Rootfs, p)); err != nil {
			t.Fatalf("missing %s in rootfs: %v", p, err)
		}
	}
	t.Logf("image ok: ref=%s digest=%s rootfs=%s", img.Ref, img.Digest, img.Rootfs)
}
