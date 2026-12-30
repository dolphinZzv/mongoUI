package api

import (
	"errors"
	"mime"
	"net/http"

	"github.com/go-chi/chi/v5"

	"mongoui/internal/service"
)

func writeBackupError(w http.ResponseWriter, err error) {
	var validation *service.ValidationError
	if errors.As(err, &validation) {
		badRequest(w, validation.Err)
		return
	}
	var missing *service.NotFoundError
	if errors.As(err, &missing) {
		fail(w, http.StatusNotFound, missing.Err)
		return
	}
	var forbidden *service.ForbiddenError
	if errors.As(err, &forbidden) {
		fail(w, http.StatusForbidden, forbidden.Err)
		return
	}
	var tooLarge *service.TooLargeError
	if errors.As(err, &tooLarge) {
		fail(w, http.StatusRequestEntityTooLarge, tooLarge.Err)
		return
	}
	serverError(w, err)
}

func (a *API) listBackups(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	ok(w, map[string]any{"tasks": a.backups.List()})
}

func (a *API) createBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var req service.CreateBackupInput
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	task, err := a.backups.Create(req)
	if err != nil {
		writeBackupError(w, err)
		return
	}
	ok(w, task)
}

func (a *API) updateBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var req service.UpdateBackupInput
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	task, err := a.backups.Update(chi.URLParam(r, "id"), req)
	if err != nil {
		writeBackupError(w, err)
		return
	}
	ok(w, task)
}

func (a *API) deleteBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	if err := a.backups.Delete(id); err != nil {
		writeBackupError(w, err)
		return
	}
	ok(w, map[string]any{"deleted": id})
}

func (a *API) runBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	if err := a.backups.StartRun(chi.URLParam(r, "id")); err != nil {
		writeBackupError(w, err)
		return
	}
	ok(w, map[string]any{"started": true})
}

func (a *API) backupFiles(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	files, err := a.backups.Files(chi.URLParam(r, "id"))
	if err != nil {
		writeBackupError(w, err)
		return
	}
	ok(w, map[string]any{"files": files})
}

func (a *API) downloadBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	name := chi.URLParam(r, "file")
	file, info, err := a.backups.OpenDownload(id, name)
	if err != nil {
		writeBackupError(w, err)
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	http.ServeContent(w, r, name, info.ModTime(), file)
}

func (a *API) restoreBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var req struct {
		File string `json:"file"`
		Drop bool   `json:"drop"`
	}
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	result, err := a.backups.Restore(r.Context(), chi.URLParam(r, "id"), req.File, req.Drop)
	if err != nil {
		var validation *service.ValidationError
		var missing *service.NotFoundError
		var forbidden *service.ForbiddenError
		var tooLarge *service.TooLargeError
		switch {
		case errors.As(err, &validation):
			badRequest(w, validation.Err)
		case errors.As(err, &missing):
			fail(w, http.StatusNotFound, missing.Err)
		case errors.As(err, &forbidden):
			fail(w, http.StatusForbidden, forbidden.Err)
		case errors.As(err, &tooLarge):
			fail(w, http.StatusRequestEntityTooLarge, tooLarge.Err)
		default:
			a.dbErr(w, err)
		}
		return
	}
	ok(w, result)
}
