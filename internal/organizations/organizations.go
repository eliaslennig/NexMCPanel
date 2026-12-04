// Package organizations manages organizations, memberships, and role checks.
package organizations

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var slugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$`)

// Roles ordered from least to most privileged.
var roleRank = map[string]int{
	"viewer": 1,
	"member": 2,
	"admin":  3,
	"owner":  4,
}

type Organization struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Slug      string    `json:"slug"`
	OwnerID   string    `json:"owner_id"`
	CreatedAt time.Time `json:"created_at"`
}

type Membership struct {
	OrgID  string `json:"org_id"`
	UserID string `json:"user_id"`
	Role   string `json:"role"`
}

// Slugify converts a name into a URL-safe slug.
func Slugify(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			return r
		case r == ' ' || r == '-' || r == '_':
			return '-'
		default:
			return -1
		}
	}, s)
	s = regexp.MustCompile(`-+`).ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if len(s) > 60 {
		s = s[:60]
	}
	return s
}

func validSlug(slug string) bool { return slugRe.MatchString(slug) }

// Create creates an organization and makes the user its owner.
func Create(ctx context.Context, pool *pgxpool.Pool, ownerID, name, slug string) (*Organization, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 128 {
		return nil, errors.New("organization name must be 1-128 characters")
	}
	if slug == "" {
		slug = Slugify(name)
	}
	if !validSlug(slug) {
		return nil, errors.New("invalid organization slug")
	}
	o := &Organization{}
	err := pool.QueryRow(ctx,
		`INSERT INTO organizations (name, slug, owner_id) VALUES ($1, $2, $3)
		 RETURNING id, name, slug, owner_id, created_at`,
		name, slug, ownerID).
		Scan(&o.ID, &o.Name, &o.Slug, &o.OwnerID, &o.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("create organization: %w", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')`,
		o.ID, ownerID); err != nil {
		return nil, fmt.Errorf("create owner membership: %w", err)
	}
	return o, nil
}

// Role returns the user's role in the org, or "" if not a member.
func Role(ctx context.Context, pool *pgxpool.Pool, orgID, userID string) (string, error) {
	var role string
	err := pool.QueryRow(ctx,
		`SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2`,
		orgID, userID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return role, err
}

// HasRole reports whether the user's role meets the minimum required rank.
func HasRole(role, min string) bool {
	return roleRank[role] >= roleRank[min] && roleRank[min] > 0
}

// CanManage reports whether role can perform admin-level org operations.
func CanManage(role string) bool { return HasRole(role, "admin") }

// ListForUser returns organizations the user belongs to.
func ListForUser(ctx context.Context, pool *pgxpool.Pool, userID string) ([]Organization, error) {
	rows, err := pool.Query(ctx,
		`SELECT o.id, o.name, o.slug, o.owner_id, o.created_at
		 FROM organizations o JOIN memberships m ON m.org_id = o.id
		 WHERE m.user_id = $1 ORDER BY o.name`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Organization
	for rows.Next() {
		var o Organization
		if err := rows.Scan(&o.ID, &o.Name, &o.Slug, &o.OwnerID, &o.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// Members lists memberships for an org.
func Members(ctx context.Context, pool *pgxpool.Pool, orgID string) ([]Membership, error) {
	rows, err := pool.Query(ctx,
		`SELECT org_id, user_id, role FROM memberships WHERE org_id = $1 ORDER BY created_at`, orgID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Membership
	for rows.Next() {
		var m Membership
		if err := rows.Scan(&m.OrgID, &m.UserID, &m.Role); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// AddMember adds a user to an org with the given role.
func AddMember(ctx context.Context, pool *pgxpool.Pool, orgID, userID, role string) error {
	if roleRank[role] == 0 {
		return errors.New("invalid role")
	}
	tag, err := pool.Exec(ctx,
		`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)
		 ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
		orgID, userID, role)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("membership not written")
	}
	return nil
}

// RemoveMember removes a membership.
func RemoveMember(ctx context.Context, pool *pgxpool.Pool, orgID, userID string) error {
	_, err := pool.Exec(ctx,
		`DELETE FROM memberships WHERE org_id = $1 AND user_id = $2`, orgID, userID)
	return err
}
