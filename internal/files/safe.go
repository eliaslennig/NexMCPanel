// Package files implements safe path resolution for server file operations.
// All operations are confined to a server's root directory; symlinks and
// traversal attempts are rejected.
package files

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const (
	// MaxFileSize caps single-file reads/writes/uploads.
	MaxFileSize = 32 << 20 // 32 MiB
	// MaxListEntries caps directory listings.
	MaxListEntries = 5000
)

var errTraversal = errors.New("path escapes server directory")

// Resolve validates rel against root and returns the absolute path. It rejects
// absolute paths, ".." segments, NUL bytes, and paths that resolve outside root.
// The final element's symlink is NOT followed for write/delete targets beyond
// the root check performed by EvalSymlinks on the parent chain when the file exists.
func Resolve(root, rel string) (string, error) {
	if root == "" {
		return "", errors.New("empty root")
	}
	if strings.ContainsRune(rel, 0) {
		return "", errors.New("path contains NUL byte")
	}
	if filepath.IsAbs(rel) || strings.HasPrefix(rel, "/") || strings.HasPrefix(rel, "\\") {
		return "", errTraversal
	}
	// Reject any ".." path segment outright rather than silently remapping.
	for _, seg := range strings.FieldsFunc(rel, func(r rune) bool { return r == '/' || r == '\\' }) {
		if seg == ".." {
			return "", errTraversal
		}
	}
	cleanRoot, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	cleanRoot = filepath.Clean(cleanRoot)

	joined := filepath.Join(cleanRoot, filepath.FromSlash(filepath.Clean("/"+rel)))
	// filepath.Join cleans; ensure result stays under root.
	rel2, err := filepath.Rel(cleanRoot, joined)
	if err != nil || rel2 == ".." || strings.HasPrefix(rel2, ".."+string(filepath.Separator)) {
		return "", errTraversal
	}
	return joined, nil
}

// ResolveExisting resolves rel and additionally verifies the resolved path
// does not escape root via symlinks (for reads of existing files).
func ResolveExisting(root, rel string) (string, error) {
	p, err := Resolve(root, rel)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(p)
	if err != nil {
		if os.IsNotExist(err) {
			// For non-existent paths, eval the parent and rejoin the base name.
			parent := filepath.Dir(p)
			rp, err2 := filepath.EvalSymlinks(parent)
			if err2 != nil {
				return "", err2
			}
			resolved = filepath.Join(rp, filepath.Base(p))
		} else {
			return "", err
		}
	}
	cleanRoot, _ := filepath.Abs(root)
	rel2, err := filepath.Rel(cleanRoot, resolved)
	if err != nil || rel2 == ".." || strings.HasPrefix(rel2, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("%w: symlink target outside root", errTraversal)
	}
	return resolved, nil
}

// List returns directory entries for rel, capped at MaxListEntries.
func List(root, rel string) ([]os.DirEntry, error) {
	p, err := ResolveExisting(root, rel)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(p)
	if err != nil {
		return nil, err
	}
	if len(entries) > MaxListEntries {
		entries = entries[:MaxListEntries]
	}
	return entries, nil
}

// ReadFile reads up to MaxFileSize bytes from rel.
func ReadFile(root, rel string) ([]byte, error) {
	p, err := ResolveExisting(root, rel)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(p)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return nil, errors.New("path is a directory")
	}
	if info.Size() > MaxFileSize {
		return nil, fmt.Errorf("file exceeds %d byte limit", MaxFileSize)
	}
	return os.ReadFile(p)
}

// MaxChunkSize caps a single ranged read (used for backup downloads).
const MaxChunkSize = 8 << 20 // 8 MiB

// ReadFileChunk reads up to size bytes of rel starting at offset. size <= 0
// or > MaxChunkSize reads a full chunk. Returns fewer bytes at EOF.
func ReadFileChunk(root, rel string, offset, size int64) ([]byte, error) {
	p, err := ResolveExisting(root, rel)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(p)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return nil, errors.New("path is a directory")
	}
	if offset < 0 {
		offset = 0
	}
	if offset >= info.Size() {
		return []byte{}, nil
	}
	if size <= 0 || size > MaxChunkSize {
		size = MaxChunkSize
	}
	if remaining := info.Size() - offset; size > remaining {
		size = remaining
	}
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return nil, err
	}
	return io.ReadAll(io.LimitReader(f, size))
}

// WriteFile writes data to rel, creating parent directories. Existing
// symlinks pointing outside root are rejected via ResolveExisting.
func WriteFile(root, rel string, data []byte) error {
	if len(data) > MaxFileSize {
		return fmt.Errorf("content exceeds %d byte limit", MaxFileSize)
	}
	p, err := Resolve(root, rel)
	if err != nil {
		return err
	}
	// If the file exists (or is a symlink), enforce symlink containment.
	if _, err := os.Lstat(p); err == nil {
		p, err = ResolveExisting(root, rel)
		if err != nil {
			return err
		}
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o750); err != nil {
		return err
	}
	return os.WriteFile(p, data, 0o640)
}

// Mkdir creates a directory at rel.
func Mkdir(root, rel string) error {
	p, err := Resolve(root, rel)
	if err != nil {
		return err
	}
	return os.MkdirAll(p, 0o750)
}

// Delete removes the file or directory (recursively) at rel. The server
// root itself can never be deleted.
func Delete(root, rel string) error {
	if rel == "" || rel == "." || rel == "/" {
		return fmt.Errorf("refusing to delete server root")
	}
	p, err := ResolveExisting(root, rel)
	if err != nil {
		return err
	}
	// Belt & braces: never remove the resolved root itself.
	if samePath(p, root) {
		return fmt.Errorf("refusing to delete server root")
	}
	return os.RemoveAll(p)
}

func samePath(a, b string) bool {
	ca, err1 := filepath.EvalSymlinks(a)
	cb, err2 := filepath.EvalSymlinks(b)
	if err1 != nil || err2 != nil {
		return filepath.Clean(a) == filepath.Clean(b)
	}
	return ca == cb
}

// Rename moves rel to newRel within root.
func Rename(root, rel, newRel string) error {
	src, err := ResolveExisting(root, rel)
	if err != nil {
		return err
	}
	dst, err := Resolve(root, newRel)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o750); err != nil {
		return err
	}
	return os.Rename(src, dst)
}
