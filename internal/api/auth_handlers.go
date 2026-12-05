package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
)

// deps is the shared handler state, defined in router.go.
type registerRequest struct {
	Email       string `json:"email"`
	Username    string `json:"username"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
}

type loginRequest struct {
	Login    string `json:"login"` // email or username
	Password string `json:"password"`
}

// validEmail does a light sanity check (not full RFC 5322).
func validEmail(s string) bool {
	return strings.Contains(s, "@") && len(s) <= 254 && !strings.ContainsAny(s, " \t\n")
}

func validUsername(s string) bool {
	if len(s) < 3 || len(s) > 32 {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-') {
			return false
		}
	}
	return true
}

// handleRegister creates the FIRST user account (initial setup) or rejects
// once any user exists — afterwards accounts are managed by admins only.
func (d *deps) handleRegister(w http.ResponseWriter, r *http.Request) {
	if !d.cfg.RegistrationOpen {
		WriteError(w, http.StatusForbidden, "registration is disabled")
		return
	}
	var userCount int
	if err := d.pool.QueryRow(r.Context(), `SELECT count(*) FROM users`).Scan(&userCount); err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to check setup state")
		return
	}
	if userCount > 0 {
		WriteError(w, http.StatusForbidden, "registration is closed — ask an administrator for an invite")
		return
	}
	var req registerRequest
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	req.Username = strings.TrimSpace(req.Username)

	// Email is optional; username-only accounts are supported.
	if req.Email != "" && !validEmail(req.Email) {
		WriteError(w, http.StatusBadRequest, "invalid email")
		return
	}
	if !validUsername(req.Username) {
		WriteError(w, http.StatusBadRequest, "username must be 3-32 chars of letters, digits, _ or -")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}

	// The very first account becomes the platform admin.
	var emailArg any
	if req.Email != "" {
		emailArg = req.Email
	}
	var userID string
	err = d.pool.QueryRow(r.Context(),
		`INSERT INTO users (email, username, password_hash, display_name, is_admin)
		 VALUES ($1, $2, $3, $4, $5) RETURNING id`,
		emailArg, req.Username, hash, strings.TrimSpace(req.DisplayName), userCount == 0).
		Scan(&userID)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			WriteError(w, http.StatusConflict, "email or username already in use")
			return
		}
		WriteError(w, http.StatusInternalServerError, "failed to create account")
		return
	}

	token, err := d.sessions.CreateSession(r.Context(), userID, clientIP(r), r.UserAgent())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to create session")
		return
	}
	_, _ = d.pool.Exec(r.Context(), `UPDATE users SET last_login_at=now() WHERE id=$1`, userID)

	auth.SetSessionCookie(w, token, d.cfg.SecureCookies)
	WriteJSON(w, http.StatusCreated, map[string]any{"status": "registered"})
}

// handleSetupStatus reports whether the panel needs first-run setup
// (no users exist yet). Public endpoint used by the panel bootstrap.
func (d *deps) handleSetupStatus(w http.ResponseWriter, r *http.Request) {
	var userCount int
	if err := d.pool.QueryRow(r.Context(), `SELECT count(*) FROM users`).Scan(&userCount); err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to check setup state")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"needs_setup": userCount == 0,
	}})
}

// handleLogin authenticates and issues a session cookie.
func (d *deps) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	login := strings.ToLower(strings.TrimSpace(req.Login))
	if login == "" || req.Password == "" {
		WriteError(w, http.StatusBadRequest, "login and password are required")
		return
	}

	var (
		userID, hash, status string
	)
	err := d.pool.QueryRow(r.Context(),
		`SELECT id, password_hash, status FROM users
		 WHERE lower(email) = $1 OR lower(username) = $1`, login).
		Scan(&userID, &hash, &status)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !auth.VerifyPassword(hash, req.Password)) {
		audit.Record(r.Context(), d.pool, r, "", "auth.login_failed", "user", login, nil)
		WriteError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "login failed")
		return
	}
	if status != "active" {
		WriteError(w, http.StatusForbidden, "account is "+status)
		return
	}

	token, err := d.sessions.CreateSession(r.Context(), userID, clientIP(r), r.UserAgent())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "failed to create session")
		return
	}
	_, _ = d.pool.Exec(r.Context(), `UPDATE users SET last_login_at=now() WHERE id=$1`, userID)
	audit.Record(r.Context(), d.pool, r, userID, "auth.login", "user", userID, nil)

	auth.SetSessionCookie(w, token, d.cfg.SecureCookies)
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// handleLogout revokes the current session.
func (d *deps) handleLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(auth.SessionCookieName); err == nil {
		_ = d.sessions.RevokeSession(r.Context(), c.Value)
	}
	auth.ClearSessionCookie(w, d.cfg.SecureCookies)
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// handleMe returns the current principal plus org memberships.
func (d *deps) handleMe(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var createdAt time.Time
	var language string
	_ = d.pool.QueryRow(r.Context(), `SELECT created_at, language FROM users WHERE id=$1`, p.UserID).Scan(&createdAt, &language)

	WriteJSON(w, http.StatusOK, map[string]any{
		"id":           p.UserID,
		"username":     p.Username,
		"email":        p.Email,
		"display_name": p.DisplayName,
		"is_admin":     p.IsAdmin,
		"language":     language,
		"created_at":   createdAt,
	})
}

// handleUpdateProfile updates display name / password.
func (d *deps) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p == nil {
		WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var req struct {
		DisplayName     string `json:"display_name"`
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
		Language        string `json:"language"`
	}
	if err := DecodeJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if lang := strings.TrimSpace(req.Language); lang != "" {
		if len(lang) > 20 {
			WriteError(w, http.StatusBadRequest, "invalid language")
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE users SET language=$2, updated_at=now() WHERE id=$1`,
			p.UserID, lang)
	}
	if req.DisplayName != "" {
		_, _ = d.pool.Exec(r.Context(), `UPDATE users SET display_name=$2, updated_at=now() WHERE id=$1`,
			p.UserID, strings.TrimSpace(req.DisplayName))
	}
	if req.NewPassword != "" {
		var hash string
		if err := d.pool.QueryRow(r.Context(), `SELECT password_hash FROM users WHERE id=$1`, p.UserID).Scan(&hash); err != nil {
			WriteError(w, http.StatusInternalServerError, "failed to load user")
			return
		}
		if !auth.VerifyPassword(hash, req.CurrentPassword) {
			WriteError(w, http.StatusForbidden, "current password is incorrect")
			return
		}
		newHash, err := auth.HashPassword(req.NewPassword)
		if err != nil {
			WriteError(w, http.StatusBadRequest, err.Error())
			return
		}
		_, _ = d.pool.Exec(r.Context(), `UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1`,
			p.UserID, newHash)
		audit.Record(r.Context(), d.pool, r, p.UserID, "auth.password_change", "user", p.UserID, nil)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

func clientIP(r *http.Request) string {
	if f := r.Header.Get("X-Forwarded-For"); f != "" {
		return strings.TrimSpace(strings.Split(f, ",")[0])
	}
	return r.RemoteAddr
}
