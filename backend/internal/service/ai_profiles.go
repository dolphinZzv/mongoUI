package service

import (
	"errors"
	"strings"

	"mongoui/internal/config"
)

type AIProfileInput struct {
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

type AIProfileView struct {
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

func MaskSecret(value string) string {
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

func AIProfileViewFrom(profile config.AIProfile) AIProfileView {
	cfg := profile.Config
	return AIProfileView{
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
		APIKeyMasked:      MaskSecret(cfg.APIKey),
		ADKTokenMasked:    MaskSecret(cfg.ADKToken),
		UpdatedAt:         profile.UpdatedAt,
	}
}

func (s *AIService) ListProfiles(userKey string) (string, []AIProfileView, error) {
	profiles, err := s.settings.GetAIProfiles(userKey)
	if err != nil {
		return "", nil, err
	}
	views := make([]AIProfileView, 0, len(profiles))
	for _, profile := range profiles {
		views = append(views, AIProfileViewFrom(profile))
	}
	return s.settings.GetAIProfileActive(userKey), views, nil
}

func (s *AIService) SaveProfile(userKey string, in AIProfileInput) (AIProfileView, string, error) {
	current, err := s.settings.GetAI(userKey)
	if err != nil {
		return AIProfileView{}, "", err
	}
	existing, err := s.settings.GetAIProfiles(userKey)
	if err != nil {
		return AIProfileView{}, "", err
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
		return AIProfileView{}, "", invalid(errors.New("profile name is required"))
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
	cfg, err := MergeAIInput(base, AISettingsInput{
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
		return AIProfileView{}, "", invalid(err)
	}
	saved, err := s.settings.SaveAIProfile(userKey, config.AIProfile{
		ID:     strings.TrimSpace(in.ID),
		Name:   name,
		Config: cfg,
	})
	if err != nil {
		return AIProfileView{}, "", invalid(err)
	}
	return AIProfileViewFrom(saved), s.settings.GetAIProfileActive(userKey), nil
}

func (s *AIService) DeleteProfile(userKey, id string) (string, error) {
	if err := s.settings.DeleteAIProfile(userKey, strings.TrimSpace(id)); err != nil {
		if strings.Contains(err.Error(), "not found") {
			return "", &NotFoundError{Err: err}
		}
		return "", invalid(err)
	}
	return s.settings.GetAIProfileActive(userKey), nil
}

func (s *AIService) SelectProfile(userKey, id string) (string, AISettingsView, error) {
	key := strings.TrimSpace(id)
	if _, err := s.settings.SelectAIProfile(userKey, key); err != nil {
		if strings.Contains(err.Error(), "not found") {
			return "", AISettingsView{}, &NotFoundError{Err: err}
		}
		return "", AISettingsView{}, err
	}
	cfg, err := s.settings.GetAI(userKey)
	if err != nil {
		return "", AISettingsView{}, err
	}
	return key, AIView(cfg), nil
}
