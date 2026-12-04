package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nex-sh/nex/internal/audit"
	"github.com/nex-sh/nex/internal/auth"
	"github.com/nex-sh/nex/internal/organizations"
)

type orgResponse struct {
	organizations.Organization
	Role string `json:"role"`
}

// listUserOrgs returns orgs with the caller's role.
func listUserOrgs(ctx context.Context, pool *pgxpool.Pool, userID string) ([]orgResponse, error) {
	orgs, err := organizations.ListForUser(ctx, pool, userID)
	if err != nil {
		return nil, err
	}
	out := make([]orgResponse, 0, len(orgs))
	for _, o := range orgs {
		role, err := organizations.Role(ctx, pool, o.ID, userID)
		if err != nil {
			return nil, err
		}
		out = append(out, orgResponse{Organization: o, Role: role})
	}
	return out, nil
}

func createOrg(ctx context.Context, pool *pgxpool.Pool, ownerID, name, slug string) (*organizations.Organization, error) {
	return organizations.Create(ctx, pool, ownerID, name, slug)
}

// orgRole returns the caller's role in orgID, enforcing admin bypass.
func (d *deps) orgRole(r *http.Request, orgID string) (string, bool) {
	p := auth.FromContext(r.Context())
	if p == nil {
		return "", false
	}
	if p.IsAdmin {
		return "owner", true
	}
	role, err := organizations.Role(r.Context(), d.pool, orgID, p.UserID)
	if err != nil || role == "" {
		return "", false
	}
	return role, true
}

// requireOrgRole writes an error and returns false when unauthorized.
func (d *deps) requireOrgRole(w http.ResponseWriter, r *http.Request, orgID, minRole string) (string, bool) {
	role, ok := d.orgRole(r, orgID)
	if !ok {
		WriteError(w, http.StatusForbidden, "not a member of this organization")
		return "", false
	}
	if !organizations.HasRole(role, minRole) {
		WriteError(w, http.StatusForbidden, "insufficient role (requires "+minRole+")")
		return "", false
	}
	return role, true
}

// handleListOrgs returns orgs the caller belongs to.
func (d *deps) handleListOrgs(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	orgs, err := listUserOrgs(r.Context(), d.pool, p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to load organizations")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": orgs})
}

// handleCreateOrg creates an organization.
func (d *deps) handleCreateOrg(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var req struct {
		Name string `json:"name"`
		Slug string `json:"slug"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	o, err := createOrg(r.Context(), d.pool, p.UserID, req.Name, req.Slug)
	if err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	audit.Record(r.Context(), d.pool, r, o.ID, p.UserID, "org.create", "organization", o.ID, nil)
	WriteJSON(w, http.StatusCreated, map[string]any{"data": o})
}

// handleGetOrg returns org details with members.
func (d *deps) handleGetOrg(w http.ResponseWriter, r *http.Request) {
	orgID := PathID(r, "id")
	if _, ok := d.requireOrgRole(w, r, orgID, "viewer"); !ok {
		return
	}
	var o organizations.Organization
	err := d.pool.QueryRow(r.Context(),
		`SELECT id, name, slug, owner_id, created_at FROM organizations WHERE id=$1`, orgID).
		Scan(&o.ID, &o.Name, &o.Slug, &o.OwnerID, &o.CreatedAt)
	if err != nil {
		WriteError(w, http.StatusNotFound, "organization not found")
		return
	}
	members, err := organizations.Members(r.Context(), d.pool, orgID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to load members")
		return
	}
	// Enrich members with usernames.
	type memberView struct {
		UserID   string `json:"user_id"`
		Username string `json:"username"`
		Role     string `json:"role"`
	}
	views := make([]memberView, 0, len(members))
	for _, m := range members {
		var uname string
		_ = d.pool.QueryRow(r.Context(), `SELECT username FROM users WHERE id=$1`, m.UserID).Scan(&uname)
		views = append(views, memberView{UserID: m.UserID, Username: uname, Role: m.Role})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": o, "members": views})
}

// handleAddMember adds or updates a membership.
func (d *deps) handleAddMember(w http.ResponseWriter, r *http.Request) {
	orgID := PathID(r, "id")
	if _, ok := d.requireOrgRole(w, r, orgID, "admin"); !ok {
		return
	}
	var req struct {
		Username string `json:"username"`
		Email    string `json:"email"`
		Role     string `json:"role"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Role == "" {
		req.Role = "member"
	}
	var userID string
	err := d.pool.QueryRow(r.Context(),
		`SELECT id FROM users WHERE lower(username)=$1 OR lower(email)=$2`,
		strings.ToLower(req.Username), strings.ToLower(req.Email)).Scan(&userID)
	if err != nil {
		WriteError(w, http.StatusNotFound, "user not found")
		return
	}
	if err := organizations.AddMember(r.Context(), d.pool, orgID, userID, req.Role); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	audit.Record(r.Context(), d.pool, r, orgID, auth.FromContext(r.Context()).UserID,
		"org.member_add", "user", userID, map[string]any{"role": req.Role})
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// handleRemoveMember removes a membership.
func (d *deps) handleRemoveMember(w http.ResponseWriter, r *http.Request) {
	orgID := PathID(r, "id")
	caller := auth.FromContext(r.Context())
	if _, ok := d.requireOrgRole(w, r, orgID, "admin"); !ok {
		return
	}
	target := PathID(r, "userId")
	// Prevent removing the org owner.
	var ownerID string
	_ = d.pool.QueryRow(r.Context(), `SELECT owner_id FROM organizations WHERE id=$1`, orgID).Scan(&ownerID)
	if ownerID == target {
		WriteError(w, http.StatusBadRequest, "cannot remove the organization owner")
		return
	}
	if err := organizations.RemoveMember(r.Context(), d.pool, orgID, target); err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to remove member")
		return
	}
	audit.Record(r.Context(), d.pool, r, orgID, caller.UserID, "org.member_remove", "user", target, nil)
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}
