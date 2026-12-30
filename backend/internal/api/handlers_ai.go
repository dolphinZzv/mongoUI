package api

import (
	"errors"
	"net/http"
	"strings"

	"mongoui/internal/config"
	"mongoui/internal/service"
)

type aiSettingsView = service.AISettingsView
type aiSettingsInput = service.AISettingsInput
type aiFilterInput = service.AIFilterInput
type aiFilterOutput = service.AIFilterOutput
type aiFixMQLInput = service.AIFixMQLInput

// aiUserKey scopes AI settings to the signed-in account. Auth-disabled
// installs share the single "local" profile.
func (a *API) aiUserKey(r *http.Request) string {
	if a.auth == nil {
		return config.LocalAIUser
	}
	user, found := a.auth.Current(r)
	if !found || strings.TrimSpace(user.ID) == "" {
		return config.LocalAIUser
	}
	return user.ID
}

func writeAIError(w http.ResponseWriter, err error) {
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
	var configErr *service.ConfigError
	if errors.As(err, &configErr) {
		fail(w, http.StatusServiceUnavailable, configErr.Err)
		return
	}
	var providerErr *service.ProviderError
	if errors.As(err, &providerErr) {
		fail(w, http.StatusBadGateway, providerErr.Err)
		return
	}
	serverError(w, err)
}

func (a *API) getAISettings(w http.ResponseWriter, r *http.Request) {
	view, err := a.aiSvc.Get(a.aiUserKey(r))
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) updateAISettings(w http.ResponseWriter, r *http.Request) {
	var in service.AISettingsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	view, err := a.aiSvc.Update(a.aiUserKey(r), in)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) testAISettings(w http.ResponseWriter, r *http.Request) {
	var in service.AISettingsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	result, err := a.aiSvc.Test(r.Context(), a.aiUserKey(r), in)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, result)
}

func (a *API) listAIModels(w http.ResponseWriter, r *http.Request) {
	var in service.AISettingsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	result, err := a.aiSvc.ListModels(r.Context(), a.aiUserKey(r), in)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, result)
}

func (a *API) updateAIModel(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Model string `json:"model"`
	}
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	view, err := a.aiSvc.UpdateModel(a.aiUserKey(r), in.Model)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) listSavedAIModels(w http.ResponseWriter, r *http.Request) {
	result, err := a.aiSvc.ListSavedModels(r.Context(), a.aiUserKey(r))
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, result)
}

func (a *API) generateAIFilter(w http.ResponseWriter, r *http.Request) {
	var in service.AIFilterInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	result, err := a.aiSvc.GenerateFilter(r.Context(), a.aiUserKey(r), in)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, result)
}

func (a *API) fixAIFilter(w http.ResponseWriter, r *http.Request) {
	var in service.AIFixMQLInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	result, err := a.aiSvc.FixMQL(r.Context(), a.aiUserKey(r), in)
	if err != nil {
		writeAIError(w, err)
		return
	}
	ok(w, result)
}

// Compatibility helpers kept for package-local tests/older call sites; the
// implementation lives in internal/service.
func mergeAIInput(current config.AISettings, in service.AISettingsInput) (config.AISettings, error) {
	return service.MergeAIInput(current, in)
}

func validateAIConfig(cfg config.AISettings) error { return service.ValidateAIConfig(cfg) }

func aiView(cfg config.AISettings) service.AISettingsView { return service.AIView(cfg) }

func normalizeAI(cfg config.AISettings) (config.AISettings, error) {
	return service.NormalizeAI(cfg)
}
