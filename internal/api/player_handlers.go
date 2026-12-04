package api

import (
	"context"
	"crypto/md5"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"time"
)

var mojangHTTP = &http.Client{Timeout: 8 * time.Second}

var mcNameRe = regexp.MustCompile(`^[A-Za-z0-9_]{3,16}$`)

// handlePlayerLookup resolves a Minecraft username to a UUID. It queries the
// official Mojang API first; if the player has never joined online mode it
// falls back to the offline-mode UUID (nameUUIDFromBytes("OfflinePlayer:"+name)).
func (d *deps) handlePlayerLookup(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	if !mcNameRe.MatchString(name) {
		WriteError(w, http.StatusBadRequest, "invalid minecraft username")
		return
	}

	out := map[string]any{
		"name":   name,
		"uuid":   offlineUUID(name),
		"online": false,
	}

	lookupURL := "https://api.mojang.com/users/profiles/minecraft/" + url.PathEscape(name)
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, lookupURL, nil)
	if err == nil {
		resp, err := mojangHTTP.Do(req)
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				var prof struct {
					ID   string `json:"id"`
					Name string `json:"name"`
				}
				if b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16)); json.Unmarshal(b, &prof) == nil && prof.ID != "" {
					out["uuid"] = formatUUID(prof.ID)
					out["name"] = prof.Name
					out["online"] = true
				}
			}
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

// offlineUUID reproduces Java's UUID.nameUUIDFromBytes("OfflinePlayer:"+name).
func offlineUUID(name string) string {
	h := md5.Sum([]byte("OfflinePlayer:" + name))
	b := h[:]
	b[6] = (b[6] & 0x0f) | 0x30 // version 3
	b[8] = (b[8] & 0x3f) | 0x80 // variant
	return formatRawUUID(b)
}

// formatUUID converts a 32-char hex Mojang id into dashed UUID form.
func formatUUID(hex string) string {
	if len(hex) != 32 {
		return hex
	}
	return fmt.Sprintf("%s-%s-%s-%s-%s", hex[0:8], hex[8:12], hex[12:16], hex[16:20], hex[20:32])
}

func formatRawUUID(b []byte) string {
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

var _ = context.Background // keep context import if unused later
