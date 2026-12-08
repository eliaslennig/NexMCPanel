package agent

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/eliaslennig/NexMCPanel/internal/runtime"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// backupResult is returned in JobResult.Data for backup.create jobs.
type backupResult struct {
	SizeBytes  int64  `json:"size_bytes"`
	Checksum   string `json:"checksum"`
	StorageRef string `json:"storage_ref"`
}

// backupCreateJob handles backup.create jobs dispatched by the control plane.
func (a *Agent) backupCreateJob(ctx context.Context, job *agentprotocol.Job) (any, error) {
	spec := job.Server
	if spec == nil {
		return nil, errors.New("job missing server spec")
	}
	dir, err := a.serverDir(spec)
	if err != nil {
		return nil, err
	}
	backupID := job.BackupID
	if backupID == "" {
		backupID = job.ID
	}
	res, err := a.createBackup(ctx, spec.ID, dir, backupID, job.Params["world_only"] == "1", func(pct int, msg string) {
		a.reportProgress(job.ID, pct, msg)
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// backupRestoreJob handles backup.restore jobs.
func (a *Agent) backupRestoreJob(ctx context.Context, job *agentprotocol.Job) error {
	spec := job.Server
	if spec == nil {
		return errors.New("job missing server spec")
	}
	archive := job.Params["archive"]
	if archive == "" {
		return errors.New("restore job missing archive path")
	}
	// Refuse to restore while the container is running.
	name := ""
	if rt := a.getRuntime(spec.ID); rt != nil {
		name = rt.Container
	}
	if name == "" {
		name = runtime.ContainerName(spec.ID)
	}
	if h, err := a.driver.Inspect(ctx, name); err == nil && h.Status == "running" {
		return errors.New("cannot restore backup while server is running")
	}
	dir, err := a.serverDir(spec)
	if err != nil {
		return err
	}
	return a.restoreBackup(ctx, dir, archive, func(pct int, msg string) {
		a.reportProgress(job.ID, pct, msg)
	})
}

// worldIncludeRoots returns the top-level entries a world-only backup keeps:
// the level world directory plus player list files.
func worldIncludeRoots(serverDir string) map[string]bool {
	level := "world"
	if data, err := os.ReadFile(filepath.Join(serverDir, "server.properties")); err == nil {
		for _, line := range strings.Split(string(data), "\n") {
			line = strings.TrimSpace(line)
			if strings.HasPrefix(line, "level-name=") {
				if v := strings.TrimSpace(strings.TrimPrefix(line, "level-name=")); v != "" {
					level = v
				}
				break
			}
		}
	}
	roots := map[string]bool{level: true}
	for _, f := range []string{"ops.json", "whitelist.json", "usercache.json", "banned-players.json", "banned-ips.json"} {
		roots[f] = true
	}
	return roots
}

// createBackup tars.gz the server directory into the agent backups dir.
// When worldOnly is set, only the world directory and player lists are stored.
func (a *Agent) createBackup(ctx context.Context, serverID, serverDir, backupID string, worldOnly bool, progress func(int, string)) (*backupResult, error) {
	if backupID == "" {
		return nil, errors.New("backup id required")
	}
	if _, err := os.Stat(serverDir); err != nil {
		return nil, fmt.Errorf("server directory missing: %w", err)
	}
	outPath := filepath.Join(a.dataPath("backups"), backupID+".tar.gz")
	tmpPath := outPath + ".nex-tmp"

	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return nil, err
	}
	h := sha256.New()
	mw := io.MultiWriter(f, h)
	gw := gzip.NewWriter(mw)
	tw := tar.NewWriter(gw)

	var include map[string]bool
	if worldOnly {
		include = worldIncludeRoots(serverDir)
	}

	err = filepath.WalkDir(serverDir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		rel, err := filepath.Rel(serverDir, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		if include != nil {
			top := strings.SplitN(filepath.ToSlash(rel), "/", 2)[0]
			if !include[top] {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
		}
		// Never follow symlinks out of the tree.
		info, err := d.Info()
		if err != nil {
			return err
		}
		typeFlag := byte(tar.TypeReg)
		if d.IsDir() {
			typeFlag = tar.TypeDir
		} else if info.Mode()&os.ModeSymlink != 0 {
			target, err := os.Readlink(path)
			if err != nil {
				return err
			}
			// Reject symlinks escaping the server dir.
			resolved := filepath.Join(filepath.Dir(path), target)
			if !strings.HasPrefix(filepath.Clean(resolved), filepath.Clean(serverDir)+string(os.PathSeparator)) {
				return fmt.Errorf("symlink escapes server dir: %s", rel)
			}
			return tw.WriteHeader(&tar.Header{
				Name: filepath.ToSlash(rel), Typeflag: tar.TypeSymlink, Linkname: target,
				Mode: int64(info.Mode().Perm()), ModTime: info.ModTime(),
			})
		}
		hdr, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		hdr.Name = filepath.ToSlash(rel)
		hdr.Typeflag = typeFlag
		if err := tw.WriteHeader(hdr); err != nil {
			return err
		}
		if typeFlag == tar.TypeReg {
			src, err := os.Open(path)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(tw, src)
			_ = src.Close()
			if copyErr != nil {
				return copyErr
			}
		}
		return nil
	})

	cerr := tw.Close()
	gerr := gw.Close()
	ferr := f.Close()
	if err == nil {
		err = cerr
	}
	if err == nil {
		err = gerr
	}
	if err == nil {
		err = ferr
	}
	if err != nil {
		_ = os.Remove(tmpPath)
		return nil, err
	}
	if err := os.Rename(tmpPath, outPath); err != nil {
		_ = os.Remove(tmpPath)
		return nil, err
	}

	st, err := os.Stat(outPath)
	if err != nil {
		return nil, err
	}
	return &backupResult{
		SizeBytes:  st.Size(),
		Checksum:   "sha256:" + hex.EncodeToString(h.Sum(nil)),
		StorageRef: outPath,
	}, nil
}

// restoreBackup extracts a backup archive into the server directory.
// The server must be stopped; the API enforces this before dispatch.
func (a *Agent) restoreBackup(ctx context.Context, serverDir, archivePath string, progress func(int, string)) error {
	if _, err := os.Stat(archivePath); err != nil {
		return fmt.Errorf("backup archive not found: %w", err)
	}
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer f.Close()

	gz, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("invalid backup archive: %w", err)
	}
	defer gz.Close()
	tr := tar.NewReader(gz)

	cleanRoot := filepath.Clean(serverDir)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		name := filepath.FromSlash(hdr.Name)
		if name == "" || strings.HasPrefix(name, "..") || filepath.IsAbs(name) {
			return fmt.Errorf("unsafe path in backup: %q", hdr.Name)
		}
		target := filepath.Join(cleanRoot, name)
		if !strings.HasPrefix(filepath.Clean(target), cleanRoot+string(os.PathSeparator)) && filepath.Clean(target) != cleanRoot {
			return fmt.Errorf("path escapes server dir: %q", hdr.Name)
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o750); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o750); err != nil {
				return err
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hdr.Mode)&0o777)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, tr); err != nil {
				_ = out.Close()
				return err
			}
			if err := out.Close(); err != nil {
				return err
			}
		case tar.TypeSymlink:
			// Skip symlinks on restore for safety.
			continue
		default:
			continue
		}
	}
	// Restored files are root-owned (agent runs as root); the container
	// uid must own them or the server can't read its own world.
	runtime.ChownDataTree(cleanRoot)
	return nil
}
