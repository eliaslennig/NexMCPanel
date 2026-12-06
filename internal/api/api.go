// Package api contains shared HTTP helpers: JSON responses, errors, pagination.
package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
)

// Version is the running nex-api build version, stamped at build time via
// -ldflags "-X github.com/eliaslennig/NexMCPanel/internal/api.Version=...".
var Version = "dev"

// Error is the structured error response body used by the v1 API.
type Error struct {
	Error   string `json:"error"`
	Details string `json:"details,omitempty"`
}

// WriteJSON serializes v as JSON with the given status code.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// WriteError emits a structured error response.
func WriteError(w http.ResponseWriter, status int, msg string) {
	WriteJSON(w, status, Error{Error: msg})
}

// DecodeJSON decodes a request body, rejecting unknown fields is the caller's
// responsibility via json.Decoder.DisallowUnknownFields when desired.
func DecodeJSON(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errors.New("invalid JSON body: " + err.Error())
	}
	return nil
}

// Page describes a cursor/offset pagination request.
type Page struct {
	Page     int
	PageSize int
}

const (
	maxPageSize = 100
	defaultSize = 25
)

// ParsePage extracts ?page=&page_size= query params with sane bounds.
func ParsePage(r *http.Request) Page {
	p := Page{Page: 1, PageSize: defaultSize}
	if v, err := strconv.Atoi(r.URL.Query().Get("page")); err == nil && v > 0 {
		p.Page = v
	}
	if v, err := strconv.Atoi(r.URL.Query().Get("page_size")); err == nil && v > 0 {
		p.PageSize = v
	}
	if p.PageSize > maxPageSize {
		p.PageSize = maxPageSize
	}
	return p
}

// Paged wraps a slice with pagination metadata.
type Paged[T any] struct {
	Data     []T `json:"data"`
	Page     int `json:"page"`
	PageSize int `json:"page_size"`
	Total    int `json:"total"`
}

// PathID returns a chi-style path parameter.
func PathID(r *http.Request, key string) string {
	return chi.URLParam(r, key)
}

// ValidUUID reports whether s looks like a UUID (lightweight check).
func ValidUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return false
			}
		}
	}
	return true
}

// QueryUUID parses an optional UUID query param.
func QueryUUID(r *http.Request, key string) (string, error) {
	v := strings.TrimSpace(r.URL.Query().Get(key))
	if v == "" {
		return "", nil
	}
	if !ValidUUID(v) {
		return "", errors.New("invalid " + key)
	}
	return v, nil
}
