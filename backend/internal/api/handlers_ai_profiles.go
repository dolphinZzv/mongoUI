package api

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"mongoui/internal/service"
)

type aiProfileInput = service.AIProfileInput
type aiProfileView = service.AIProfileView

func (a *API) listAIProfiles(w http.ResponseWriter, r *http.Request) {
	active, profiles, err := a.aiSvc.ListProfiles(a.aiUserKey(r))
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, map[string]any{"activeProfileId": active, "profiles": profiles})
}

func (a *API) saveAIProfile(w http.ResponseWriter, r *http.Request) {
	var in service.AIProfileInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	profile, active, err := a.aiSvc.SaveProfile(a.aiUserKey(r), in)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, map[string]any{"profile": profile, "activeProfileId": active})
}

func (a *API) deleteAIProfile(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	active, err := a.aiSvc.DeleteProfile(a.aiUserKey(r), id)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, map[string]any{"deleted": true, "activeProfileId": active})
}

func (a *API) selectAIProfile(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	active, view, err := a.aiSvc.SelectProfile(a.aiUserKey(r), id)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, map[string]any{"activeProfileId": active, "settings": view})
}
