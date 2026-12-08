package agent

import (
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/eliaslennig/NexMCPanel/internal/files"
	"github.com/eliaslennig/NexMCPanel/internal/runtime"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// serverRoot resolves the on-disk root for a server id without a full spec.
func (a *Agent) serverRoot(serverID, pinned string) (string, error) {
	if pinned != "" {
		return pinned, nil
	}
	// Server specs carry Dir, but FS requests only have the id; the agent keeps
	// a registry populated at job time. Fall back to the conventional path.
	a.mu.Lock()
	rt := a.servers[serverID]
	a.mu.Unlock()
	if rt != nil && rt.Spec != nil && rt.Spec.Dir != "" {
		return rt.Spec.Dir, nil
	}
	return runtime.EnsureServerDir(a.dataPath("servers"), serverID)
}

// chownForContainer hands a freshly written path — plus any parent
// directories the write created — to the container data uid, so the
// unprivileged server process can read and write it. Best effort.
func chownForContainer(root, rel string) {
	abs, err := files.Resolve(root, rel)
	if err != nil {
		return
	}
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return
	}
	for p := abs; ; p = filepath.Dir(p) {
		_ = os.Lchown(p, runtime.ContainerDataUID, runtime.ContainerDataGID)
		if p == filepath.Clean(rootAbs) || filepath.Dir(p) == p {
			return
		}
	}
}

// handleFSRequest executes a file operation and replies with FSResult.
func (a *Agent) handleFSRequest(ctx context.Context, req *agentprotocol.FSRequest) {
	res := &agentprotocol.FSResult{ID: req.ID}
	root, err := a.serverRoot(req.ServerID, req.Dir)
	if err != nil {
		res.Error = err.Error()
		_ = a.sendMsg(agentprotocol.MsgFSResult, "", res)
		return
	}

	switch req.Op {
	case "list":
		entries, err := files.List(root, req.Path)
		if err != nil {
			res.Error = err.Error()
			break
		}
		res.OK = true
		// Always emit a JSON array — a nil slice serializes to null and
		// crashes panel code that expects entries to be a list.
		res.Entries = []agentprotocol.FSEntry{}
		for _, e := range entries {
			info, ierr := e.Info()
			fe := agentprotocol.FSEntry{Name: e.Name(), IsDir: e.IsDir()}
			if ierr == nil {
				fe.Size = info.Size()
				fe.Modified = info.ModTime().Unix()
			}
			res.Entries = append(res.Entries, fe)
		}
	case "read":
		var data []byte
		var err error
		if req.Offset != 0 || req.Size != 0 {
			// Ranged read for large-file downloads (e.g. backup archives).
			data, err = files.ReadFileChunk(root, req.Path, req.Offset, req.Size)
		} else {
			data, err = files.ReadFile(root, req.Path)
		}
		if err != nil {
			res.Error = err.Error()
			break
		}
		res.OK = true
		res.Content = base64.StdEncoding.EncodeToString(data)
		res.Size = int64(len(data))
	case "search":
		// Recursive filename search under req.Path; results carry paths
		// relative to the server root so the panel can navigate directly.
		if strings.TrimSpace(req.Pattern) == "" {
			res.Error = "pattern required"
			break
		}
		start, err := files.Resolve(root, req.Path)
		if err != nil {
			res.Error = err.Error()
			break
		}
		if st, err := os.Stat(start); err != nil || !st.IsDir() {
			res.Error = "search path is not a directory"
			break
		}
		pat := strings.ToLower(req.Pattern)
		const maxResults = 300
		_ = filepath.WalkDir(start, func(p string, d os.DirEntry, err error) error {
			if err != nil || len(res.Entries) >= maxResults {
				return nil
			}
			rel, rerr := filepath.Rel(root, p)
			if rerr != nil {
				return nil
			}
			relSlash := filepath.ToSlash(rel)
			name := strings.ToLower(d.Name())
			if !strings.Contains(name, pat) && !strings.Contains(strings.ToLower(relSlash), pat) {
				return nil
			}
			fe := agentprotocol.FSEntry{Name: relSlash, IsDir: d.IsDir()}
			if info, ierr := d.Info(); ierr == nil {
				fe.Size = info.Size()
				fe.Modified = info.ModTime().Unix()
			}
			res.Entries = append(res.Entries, fe)
			return nil
		})
		res.OK = true
	case "stat":
		p, err := files.ResolveExisting(root, req.Path)
		if err != nil {
			res.Error = err.Error()
			break
		}
		info, err := os.Stat(p)
		if err != nil {
			res.Error = err.Error()
			break
		}
		res.OK = true
		res.IsDir = info.IsDir()
		res.Size = info.Size()
		res.Modified = info.ModTime().Unix()
	case "write":
		data, err := base64.StdEncoding.DecodeString(req.Content)
		if err != nil {
			res.Error = "invalid base64 content"
			break
		}
		if err := files.WriteFile(root, req.Path, data); err != nil {
			res.Error = err.Error()
			break
		}
		chownForContainer(root, req.Path)
		res.OK = true
	case "mkdir":
		if err := files.Mkdir(root, req.Path); err != nil {
			res.Error = err.Error()
			break
		}
		chownForContainer(root, req.Path)
		res.OK = true
	case "delete":
		if err := files.Delete(root, req.Path); err != nil {
			res.Error = err.Error()
			break
		}
		res.OK = true
	case "rename":
		if req.NewPath == "" {
			res.Error = "new_path required"
			break
		}
		if err := files.Rename(root, req.Path, req.NewPath); err != nil {
			res.Error = err.Error()
			break
		}
		res.OK = true
	default:
		res.Error = fmt.Sprintf("unsupported fs op %q", req.Op)
	}

	_ = a.sendMsg(agentprotocol.MsgFSResult, "", res)
}
