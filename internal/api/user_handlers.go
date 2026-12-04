package api

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
)

// All handlers in this file are platform-admin only: they manage user
// accounts and per-server access grants.

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	p := auth.FromContext(r.Context())
	if p == nil || !p.IsAdmin {
		WriteError(w, http.StatusForbidden, "admin access required")
		return false
	}
	return true
}

type userView struct {
	ID          string     `json:"id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	IsAdmin     bool       `json:"is_admin"`
	Status      string     `json:"status"`
	CreatedAt   time.Time  `json:"created_at"`
	LastLoginAt *time.Time `json:"last_login_at,omitempty"`
}

const userColumns = `id, username, display_name, is_admin, status, created_at, last_login_at`

func scanUser(row interface{ Scan(...any) error }) (*userView, error) {
	u := &userView{}
	err := row.Scan(&u.ID, &u.Username, &u.DisplayName, &u.IsAdmin, &u.Status, &u.CreatedAt, &u.LastLoginAt)
	return u, err
}

// handleListUsers returns all accounts (admin only).
func (d *deps) handleListUsers(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	rows, err := d.pool.Query(r.Context(),
		`SELECT `+userColumns+` FROM users ORDER BY created_at`)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to list users")
		return
	}
	defer rows.Close()
	out := []userView{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		out = append(out, *u)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

type createUserRequest struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Password    string `json:"password"`
	IsAdmin     bool   `json:"is_admin"`
}

// handleCreateUser creates an account. Username + password only; email is
// not used for panel accounts.
func (d *deps) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if !requireAdmin(w, r) {
		return
	}
	var req createUserRequest
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if !validUsername(req.Username) {
		WriteError(w, http.StatusBadRequest, "username must be 3-32 chars of letters, digits, _ or -")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var id string
	err = d.pool.QueryRow(r.Context(),
		`INSERT INTO users (username, password_hash, display_name, is_admin)
		 VALUES ($1, $2, $3, $4) RETURNING id`,
		req.Username, hash, strings.TrimSpace(req.DisplayName), req.IsAdmin).Scan(&id)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			WriteError(w, http.StatusConflict, "username already in use")
			return
		}
		WriteError(w, http.StatusInternalServerError, "failed to create user")
		return
	}
	audit.Record(r.Context(), d.pool, r, p.UserID, "user.create", "user", id,
		map[string]any{"username": req.Username, "is_admin": req.IsAdmin})
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id}})
}

// handleUpdateUser edits display name, admin flag, status, or password.
func (d *deps) handleUpdateUser(w http.ResponseWriter, r *http.Request) {
	caller := auth.FromContext(r.Context())
	if !requireAdmin(w, r) {
		return
	}
	id := PathID(r, "id")
	if !ValidUUID(id) {
		WriteError(w, http.StatusBadRequest, "invalid user id")
		return
	}
	target, err := d.loadUser(r.Context(), id)
	if err != nil || target == nil {
		WriteError(w, http.StatusNotFound, "user not found")
		return
	}
	var req struct {
		DisplayName *string `json:"display_name"`
		IsAdmin     *bool   `json:"is_admin"`
		Status      *string `json:"status"`
		Password    string  `json:"password"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if id == caller.UserID && req.IsAdmin != nil && !*req.IsAdmin {
		WriteError(w, http.StatusBadRequest, "you cannot remove your own admin rights")
		return
	}
	if id == caller.UserID && req.Status != nil && *req.Status != "active" {
		WriteError(w, http.StatusBadRequest, "you cannot change your own status")
		return
	}
	if req.Status != nil {
		switch *req.Status {
		case "active", "suspended", "disabled":
		default:
			WriteError(w, http.StatusBadRequest, "invalid status")
			return
		}
	}
	if req.DisplayName != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE users SET display_name=$2, updated_at=now() WHERE id=$1`,
			id, strings.TrimSpace(*req.DisplayName))
	}
	if req.IsAdmin != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE users SET is_admin=$2, updated_at=now() WHERE id=$1`,
			id, *req.IsAdmin)
	}
	if req.Status != nil {
		_, _ = d.pool.Exec(r.Context(), `UPDATE users SET status=$2, updated_at=now() WHERE id=$1`,
			id, *req.Status)
	}
	if req.Password != "" {
		hash, err := auth.HashPassword(req.Password)
		if err != nil {
			WriteError(w, http.StatusBadRequest, err.Error())
			return
		}
		_, _ = d.pool.Exec(r.Context(),
			`UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1`, id, hash)
		// Invalidate existing sessions after a password reset.
		_, _ = d.pool.Exec(r.Context(), `UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, id)
	}
	audit.Record(r.Context(), d.pool, r, caller.UserID, "user.update", "user", id, nil)
	updated, _ := d.loadUser(r.Context(), id)
	WriteJSON(w, http.StatusOK, map[string]any{"data": updated})
}

// handleDeleteUser removes an account. Users who still own servers or nodes
// must be cleaned up first.
func (d *deps) handleDeleteUser(w http.ResponseWriter, r *http.Request) {
	caller := auth.FromContext(r.Context())
	if !requireAdmin(w, r) {
		return
	}
	id := PathID(r, "id")
	if id == caller.UserID {
		WriteError(w, http.StatusBadRequest, "you cannot delete your own account")
		return
	}
	var owned int
	_ = d.pool.QueryRow(r.Context(),
		`SELECT (SELECT count(*) FROM servers WHERE owner_id=$1)
		      + (SELECT count(*) FROM nodes WHERE owner_id=$1)`, id).Scan(&owned)
	if owned > 0 {
		WriteError(w, http.StatusConflict, "user still owns servers or nodes; delete or reassign them first")
		return
	}
	tag, err := d.pool.Exec(r.Context(), `DELETE FROM users WHERE id=$1`, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to delete user")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "user not found")
		return
	}
	audit.Record(r.Context(), d.pool, r, caller.UserID, "user.delete", "user", id, nil)
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

func (d *deps) loadUser(ctx context.Context, id string) (*userView, error) {
	row := d.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id=$1`, id)
	u, err := scanUser(row)
	if err != nil {
		return nil, err
	}
	return u, nil
}

// ---- per-server access ------------------------------------------------------

// serverAccessForUser lists servers a user can access beyond ownership,
// with their granted role.
func (d *deps) handleUserServerAccess(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	id := PathID(r, "id")
	rows, err := d.pool.Query(r.Context(),
		`SELECT m.server_id, m.role, m.permissions, s.name, s.game, s.status
		 FROM server_members m JOIN servers s ON s.id = m.server_id
		 WHERE m.user_id=$1 ORDER BY s.name`, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to load access")
		return
	}
	defer rows.Close()
	type grant struct {
		ServerID    string   `json:"server_id"`
		Name        string   `json:"name"`
		Game        string   `json:"game"`
		Status      string   `json:"status"`
		Role        string   `json:"role"`
		Permissions []string `json:"permissions"`
	}
	out := []grant{}
	for rows.Next() {
		var g grant
		if err := rows.Scan(&g.ServerID, &g.Role, &g.Permissions, &g.Name, &g.Game, &g.Status); err != nil {
			WriteError(w, http.StatusInternalServerError, "scan error")
			return
		}
		out = append(out, g)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// handleGrantServerAccess upserts a (user, server, role) grant.
func (d *deps) handleGrantServerAccess(w http.ResponseWriter, r *http.Request) {
	caller := auth.FromContext(r.Context())
	if !requireAdmin(w, r) {
		return
	}
	userID := PathID(r, "id")
	serverID := PathID(r, "serverId")
	var req struct {
		Role        string   `json:"role"`
		Permissions []string `json:"permissions"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	// Either a preset role or an explicit permission set may be supplied.
	// Every grant must include "view"; "custom" stores the explicit set.
	var perms []string
	role := req.Role
	if len(req.Permissions) > 0 {
		if !validPerms(req.Permissions) {
			WriteError(w, http.StatusBadRequest, "unknown permission")
			return
		}
		hasView := false
		for _, p := range req.Permissions {
			if p == "view" {
				hasView = true
			}
		}
		if !hasView {
			WriteError(w, http.StatusBadRequest, "permissions must include view")
			return
		}
		perms = req.Permissions
		role = "custom"
	} else {
		if req.Role != "viewer" && req.Role != "member" {
			WriteError(w, http.StatusBadRequest, "role must be viewer or member")
			return
		}
		perms = presetPerms[req.Role]
	}
	// Server owners cannot be granted a member row; ownership already implies full access.
	var ownerID string
	err := d.pool.QueryRow(r.Context(), `SELECT owner_id FROM servers WHERE id=$1`, serverID).Scan(&ownerID)
	if err != nil {
		WriteError(w, http.StatusNotFound, "server not found")
		return
	}
	if ownerID == userID {
		WriteError(w, http.StatusBadRequest, "user already owns this server")
		return
	}
	var userExists bool
	_ = d.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1)`, userID).Scan(&userExists)
	if !userExists {
		WriteError(w, http.StatusNotFound, "user not found")
		return
	}
	_, err = d.pool.Exec(r.Context(),
		`INSERT INTO server_members (server_id, user_id, role, permissions) VALUES ($1,$2,$3,$4::text[])
		 ON CONFLICT (server_id, user_id) DO UPDATE SET role=$3, permissions=$4::text[]`,
		serverID, userID, role, perms)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to grant access")
		return
	}
	audit.Record(r.Context(), d.pool, r, caller.UserID, "access.grant", "server", serverID,
		map[string]any{"user": userID, "role": role, "permissions": perms})
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// handleRevokeServerAccess removes a (user, server) grant.
func (d *deps) handleRevokeServerAccess(w http.ResponseWriter, r *http.Request) {
	caller := auth.FromContext(r.Context())
	if !requireAdmin(w, r) {
		return
	}
	userID := PathID(r, "id")
	serverID := PathID(r, "serverId")
	tag, err := d.pool.Exec(r.Context(),
		`DELETE FROM server_members WHERE server_id=$1 AND user_id=$2`, serverID, userID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to revoke access")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "no access grant found")
		return
	}
	audit.Record(r.Context(), d.pool, r, caller.UserID, "access.revoke", "server", serverID,
		map[string]any{"user": userID})
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}
