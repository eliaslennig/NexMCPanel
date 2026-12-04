package api

import (
	"context"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/eliaslennig/NexMCPanel/internal/auth"
)

// Granular per-server permissions enforced by the API. Owners and platform
// admins implicitly hold every permission.
var serverPermList = []string{
	"view",     // see the server, stats, console output, read files, list backups
	"console",  // send commands to the server console
	"power",    // start / stop / restart / kill
	"files",    // create, edit, upload, rename and delete files
	"backups",  // create, restore and delete backups
	"players",  // edit ops.json and whitelist.json
	"settings", // rename, change memory/env, edit description
	"delete",   // delete the server
}

var permSetAll = func() map[string]bool {
	m := map[string]bool{}
	for _, p := range serverPermList {
		m[p] = true
	}
	return m
}()

// presetPerms maps the role presets offered in the UI to permission sets.
var presetPerms = map[string][]string{
	"viewer": {"view"},
	"member": {"view", "console", "power", "files", "backups", "players", "settings", "delete"},
}

func validPerms(perms []string) bool {
	for _, p := range perms {
		ok := false
		for _, known := range serverPermList {
			if p == known {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	return true
}

func hasPerm(set map[string]bool, perm string) bool {
	return set[perm]
}

// serverPerms resolves the caller's permission set on a server. Owners and
// platform admins get everything; server_members rows supply the granted set
// (explicit permissions, or the preset implied by their role).
func serverPerms(ctx context.Context, pool *pgxpool.Pool, s *serverView, p *auth.Principal) map[string]bool {
	if p == nil {
		return map[string]bool{}
	}
	if p.IsAdmin || s.OwnerID == p.UserID {
		out := map[string]bool{}
		for k := range permSetAll {
			out[k] = true
		}
		return out
	}
	var role string
	var perms []string
	_ = pool.QueryRow(ctx,
		`SELECT role, permissions FROM server_members WHERE server_id=$1 AND user_id=$2`,
		s.ID, p.UserID).Scan(&role, &perms)
	if role == "" {
		return map[string]bool{}
	}
	if len(perms) == 0 {
		if preset, ok := presetPerms[role]; ok {
			perms = preset
		} else {
			perms = presetPerms["viewer"]
		}
	}
	out := map[string]bool{}
	for _, perm := range perms {
		out[perm] = true
	}
	return out
}

// requireServerPerm loads the server and checks that the caller holds the
// given permission. Returns the server and the caller's full permission set.
func (d *deps) requireServerPerm(w http.ResponseWriter, r *http.Request, perm string) (*serverView, map[string]bool, bool) {
	id := PathID(r, "id")
	if !ValidUUID(id) {
		WriteError(w, http.StatusBadRequest, "invalid server id")
		return nil, nil, false
	}
	s, err := d.loadServer(r.Context(), id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to load server")
		return nil, nil, false
	}
	if s == nil {
		WriteError(w, http.StatusNotFound, "server not found")
		return nil, nil, false
	}
	p := auth.FromContext(r.Context())
	perms := serverPerms(r.Context(), d.pool, s, p)
	if !hasPerm(perms, perm) {
		WriteError(w, http.StatusForbidden, "not authorized")
		return nil, nil, false
	}
	return s, perms, true
}
