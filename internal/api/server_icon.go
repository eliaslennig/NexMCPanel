package api

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	_ "image/jpeg"
	"image/png"
	"net/http"
	"strings"
	"time"

	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"

	"github.com/eliaslennig/NexMCPanel/internal/audit"
	"github.com/eliaslennig/NexMCPanel/internal/auth"
	"github.com/eliaslennig/NexMCPanel/pkg/agentprotocol"
)

// Server icon upload: accepts any common raster image (PNG/JPEG/WebP),
// center-crops to square and resizes to the 64x64 PNG Minecraft expects,
// then writes server-icon.png into the server root via the node agent.

const serverIconSize = 64
const serverIconPath = "server-icon.png"

// handleServerIconUpload handles POST /servers/{id}/icon with a JSON body
// {"content": "<base64 image data>"} — same convention as the files API.
func (d *deps) handleServerIconUpload(w http.ResponseWriter, r *http.Request) {
	s, _, ok := d.requireServerPerm(w, r, "files")
	if !ok {
		return
	}
	if s.NodeID == "" || !d.hub.IsOnline(s.NodeID) {
		WriteError(w, http.StatusConflict, "node agent is not connected")
		return
	}
	var req struct {
		Content string `json:"content"`
	}
	if err := DecodeJSON(r, &req); err != nil || req.Content == "" {
		WriteError(w, http.StatusBadRequest, "content (base64 image) required")
		return
	}
	content := req.Content
	if i := strings.Index(content, ","); i >= 0 && strings.HasPrefix(content, "data:") {
		content = content[i+1:]
	}
	raw, err := base64.StdEncoding.DecodeString(content)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "invalid base64 content")
		return
	}
	if len(raw) > 32<<20 {
		WriteError(w, http.StatusBadRequest, "image too large (max 32MB)")
		return
	}

	icon, err := renderServerIcon(raw)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "could not process image: "+err.Error())
		return
	}

	writeReq := &agentprotocol.FSRequest{
		ID: fmt.Sprintf("fs-%d", time.Now().UnixNano()), ServerID: s.ID,
		Op: "write", Path: serverIconPath,
		Content: base64.StdEncoding.EncodeToString(icon),
	}
	res, err := d.hub.FSRequest(r.Context(), s.NodeID, writeReq, 60*time.Second)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "write failed: "+err.Error())
		return
	}
	if !res.OK {
		WriteError(w, http.StatusBadRequest, res.Error)
		return
	}
	audit.Record(r.Context(), d.pool, r, auth.FromContext(r.Context()).UserID,
		"server.icon", "server", s.ID, map[string]any{"size": len(icon)})
	WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "path": serverIconPath})
}

// renderServerIcon decodes any supported raster format, center-crops to a
// square and resizes to 64x64, returning PNG bytes.
func renderServerIcon(raw []byte) ([]byte, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("unsupported or corrupt image")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return nil, fmt.Errorf("empty image")
	}
	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("decode failed")
	}

	// Center-crop to square.
	side := cfg.Width
	if cfg.Height < side {
		side = cfg.Height
	}
	x0 := (cfg.Width - side) / 2
	y0 := (cfg.Height - side) / 2
	cropped := image.NewRGBA(image.Rect(0, 0, side, side))
	draw.Draw(cropped, cropped.Bounds(), src, image.Pt(x0, y0), draw.Src)

	// High-quality downscale to 64x64.
	dst := image.NewRGBA(image.Rect(0, 0, serverIconSize, serverIconSize))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), cropped, cropped.Bounds(), draw.Over, nil)

	// Flatten transparency onto a neutral dark background so the icon looks
	// right in the server list (MC renders transparency as black anyway,
	// but a clean matte looks better in browsers/panels).
	matte := image.NewRGBA(image.Rect(0, 0, serverIconSize, serverIconSize))
	draw.Draw(matte, matte.Bounds(), image.NewUniform(color.RGBA{R: 18, G: 20, B: 26, A: 255}), image.Point{}, draw.Src)
	draw.Draw(matte, matte.Bounds(), dst, image.Point{}, draw.Over)

	var buf bytes.Buffer
	if err := png.Encode(&buf, matte); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
