package files

import (
	"os"
	"path/filepath"
	"testing"
)

func setupRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestResolveRejectsTraversal(t *testing.T) {
	root := setupRoot(t)
	bad := []string{
		"../etc/passwd",
		"../../windows/system32",
		"sub/../../escape",
		"..",
		"/etc/passwd",
		"C:\\Windows\\System32",
		"sub/../../../x",
		"a\x00b",
	}
	for _, rel := range bad {
		if _, err := Resolve(root, rel); err == nil {
			t.Errorf("expected rejection for %q", rel)
		}
	}
}

func TestResolveAllowsNormalPaths(t *testing.T) {
	root := setupRoot(t)
	for _, rel := range []string{".", "server.properties", "sub/file.txt", "a/b/c.txt"} {
		p, err := Resolve(root, rel)
		if err != nil {
			t.Errorf("unexpected rejection for %q: %v", rel, err)
			continue
		}
		if !filepath.IsAbs(p) {
			t.Errorf("expected absolute path for %q", rel)
		}
	}
}

func TestWriteReadRoundtrip(t *testing.T) {
	root := setupRoot(t)
	data := []byte("hello nex")
	if err := WriteFile(root, "config/server.properties", data); err != nil {
		t.Fatalf("write: %v", err)
	}
	got, err := ReadFile(root, "config/server.properties")
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if string(got) != string(data) {
		t.Fatalf("content mismatch: %q", got)
	}
}

func TestSymlinkEscapeRejected(t *testing.T) {
	root := setupRoot(t)
	outside := t.TempDir()
	secret := filepath.Join(outside, "secret.txt")
	if err := os.WriteFile(secret, []byte("top secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link.txt")
	if err := os.Symlink(secret, link); err != nil {
		t.Skip("symlinks not supported on this platform")
	}
	if _, err := ReadFile(root, "link.txt"); err == nil {
		t.Fatal("expected symlink escape to be rejected")
	}
}

func TestDeleteNonEmptyDirFails(t *testing.T) {
	root := setupRoot(t)
	if err := os.WriteFile(filepath.Join(root, "sub", "f.txt"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Delete(root, "sub"); err == nil {
		t.Fatal("expected non-empty dir delete to fail")
	}
	if err := Delete(root, "sub/f.txt"); err != nil {
		t.Fatalf("file delete: %v", err)
	}
}

func TestFileSizeLimit(t *testing.T) {
	root := setupRoot(t)
	big := make([]byte, MaxFileSize+1)
	if err := WriteFile(root, "big.bin", big); err == nil {
		t.Fatal("expected oversized write to fail")
	}
}
