package auth

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	SessionCookieName = "nex_session"
	sessionTTL        = 7 * 24 * time.Hour
)

// Principal is the authenticated identity attached to a request.
type Principal struct {
	UserID      string   `json:"user_id"`
	Username    string   `json:"username"`
	Email       string   `json:"email"`
	DisplayName string   `json:"display_name"`
	IsAdmin     bool     `json:"is_admin"`
	Scopes      []string `json:"scopes,omitempty"`
	ViaToken    bool     `json:"-"`
	SessionID   string   `json:"-"`
}

type ctxKey struct{}

// FromContext returns the authenticated principal or nil.
func FromContext(ctx context.Context) *Principal {
	p, _ := ctx.Value(ctxKey{}).(*Principal)
	return p
}

func withPrincipal(ctx context.Context, p *Principal) context.Context {
	return context.WithValue(ctx, ctxKey{}, p)
}

// SessionStore manages server-side sessions backed by the sessions table.
type SessionStore struct {
	pool *pgxpool.Pool
}

func NewSessionStore(pool *pgxpool.Pool) *SessionStore {
	return &SessionStore{pool: pool}
}

// CreateSession stores a new session for the user and returns the raw token.
func (s *SessionStore) CreateSession(ctx context.Context, userID, ip, userAgent string) (string, error) {
	token, err := NewToken()
	if err != nil {
		return "", err
	}
	_, err = s.pool.Exec(ctx,
		`INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent)
		 VALUES ($1, $2, $3, $4, $5)`,
		userID, TokenHash(token), time.Now().Add(sessionTTL), ip, userAgent)
	if err != nil {
		return "", err
	}
	return token, nil
}

// ResolveSession looks up a session token and returns its principal.
func (s *SessionStore) ResolveSession(ctx context.Context, token string) (*Principal, error) {
	p := &Principal{}
	err := s.pool.QueryRow(ctx,
		`SELECT u.id, u.username, COALESCE(u.email,''), u.display_name, u.is_admin, s.id
		 FROM sessions s JOIN users u ON u.id = s.user_id
		 WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
		   AND u.status = 'active'`,
		TokenHash(token)).
		Scan(&p.UserID, &p.Username, &p.Email, &p.DisplayName, &p.IsAdmin, &p.SessionID)
	if err != nil {
		return nil, errors.New("invalid or expired session")
	}
	return p, nil
}

// RevokeSession marks a session revoked.
func (s *SessionStore) RevokeSession(ctx context.Context, token string) error {
	_, err := s.pool.Exec(ctx,
		`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1`,
		TokenHash(token))
	return err
}

// SetSessionCookie writes the session cookie on the response.
func SetSessionCookie(w http.ResponseWriter, token string, secure bool) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(sessionTTL.Seconds()),
	})
}

// ClearSessionCookie expires the session cookie.
func ClearSessionCookie(w http.ResponseWriter, secure bool) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

// resolveToken looks up an API token by its hash.
func (s *SessionStore) resolveToken(ctx context.Context, token string) (*Principal, error) {
	p := &Principal{ViaToken: true}
	err := s.pool.QueryRow(ctx,
		`SELECT u.id, u.username, COALESCE(u.email,''), u.display_name, u.is_admin, t.scopes
		 FROM api_tokens t JOIN users u ON u.id = t.user_id
		 WHERE t.token_hash = $1 AND t.revoked_at IS NULL
		   AND (t.expires_at IS NULL OR t.expires_at > now())
		   AND u.status = 'active'`,
		TokenHash(token)).
		Scan(&p.UserID, &p.Username, &p.Email, &p.DisplayName, &p.IsAdmin, &p.Scopes)
	if err != nil {
		return nil, errors.New("invalid API token")
	}
	_, _ = s.pool.Exec(ctx, `UPDATE api_tokens SET last_used_at = now() WHERE token_hash = $1`,
		TokenHash(token))
	return p, nil
}

// Middleware authenticates requests via the session cookie or an
// Authorization: Bearer <api-token> header. It never rejects by itself;
// routes must call RequireAuth to demand a principal.
func (s *SessionStore) Middleware(secureCookies bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var p *Principal
			if c, err := r.Cookie(SessionCookieName); err == nil && c.Value != "" {
				if principal, err := s.ResolveSession(r.Context(), c.Value); err == nil {
					p = principal
				}
			}
			if p == nil {
				if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
					token := strings.TrimPrefix(h, "Bearer ")
					if principal, err := s.resolveToken(r.Context(), token); err == nil {
						p = principal
					}
				}
			}
			if p != nil {
				r = r.WithContext(withPrincipal(r.Context(), p))
			}
			_ = secureCookies
			next.ServeHTTP(w, r)
		})
	}
}

// RequireAuth returns 401 when no authenticated principal is present.
func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if FromContext(r.Context()) == nil {
			http.Error(w, `{"error":"authentication required"}`, http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// HasScope reports whether the principal has a scope, is an admin, or used a
// session (sessions implicitly have full user permissions).
func HasScope(p *Principal, scope string) bool {
	if p == nil {
		return false
	}
	if p.IsAdmin || !p.ViaToken {
		return true
	}
	for _, s := range p.Scopes {
		if s == scope || s == "*" {
			return true
		}
	}
	return false
}
