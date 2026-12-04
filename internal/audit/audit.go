// Package audit records security-relevant events.
package audit

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Record inserts an audit event. It is intentionally fire-and-forget safe:
// callers may ignore the error for non-critical paths, but should log it.
func Record(ctx context.Context, pool *pgxpool.Pool, r *http.Request, orgID, userID, action, resType, resID string, metadata map[string]any) {
	var metaJSON string
	if metadata != nil {
		if b, err := json.Marshal(metadata); err == nil {
			metaJSON = string(b)
		}
	}
	var ip, ua string
	if r != nil {
		ip = clientIP(r)
		ua = r.UserAgent()
	}
	_, _ = pool.Exec(ctx,
		`INSERT INTO audit_events (org_id, user_id, action, resource_type, resource_id, ip_address, user_agent, metadata)
		 VALUES (NULLIF($1,'')::uuid, NULLIF($2,'')::uuid, $3, $4, $5, $6, $7, COALESCE(NULLIF($8,'')::jsonb,'{}'))`,
		orgID, userID, action, resType, resID, ip, ua, metaJSON)
}

func clientIP(r *http.Request) string {
	if f := r.Header.Get("X-Forwarded-For"); f != "" {
		return f
	}
	return r.RemoteAddr
}
