package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/multica-ai/multica/server/internal/projectrepo"
)

func (h *Handler) projectVersionProject(w http.ResponseWriter, r *http.Request) (*projectrepo.Store, string, string, bool) {
	if h.ProjectRepositories == nil {
		writeError(w, 503, "project storage unavailable")
		return nil, "", "", false
	}
	p, ok := h.loadProjectForResource(w, r, chi.URLParam(r, "id"))
	if !ok {
		return nil, "", "", false
	}
	return h.ProjectRepositories, uuidToString(p.WorkspaceID), uuidToString(p.ID), true
}
func versionError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, projectrepo.ErrInvalid):
		writeError(w, 400, err.Error())
	case errors.Is(err, projectrepo.ErrMissing):
		writeError(w, 404, err.Error())
	case errors.Is(err, projectrepo.ErrStaleBase):
		writeError(w, 409, err.Error())
	default:
		writeError(w, 500, "project storage operation failed")
	}
}
func (h *Handler) ListProjectVersions(w http.ResponseWriter, r *http.Request) {
	s, ws, id, ok := h.projectVersionProject(w, r)
	if !ok {
		return
	}
	var v []projectrepo.Version
	var err error
	if entry := r.URL.Query().Get("entry"); entry != "" {
		v, err = s.FileVersions(r.Context(), ws, id, entry)
	} else {
		v, err = s.List(r.Context(), ws, id)
	}
	if err != nil {
		versionError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"versions": v})
}
func (h *Handler) PrepareProjectVersion(w http.ResponseWriter, r *http.Request) {
	s, ws, id, ok := h.projectVersionProject(w, r)
	if !ok {
		return
	}
	var m projectrepo.Manifest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20)).Decode(&m) != nil {
		versionError(w, projectrepo.ErrInvalid)
		return
	}
	missing, err := s.Missing(r.Context(), ws, id, m)
	if err != nil {
		versionError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"missing": missing})
}
func (h *Handler) UploadProjectObject(w http.ResponseWriter, r *http.Request) {
	s, ws, id, ok := h.projectVersionProject(w, r)
	if !ok {
		return
	}
	if err := s.Put(r.Context(), ws, id, chi.URLParam(r, "object"), r.ContentLength, r.Body); err != nil {
		versionError(w, err)
		return
	}
	w.WriteHeader(204)
}
func (h *Handler) CreateProjectVersion(w http.ResponseWriter, r *http.Request) {
	s, ws, id, ok := h.projectVersionProject(w, r)
	if !ok {
		return
	}
	var req projectrepo.Submission
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20)).Decode(&req) != nil {
		versionError(w, projectrepo.ErrInvalid)
		return
	}
	v, err := s.Commit(r.Context(), ws, id, req)
	if err != nil {
		versionError(w, err)
		return
	}
	writeJSON(w, 201, map[string]string{"commit": v})
}
func (h *Handler) GetProjectVersion(w http.ResponseWriter, r *http.Request) {
	s, ws, id, ok := h.projectVersionProject(w, r)
	if !ok {
		return
	}
	m, err := s.Manifest(r.Context(), ws, id, chi.URLParam(r, "commit"))
	if err != nil {
		versionError(w, err)
		return
	}
	writeJSON(w, 200, m)
}
func (h *Handler) GetProjectVersionFile(w http.ResponseWriter, r *http.Request) {
	s, ws, id, ok := h.projectVersionProject(w, r)
	if !ok {
		return
	}
	e, send, err := s.File(r.Context(), ws, id, chi.URLParam(r, "commit"), chi.URLParam(r, "entry"))
	if err != nil {
		versionError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment")
	w.Header().Set("Content-Length", strconv.FormatInt(e.Size, 10))
	if err := send(w); err != nil {
		panic(http.ErrAbortHandler)
	}
}
