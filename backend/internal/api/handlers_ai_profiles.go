package api

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"mongoui/internal/config"
)

type aiProfileInput struct {
	ID                string  `json:"id"`
	Name              string  `json:"name"`
	Provider          string  `json:"provider"`
	BaseURL           string  `json:"baseURL"`
	Model             string  `json:"model"`
	APIMode           string  `json:"apiMode"`
	APIKey            *string `json:"apiKey"`
	ClearAPIKey       bool    `json:"clearAPIKey"`
	ADKEndpoint       string  `json:"adkEndpoint"`
	ADKAppName        string  `json:"adkAppName"`
	ADKUserID         string  `json:"adkUserID"`
	ADKToken          *string `json:"adkToken"`
	ClearADKToken     bool    `json:"clearADKToken"`
	OpenCodeSessionID *string `json:"openCodeSessionID"`
}

type aiProfileView struct {
	ID                string `json:"id"`
	Name              string `json:"name"`
	Provider          string `json:"provider"`
	BaseURL           string `json:"baseURL"`
	Model             string `json:"model"`
	APIMode           string `json:"apiMode"`
	ADKEndpoint       string `json:"adkEndpoint"`
	ADKAppName        string `json:"adkAppName"`
	ADKUserID         string `json:"adkUserID"`
	OpenCodeSessionID string `json:"openCodeSessionID"`
	HasAPIKey         bool   `json:"hasAPIKey"`
	HasADKToken       bool   `json:"hasADKToken"`
	APIKeyMasked      string `json:"apiKeyMasked"`
	ADKTokenMasked    string `json:"adkTokenMasked"`
	UpdatedAt         string `json:"updatedAt"`
}

func maskSecret(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	if len(value) <= 8 {
		return "****"
	}
	prefixLen := 3
	if strings.HasPrefix(value, "sk-") {
		prefixLen = 3
	}
	return value[:prefixLen] + "****" + value[len(value)-4:]
}

func aiProfileViewFrom(profile config.AIProfile) aiProfileView {
	cfg := profile.Config
	return aiProfileView{
		ID:                profile.ID,
		Name:              profile.Name,
		Provider:          cfg.Provider,
		BaseURL:           cfg.BaseURL,
		Model:             cfg.Model,
		APIMode:           cfg.APIMode,
		ADKEndpoint:       cfg.ADKEndpoint,
		ADKAppName:        cfg.ADKAppName,
		ADKUserID:         cfg.ADKUserID,
		OpenCodeSessionID: cfg.OpenCodeSessionID,
		HasAPIKey:         cfg.APIKey != "",
		HasADKToken:       cfg.ADKToken != "",
		APIKeyMasked:      maskSecret(cfg.APIKey),
		ADKTokenMasked:    maskSecret(cfg.ADKToken),
		UpdatedAt:         profile.UpdatedAt,
	}
}

func (a *API) listAIProfiles(w http.ResponseWriter, r *http.Request) {
	key := a.aiUserKey(r)
	profiles, err := a.settings.GetAIProfiles(key)
	if err != nil {
		serverError(w, err)
		return
	}
	views := make([]aiProfileView, 0, len(profiles))
	for _, profile := range profiles {
		views = append(views, aiProfileViewFrom(profile))
	}
	ok(w, map[string]any{
		"activeProfileId": a.settings.GetAIProfileActive(key),
		"profiles":        views,
	})
}

func (a *API) saveAIProfile(w http.ResponseWriter, r *http.Request) {
	var in aiProfileInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	key := a.aiUserKey(r)
	current, err := a.settings.GetAI(key)
	if err != nil {
		serverError(w, err)
		return
	}
	existing, err := a.settings.GetAIProfiles(key)
	if err != nil {
		serverError(w, err)
		return
	}
	var currentProfile *config.AIProfile
	for index := range existing {
		if existing[index].ID == strings.TrimSpace(in.ID) {
			profile := existing[index]
			currentProfile = &profile
			break
		}
	}
	name := strings.TrimSpace(in.Name)
	if name == "" && currentProfile != nil {
		name = currentProfile.Name
	}
	if name == "" {
		badRequest(w, errors.New("profile name is required"))
		return
	}
	base := current
	if currentProfile != nil {
		base = currentProfile.Config
	}
	provider := strings.TrimSpace(in.Provider)
	if provider == "" {
		provider = base.Provider
	}
	baseURL := strings.TrimSpace(in.BaseURL)
	if baseURL == "" {
		baseURL = base.BaseURL
	}
	model := strings.TrimSpace(in.Model)
	if model == "" {
		model = base.Model
	}
	apiMode := strings.TrimSpace(in.APIMode)
	if apiMode == "" {
		apiMode = base.APIMode
	}
	adkEndpoint := strings.TrimSpace(in.ADKEndpoint)
	if adkEndpoint == "" {
		adkEndpoint = base.ADKEndpoint
	}
	adkAppName := strings.TrimSpace(in.ADKAppName)
	if adkAppName == "" {
		adkAppName = base.ADKAppName
	}
	adkUserID := strings.TrimSpace(in.ADKUserID)
	if adkUserID == "" {
		adkUserID = base.ADKUserID
	}
	openCodeSessionID := in.OpenCodeSessionID
	if openCodeSessionID == nil {
		value := base.OpenCodeSessionID
		openCodeSessionID = &value
	}
	cfg, err := mergeAIInput(base, aiSettingsInput{
		Provider:                  provider,
		BaseURL:                   baseURL,
		Model:                     model,
		APIMode:                   apiMode,
		APIKey:                    in.APIKey,
		ClearAPIKey:               in.ClearAPIKey,
		ADKEndpoint:               adkEndpoint,
		ADKAppName:                adkAppName,
		ADKUserID:                 adkUserID,
		ADKToken:                  in.ADKToken,
		ClearADKToken:             in.ClearADKToken,
		OpenCodeSessionID:         openCodeSessionID,
		SystemPrompt:              &base.SystemPrompt,
		ChatHistoryMode:           &base.ChatHistoryMode,
		AllowAgentJS:              &base.AllowAgentJS,
		AllowAgentScript:          &base.AllowAgentScript,
		HandoffMode:               &base.HandoffMode,
		HandoffMessageThreshold:   &base.HandoffMessageThreshold,
		HandoffTokenThreshold:     &base.HandoffTokenThreshold,
		HandoffCharThreshold:      &base.HandoffCharThreshold,
		HandoffPrompt:             &base.HandoffPrompt,
		AgentMaxSteps:             base.AgentMaxSteps,
		AgentTurnTimeoutSeconds:   &base.AgentTurnTimeoutSeconds,
		AgentCommandWaitSeconds:   &base.AgentCommandWaitSeconds,
		AgentScriptTimeoutSeconds: &base.AgentScriptTimeoutSeconds,
		AgentToolResultMaxChars:   &base.AgentToolResultMaxChars,
		HandoffTimeoutSeconds:     &base.HandoffTimeoutSeconds,
		HandoffTranscriptMaxChars: &base.HandoffTranscriptMaxChars,
		HandoffSummaryMaxChars:    &base.HandoffSummaryMaxChars,
		AIRequestTimeoutSeconds:   &base.AIRequestTimeoutSeconds,
	})
	if err != nil {
		badRequest(w, err)
		return
	}
	saved, err := a.settings.SaveAIProfile(key, config.AIProfile{
		ID:     strings.TrimSpace(in.ID),
		Name:   name,
		Config: cfg,
	})
	if err != nil {
		badRequest(w, err)
		return
	}
	ok(w, map[string]any{
		"profile":         aiProfileViewFrom(saved),
		"activeProfileId": a.settings.GetAIProfileActive(key),
	})
}

func (a *API) deleteAIProfile(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if err := a.settings.DeleteAIProfile(a.aiUserKey(r), id); err != nil {
		if strings.Contains(err.Error(), "not found") {
			fail(w, http.StatusNotFound, err)
			return
		}
		badRequest(w, err)
		return
	}
	ok(w, map[string]any{"deleted": true, "activeProfileId": a.settings.GetAIProfileActive(a.aiUserKey(r))})
}

func (a *API) selectAIProfile(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	key := a.aiUserKey(r)
	if _, err := a.settings.SelectAIProfile(key, id); err != nil {
		if strings.Contains(err.Error(), "not found") {
			fail(w, http.StatusNotFound, err)
			return
		}
		serverError(w, err)
		return
	}
	cfg, err := a.settings.GetAI(key)
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, map[string]any{
		"activeProfileId": id,
		"settings":        aiView(cfg),
	})
}
