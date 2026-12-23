package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

const (
	aiMaxDescription   = 4000
	aiMaxFields        = 200
	aiMaxMQLText       = 32 << 10
	aiMaxMQLerror      = 4 << 10
	aiFilterTimeout    = 90 * time.Second
	aiTestTimeout      = 45 * time.Second
	aiMaxSystemPrompt  = 8000
	aiMaxHandoffPrompt = 8000
)

type aiSettingsView struct {
	Provider                  string `json:"provider"`
	BaseURL                   string `json:"baseURL"`
	Model                     string `json:"model"`
	APIMode                   string `json:"apiMode"`
	ADKEndpoint               string `json:"adkEndpoint"`
	ADKAppName                string `json:"adkAppName"`
	ADKUserID                 string `json:"adkUserID"`
	OpenCodeSessionID         string `json:"openCodeSessionID"`
	SystemPrompt              string `json:"systemPrompt"`
	ChatHistoryMode           string `json:"chatHistoryMode"`
	AllowAgentJS              bool   `json:"allowAgentJS"`
	AllowAgentScript          bool   `json:"allowAgentScript"`
	HandoffMode               string `json:"handoffMode"`
	HandoffMessageThreshold   int    `json:"handoffMessageThreshold"`
	HandoffTokenThreshold     int    `json:"handoffTokenThreshold"`
	HandoffCharThreshold      int    `json:"handoffCharThreshold"`
	HandoffPrompt             string `json:"handoffPrompt"`
	AgentMaxSteps             int    `json:"agentMaxSteps"`
	AgentTurnTimeoutSeconds   int    `json:"agentTurnTimeoutSeconds"`
	AgentCommandWaitSeconds   int    `json:"agentCommandWaitSeconds"`
	AgentScriptTimeoutSeconds int    `json:"agentScriptTimeoutSeconds"`
	AgentToolResultMaxChars   int    `json:"agentToolResultMaxChars"`
	HandoffTimeoutSeconds     int    `json:"handoffTimeoutSeconds"`
	HandoffTranscriptMaxChars int    `json:"handoffTranscriptMaxChars"`
	HandoffSummaryMaxChars    int    `json:"handoffSummaryMaxChars"`
	AIRequestTimeoutSeconds   int    `json:"aiRequestTimeoutSeconds"`
	AgentSupported            bool   `json:"agentSupported"`
	HasAPIKey                 bool   `json:"hasAPIKey"`
	HasADKToken               bool   `json:"hasADKToken"`
}

type aiSettingsInput struct {
	Provider                  string  `json:"provider"`
	BaseURL                   string  `json:"baseURL"`
	Model                     string  `json:"model"`
	APIMode                   string  `json:"apiMode"`
	APIKey                    *string `json:"apiKey"`
	ClearAPIKey               bool    `json:"clearAPIKey"`
	ADKEndpoint               string  `json:"adkEndpoint"`
	ADKAppName                string  `json:"adkAppName"`
	ADKUserID                 string  `json:"adkUserID"`
	ADKToken                  *string `json:"adkToken"`
	ClearADKToken             bool    `json:"clearADKToken"`
	OpenCodeSessionID         *string `json:"openCodeSessionID"`
	SystemPrompt              *string `json:"systemPrompt"`
	ChatHistoryMode           *string `json:"chatHistoryMode"`
	AllowAgentJS              *bool   `json:"allowAgentJS"`
	AllowAgentScript          *bool   `json:"allowAgentScript"`
	HandoffMode               *string `json:"handoffMode"`
	HandoffMessageThreshold   *int    `json:"handoffMessageThreshold"`
	HandoffTokenThreshold     *int    `json:"handoffTokenThreshold"`
	HandoffCharThreshold      *int    `json:"handoffCharThreshold"`
	HandoffPrompt             *string `json:"handoffPrompt"`
	AgentMaxSteps             *int    `json:"agentMaxSteps"`
	AgentTurnTimeoutSeconds   *int    `json:"agentTurnTimeoutSeconds"`
	AgentCommandWaitSeconds   *int    `json:"agentCommandWaitSeconds"`
	AgentScriptTimeoutSeconds *int    `json:"agentScriptTimeoutSeconds"`
	AgentToolResultMaxChars   *int    `json:"agentToolResultMaxChars"`
	HandoffTimeoutSeconds     *int    `json:"handoffTimeoutSeconds"`
	HandoffTranscriptMaxChars *int    `json:"handoffTranscriptMaxChars"`
	HandoffSummaryMaxChars    *int    `json:"handoffSummaryMaxChars"`
	AIRequestTimeoutSeconds   *int    `json:"aiRequestTimeoutSeconds"`
}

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

func (a *API) getAISettings(w http.ResponseWriter, r *http.Request) {
	cfg, err := a.settings.GetAI(a.aiUserKey(r))
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, aiView(cfg))
}

func (a *API) updateAISettings(w http.ResponseWriter, r *http.Request) {
	var in aiSettingsInput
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
	cfg, err := mergeAIInput(current, in)
	if err != nil {
		badRequest(w, err)
		return
	}
	if err := a.settings.SetAI(key, cfg); err != nil {
		serverError(w, err)
		return
	}
	ok(w, aiView(cfg))
}

// testAISettings validates the submitted profile by asking the provider for a
// trivial filter. Blank credentials fall back to the stored ones, so the form can
// test unsaved edits without re-entering the API key.
func (a *API) testAISettings(w http.ResponseWriter, r *http.Request) {
	var in aiSettingsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	current, err := a.settings.GetAI(a.aiUserKey(r))
	if err != nil {
		serverError(w, err)
		return
	}
	cfg, err := mergeAIInput(current, in)
	if err != nil {
		badRequest(w, err)
		return
	}
	if err := validateAIConfig(cfg); err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(cfg.EffectiveAIRequestTimeoutSeconds())*time.Second)
	defer cancel()
	if _, err := ai.GenerateFilter(ctx, cfg, "Reply with the JSON object {} and nothing else."); err != nil {
		fail(w, http.StatusBadGateway, err)
		return
	}
	ok(w, map[string]string{"provider": cfg.Provider, "model": cfg.Model})
}

// listAIModels returns the configured provider's available models so the
// settings form can offer a picker instead of requiring a hand-typed model ID.
func (a *API) listAIModels(w http.ResponseWriter, r *http.Request) {
	var in aiSettingsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	current, err := a.settings.GetAI(a.aiUserKey(r))
	if err != nil {
		serverError(w, err)
		return
	}
	cfg, err := mergeAIInput(current, in)
	if err != nil {
		badRequest(w, err)
		return
	}
	if err := validateAIConfig(cfg); err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(cfg.EffectiveAIRequestTimeoutSeconds())*time.Second)
	defer cancel()
	models, err := ai.ListModels(ctx, cfg)
	if err != nil {
		fail(w, http.StatusBadGateway, err)
		return
	}
	ok(w, map[string]any{"provider": cfg.Provider, "models": models})
}

// mergeAIInput applies a partial settings update to current. Omitted fields keep
// their stored value; empty credentials keep the stored secret unless a clear
// flag is set.
func mergeAIInput(current config.AISettings, in aiSettingsInput) (config.AISettings, error) {
	current.Provider = strings.ToLower(strings.TrimSpace(in.Provider))
	current.BaseURL = strings.TrimSpace(in.BaseURL)
	current.Model = strings.TrimSpace(in.Model)
	current.APIMode = strings.ToLower(strings.TrimSpace(in.APIMode))
	current.ADKEndpoint = strings.TrimSpace(in.ADKEndpoint)
	current.ADKAppName = strings.TrimSpace(in.ADKAppName)
	current.ADKUserID = strings.TrimSpace(in.ADKUserID)
	if in.OpenCodeSessionID != nil {
		current.OpenCodeSessionID = strings.TrimSpace(*in.OpenCodeSessionID)
	}
	if in.SystemPrompt != nil {
		current.SystemPrompt = strings.TrimSpace(*in.SystemPrompt)
	}
	if in.ChatHistoryMode != nil {
		current.ChatHistoryMode = strings.TrimSpace(*in.ChatHistoryMode)
	}
	if in.AllowAgentJS != nil {
		current.AllowAgentJS = *in.AllowAgentJS
	}
	if in.AllowAgentScript != nil {
		current.AllowAgentScript = *in.AllowAgentScript
	}
	if in.HandoffMode != nil {
		current.HandoffMode = *in.HandoffMode
	}
	if in.HandoffMessageThreshold != nil {
		current.HandoffMessageThreshold = *in.HandoffMessageThreshold
	}
	if in.HandoffTokenThreshold != nil {
		current.HandoffTokenThreshold = *in.HandoffTokenThreshold
	}
	if in.HandoffCharThreshold != nil {
		current.HandoffCharThreshold = *in.HandoffCharThreshold
	}
	if in.HandoffPrompt != nil {
		current.HandoffPrompt = strings.TrimSpace(*in.HandoffPrompt)
	}
	if in.AgentMaxSteps != nil {
		value := *in.AgentMaxSteps
		current.AgentMaxSteps = &value
	}
	if in.AgentTurnTimeoutSeconds != nil {
		current.AgentTurnTimeoutSeconds = *in.AgentTurnTimeoutSeconds
	}
	if in.AgentCommandWaitSeconds != nil {
		current.AgentCommandWaitSeconds = *in.AgentCommandWaitSeconds
	}
	if in.AgentScriptTimeoutSeconds != nil {
		current.AgentScriptTimeoutSeconds = *in.AgentScriptTimeoutSeconds
	}
	if in.AgentToolResultMaxChars != nil {
		current.AgentToolResultMaxChars = *in.AgentToolResultMaxChars
	}
	if in.HandoffTimeoutSeconds != nil {
		current.HandoffTimeoutSeconds = *in.HandoffTimeoutSeconds
	}
	if in.HandoffTranscriptMaxChars != nil {
		current.HandoffTranscriptMaxChars = *in.HandoffTranscriptMaxChars
	}
	if in.HandoffSummaryMaxChars != nil {
		current.HandoffSummaryMaxChars = *in.HandoffSummaryMaxChars
	}
	if in.AIRequestTimeoutSeconds != nil {
		current.AIRequestTimeoutSeconds = *in.AIRequestTimeoutSeconds
	}

	if in.ClearAPIKey {
		current.APIKey = ""
	} else if in.APIKey != nil && strings.TrimSpace(*in.APIKey) != "" {
		current.APIKey = strings.TrimSpace(*in.APIKey)
	}
	if in.ClearADKToken {
		current.ADKToken = ""
	} else if in.ADKToken != nil && strings.TrimSpace(*in.ADKToken) != "" {
		current.ADKToken = strings.TrimSpace(*in.ADKToken)
	}

	return normalizeAI(current)
}

// validateAIConfig rejects profiles that cannot be called yet, so callers get a
// clear 503 instead of a provider error.
func validateAIConfig(cfg config.AISettings) error {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "":
		return errors.New("AI is not configured for your account; add a BYOK provider in Settings → AI")
	case "openai", "gemini", "anthropic", "opencode":
		if strings.TrimSpace(cfg.APIKey) == "" {
			return errors.New("AI API key is not configured; add it in Settings → AI")
		}
	case "adk":
		if strings.TrimSpace(cfg.ADKEndpoint) == "" {
			return errors.New("Google ADK endpoint is not configured; add it in Settings → AI")
		}
	}
	return nil
}

type aiFilterInput struct {
	Description  string            `json:"description"`
	ConnectionID string            `json:"connectionId"`
	Database     string            `json:"database"`
	Collection   string            `json:"collection"`
	Fields       []string          `json:"fields"`
	FieldTypes   map[string]string `json:"fieldTypes"`
}

type aiFilterOutput struct {
	Filter   map[string]any `json:"filter"`
	Provider string         `json:"provider"`
	Model    string         `json:"model"`
}

type aiFixMQLInput struct {
	Query        string            `json:"query"`
	Error        string            `json:"error"`
	Description  string            `json:"description"`
	ConnectionID string            `json:"connectionId"`
	Database     string            `json:"database"`
	Collection   string            `json:"collection"`
	Fields       []string          `json:"fields"`
	FieldTypes   map[string]string `json:"fieldTypes"`
}

// generateAIFilter converts a natural-language description into a Mongo find
// filter using the server's BYOK provider. It never returns the API key.
func (a *API) generateAIFilter(w http.ResponseWriter, r *http.Request) {
	var in aiFilterInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	in.Description = strings.TrimSpace(in.Description)
	if in.Description == "" {
		badRequest(w, errors.New("description is required"))
		return
	}
	if utf8.RuneCountInString(in.Description) > aiMaxDescription {
		badRequest(w, fmt.Errorf("description must be at most %d characters", aiMaxDescription))
		return
	}
	if len(in.Fields) > aiMaxFields {
		in.Fields = in.Fields[:aiMaxFields]
	}
	for i, field := range in.Fields {
		in.Fields[i] = strings.TrimSpace(field)
	}

	cfg, err := a.settings.GetAI(a.aiUserKey(r))
	if err != nil {
		serverError(w, err)
		return
	}
	if err := validateAIConfig(cfg); err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(cfg.EffectiveAIRequestTimeoutSeconds())*time.Second)
	defer cancel()
	raw, err := ai.GenerateFilter(ctx, cfg, buildAIFilterPrompt(in))
	if err != nil {
		fail(w, http.StatusBadGateway, err)
		return
	}
	filter, err := extractFilterJSON(raw)
	if err != nil {
		fail(w, http.StatusBadGateway, fmt.Errorf("AI returned an invalid filter: %w", err))
		return
	}
	ok(w, aiFilterOutput{
		Filter:   filter,
		Provider: cfg.Provider,
		Model:    cfg.Model,
	})
}

// fixAIFilter repairs an invalid MongoDB find filter using the caller's BYOK
// model. The original text and parser error are sent as context; the response
// is validated as a single filter object before it reaches the editor.
func (a *API) fixAIFilter(w http.ResponseWriter, r *http.Request) {
	var in aiFixMQLInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	in.Query = strings.TrimSpace(in.Query)
	in.Error = strings.TrimSpace(in.Error)
	in.Description = strings.TrimSpace(in.Description)
	if in.Query == "" {
		badRequest(w, errors.New("query is required"))
		return
	}
	if len(in.Query) > aiMaxMQLText {
		badRequest(w, fmt.Errorf("query must be at most %d KiB", aiMaxMQLText>>10))
		return
	}
	if len(in.Error) > aiMaxMQLerror {
		in.Error = in.Error[:aiMaxMQLerror]
	}
	if utf8.RuneCountInString(in.Description) > aiMaxDescription {
		badRequest(w, fmt.Errorf("description must be at most %d characters", aiMaxDescription))
		return
	}
	if len(in.Fields) > aiMaxFields {
		in.Fields = in.Fields[:aiMaxFields]
	}
	for i, field := range in.Fields {
		in.Fields[i] = strings.TrimSpace(field)
	}

	cfg, err := a.settings.GetAI(a.aiUserKey(r))
	if err != nil {
		serverError(w, err)
		return
	}
	if err := validateAIConfig(cfg); err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(cfg.EffectiveAIRequestTimeoutSeconds())*time.Second)
	defer cancel()
	raw, err := ai.GenerateFilter(ctx, cfg, buildAIFixMQLPrompt(in))
	if err != nil {
		fail(w, http.StatusBadGateway, err)
		return
	}
	filter, err := extractFilterJSON(raw)
	if err != nil {
		fail(w, http.StatusBadGateway, fmt.Errorf("AI returned an invalid filter: %w", err))
		return
	}
	ok(w, aiFilterOutput{
		Filter:   filter,
		Provider: cfg.Provider,
		Model:    cfg.Model,
	})
}

func buildAIFixMQLPrompt(in aiFixMQLInput) string {
	var b strings.Builder
	b.WriteString("You repair invalid MongoDB Query Language (MQL) find filters.\n")
	b.WriteString("Return exactly one valid JSON object and nothing else. No markdown fences, comments or explanations.\n")
	b.WriteString("Preserve the author's intent and make the smallest correction that produces valid MongoDB syntax.\n")
	b.WriteString("Use only the supplied field names and MongoDB query operators. ")
	b.WriteString("For dates use Extended JSON such as {\"$date\":\"2026-01-01T00:00:00Z\"}; for ObjectIds use {\"$oid\":\"...\"}.\n")
	b.WriteString("Do not invent data, and do not turn the filter into an aggregation pipeline.\n")
	if in.Database != "" || in.Collection != "" {
		b.WriteString("Target: " + in.Database + "." + in.Collection + "\n")
	}
	b.WriteString("Available fields and BSON types:\n")
	if len(in.Fields) == 0 {
		b.WriteString("- (none supplied; keep field names from the original query)\n")
	}
	for _, field := range in.Fields {
		if field == "" {
			continue
		}
		kind := strings.TrimSpace(in.FieldTypes[field])
		if kind == "" {
			kind = "unknown"
		}
		b.WriteString(fmt.Sprintf("- %s (%s)\n", field, kind))
	}
	b.WriteString("Invalid MQL:\n")
	b.WriteString(in.Query)
	b.WriteString("\nParser error:\n")
	b.WriteString(in.Error)
	if in.Description != "" {
		b.WriteString("\nUser intent:\n")
		b.WriteString(in.Description)
	}
	b.WriteString("\n")
	return b.String()
}

func aiView(cfg config.AISettings) aiSettingsView {
	autoHandoff, messageThreshold, tokenThreshold, charThreshold := cfg.HandoffConfig()
	agentMaxSteps, _ := cfg.AgentStepLimit()
	handoffMode := "auto"
	if !autoHandoff {
		handoffMode = "manual"
	}
	return aiSettingsView{
		Provider:                  cfg.Provider,
		BaseURL:                   cfg.BaseURL,
		Model:                     cfg.Model,
		APIMode:                   cfg.APIMode,
		ADKEndpoint:               cfg.ADKEndpoint,
		ADKAppName:                cfg.ADKAppName,
		ADKUserID:                 cfg.ADKUserID,
		OpenCodeSessionID:         cfg.OpenCodeSessionID,
		SystemPrompt:              cfg.SystemPrompt,
		ChatHistoryMode:           cfg.ChatHistoryMode,
		AllowAgentJS:              cfg.AllowAgentJS,
		AllowAgentScript:          cfg.AllowAgentScript,
		HandoffMode:               handoffMode,
		HandoffMessageThreshold:   messageThreshold,
		HandoffTokenThreshold:     tokenThreshold,
		HandoffCharThreshold:      charThreshold,
		HandoffPrompt:             cfg.HandoffPrompt,
		AgentMaxSteps:             agentMaxSteps,
		AgentTurnTimeoutSeconds:   cfg.EffectiveAgentTurnTimeoutSeconds(),
		AgentCommandWaitSeconds:   cfg.EffectiveAgentCommandWaitSeconds(),
		AgentScriptTimeoutSeconds: cfg.EffectiveAgentScriptTimeoutSeconds(),
		AgentToolResultMaxChars:   cfg.EffectiveAgentToolResultMaxChars(),
		HandoffTimeoutSeconds:     cfg.EffectiveHandoffTimeoutSeconds(),
		HandoffTranscriptMaxChars: cfg.EffectiveHandoffTranscriptMaxChars(),
		HandoffSummaryMaxChars:    cfg.EffectiveHandoffSummaryMaxChars(),
		AIRequestTimeoutSeconds:   cfg.EffectiveAIRequestTimeoutSeconds(),
		AgentSupported:            cfg.Provider != "" && strings.ToLower(strings.TrimSpace(cfg.Provider)) != "adk",
		HasAPIKey:                 cfg.APIKey != "",
		HasADKToken:               cfg.ADKToken != "",
	}
}

func normalizeAI(cfg config.AISettings) (config.AISettings, error) {
	cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
	cfg.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	cfg.Model = strings.TrimSpace(cfg.Model)
	cfg.APIMode = strings.ToLower(strings.TrimSpace(cfg.APIMode))
	cfg.ADKEndpoint = strings.TrimRight(strings.TrimSpace(cfg.ADKEndpoint), "/")
	cfg.ADKAppName = strings.TrimSpace(cfg.ADKAppName)
	cfg.ADKUserID = strings.TrimSpace(cfg.ADKUserID)
	cfg.OpenCodeSessionID = strings.TrimSpace(cfg.OpenCodeSessionID)
	if utf8.RuneCountInString(cfg.OpenCodeSessionID) > 200 {
		return config.AISettings{}, errors.New("openCodeSessionID must be at most 200 characters")
	}
	cfg.SystemPrompt = strings.TrimSpace(cfg.SystemPrompt)
	if utf8.RuneCountInString(cfg.SystemPrompt) > aiMaxSystemPrompt {
		return config.AISettings{}, fmt.Errorf("system prompt must be at most %d characters", aiMaxSystemPrompt)
	}
	cfg.ChatHistoryMode = strings.ToLower(strings.TrimSpace(cfg.ChatHistoryMode))
	if cfg.ChatHistoryMode == "" {
		cfg.ChatHistoryMode = "local"
	}
	if cfg.ChatHistoryMode != "local" && cfg.ChatHistoryMode != "server" {
		return config.AISettings{}, errors.New("chatHistoryMode must be local or server")
	}
	cfg.HandoffMode = strings.ToLower(strings.TrimSpace(cfg.HandoffMode))
	if cfg.HandoffMode == "" {
		cfg.HandoffMode = "auto"
	}
	if cfg.HandoffMode != "auto" && cfg.HandoffMode != "manual" {
		return config.AISettings{}, errors.New("handoffMode must be auto or manual")
	}
	if cfg.HandoffMessageThreshold == 0 {
		cfg.HandoffMessageThreshold = config.DefaultHandoffMessageThreshold
	}
	if cfg.HandoffMessageThreshold < config.MinHandoffMessageThreshold || cfg.HandoffMessageThreshold > config.MaxHandoffMessageThreshold {
		return config.AISettings{}, fmt.Errorf("handoffMessageThreshold must be between %d and %d", config.MinHandoffMessageThreshold, config.MaxHandoffMessageThreshold)
	}
	if cfg.HandoffTokenThreshold == 0 {
		cfg.HandoffTokenThreshold = config.DefaultHandoffTokenThreshold
	}
	if cfg.HandoffTokenThreshold < config.MinHandoffTokenThreshold || cfg.HandoffTokenThreshold > config.MaxHandoffTokenThreshold {
		return config.AISettings{}, fmt.Errorf("handoffTokenThreshold must be between %d and %d", config.MinHandoffTokenThreshold, config.MaxHandoffTokenThreshold)
	}
	if cfg.HandoffCharThreshold == 0 {
		cfg.HandoffCharThreshold = config.DefaultHandoffCharThreshold
	}
	if cfg.HandoffCharThreshold < config.MinHandoffCharThreshold || cfg.HandoffCharThreshold > config.MaxHandoffCharThreshold {
		return config.AISettings{}, fmt.Errorf("handoffCharThreshold must be between %d and %d", config.MinHandoffCharThreshold, config.MaxHandoffCharThreshold)
	}
	cfg.HandoffPrompt = strings.TrimSpace(cfg.HandoffPrompt)
	if utf8.RuneCountInString(cfg.HandoffPrompt) > aiMaxHandoffPrompt {
		return config.AISettings{}, fmt.Errorf("handoff prompt must be at most %d characters", aiMaxHandoffPrompt)
	}
	if cfg.AgentMaxSteps != nil && (*cfg.AgentMaxSteps < 0 || *cfg.AgentMaxSteps > config.MaxAgentMaxSteps) {
		return config.AISettings{}, fmt.Errorf("agentMaxSteps must be between 0 and %d (0 means unlimited)", config.MaxAgentMaxSteps)
	}
	normalizeBounded := func(name string, value *int, def, min, max int) error {
		if *value == 0 {
			*value = def
		}
		if *value < min || *value > max {
			return fmt.Errorf("%s must be between %d and %d", name, min, max)
		}
		return nil
	}
	for _, item := range []struct {
		name        string
		value       *int
		def, lo, hi int
	}{
		{"agentTurnTimeoutSeconds", &cfg.AgentTurnTimeoutSeconds, config.DefaultAgentTurnTimeoutSeconds, config.MinAgentTurnTimeoutSeconds, config.MaxAgentTurnTimeoutSeconds},
		{"agentCommandWaitSeconds", &cfg.AgentCommandWaitSeconds, config.DefaultAgentCommandWaitSeconds, config.MinAgentCommandWaitSeconds, config.MaxAgentCommandWaitSeconds},
		{"agentScriptTimeoutSeconds", &cfg.AgentScriptTimeoutSeconds, config.DefaultAgentScriptTimeoutSeconds, config.MinAgentScriptTimeoutSeconds, config.MaxAgentScriptTimeoutSeconds},
		{"agentToolResultMaxChars", &cfg.AgentToolResultMaxChars, config.DefaultAgentToolResultMaxChars, config.MinAgentToolResultMaxChars, config.MaxAgentToolResultMaxChars},
		{"handoffTimeoutSeconds", &cfg.HandoffTimeoutSeconds, config.DefaultHandoffTimeoutSeconds, config.MinHandoffTimeoutSeconds, config.MaxHandoffTimeoutSeconds},
		{"handoffTranscriptMaxChars", &cfg.HandoffTranscriptMaxChars, config.DefaultHandoffTranscriptMaxChars, config.MinHandoffTranscriptMaxChars, config.MaxHandoffTranscriptMaxChars},
		{"handoffSummaryMaxChars", &cfg.HandoffSummaryMaxChars, config.DefaultHandoffSummaryMaxChars, config.MinHandoffSummaryMaxChars, config.MaxHandoffSummaryMaxChars},
		{"aiRequestTimeoutSeconds", &cfg.AIRequestTimeoutSeconds, config.DefaultAIRequestTimeoutSeconds, config.MinAIRequestTimeoutSeconds, config.MaxAIRequestTimeoutSeconds},
	} {
		if err := normalizeBounded(item.name, item.value, item.def, item.lo, item.hi); err != nil {
			return config.AISettings{}, err
		}
	}

	switch cfg.Provider {
	case "openai":
		if cfg.APIMode == "" {
			cfg.APIMode = "chat"
		}
		if cfg.APIMode != "chat" && cfg.APIMode != "responses" {
			return config.AISettings{}, errors.New("OpenAI API mode must be chat or responses")
		}
		if cfg.BaseURL == "" {
			cfg.BaseURL = "https://api.openai.com/v1"
		}
		if cfg.Model == "" {
			cfg.Model = "gpt-4o-mini"
		}
		if err := validHTTPURL(cfg.BaseURL); err != nil {
			return config.AISettings{}, fmt.Errorf("invalid OpenAI base URL: %w", err)
		}
	case "gemini":
		cfg.APIMode = ""
		if cfg.BaseURL == "" {
			cfg.BaseURL = "https://generativelanguage.googleapis.com/v1beta"
		}
		if cfg.Model == "" {
			cfg.Model = "gemini-2.5-flash"
		}
		if err := validHTTPURL(cfg.BaseURL); err != nil {
			return config.AISettings{}, fmt.Errorf("invalid Gemini base URL: %w", err)
		}
	case "anthropic":
		cfg.APIMode = ""
		if cfg.BaseURL == "" {
			cfg.BaseURL = "https://api.anthropic.com/v1"
		}
		if cfg.Model == "" {
			cfg.Model = "claude-sonnet-4-5"
		}
		if err := validHTTPURL(cfg.BaseURL); err != nil {
			return config.AISettings{}, fmt.Errorf("invalid Anthropic base URL: %w", err)
		}
	case "opencode":
		cfg.APIMode = "chat"
		if cfg.BaseURL == "" {
			cfg.BaseURL = "https://opencode.ai/inference/openai/v1"
		}
		if cfg.Model == "" {
			cfg.Model = "big-pickle"
		}
		if err := validHTTPURL(cfg.BaseURL); err != nil {
			return config.AISettings{}, fmt.Errorf("invalid OpenCode base URL: %w", err)
		}
	case "adk":
		cfg.APIMode = ""
		if cfg.ADKEndpoint == "" {
			return config.AISettings{}, errors.New("Google ADK endpoint is required")
		}
		if err := validHTTPURL(cfg.ADKEndpoint); err != nil {
			return config.AISettings{}, fmt.Errorf("invalid ADK endpoint: %w", err)
		}
		if cfg.ADKAppName == "" {
			cfg.ADKAppName = "mongoui"
		}
		if cfg.ADKUserID == "" {
			cfg.ADKUserID = "mongoui"
		}
	default:
		return config.AISettings{}, errors.New("provider must be openai, gemini, anthropic, opencode or adk")
	}
	return cfg, nil
}

func validHTTPURL(value string) error {
	return ai.ValidateURL(value)
}

func buildAIFilterPrompt(in aiFilterInput) string {
	var b strings.Builder
	b.WriteString("You translate natural-language requests into MongoDB find filters.\n")
	b.WriteString("Return exactly one valid JSON object and nothing else. No markdown fences, comments or explanations.\n")
	b.WriteString("Use only the supplied field names and MongoDB query operators. ")
	b.WriteString("For case-insensitive text matching use {\"$regex\":\"...\",\"$options\":\"i\"}. ")
	b.WriteString("For date/time comparisons use MongoDB Extended JSON values such as {\"$date\":\"2026-01-01T00:00:00Z\"}. ")
	b.WriteString("If the request is ambiguous, choose the most reasonable filter using the available fields.\n")
	b.WriteString("Today (UTC): " + time.Now().UTC().Format("2006-01-02") + "\n")
	if in.ConnectionID != "" || in.Database != "" || in.Collection != "" {
		b.WriteString("Target: " + in.Database + "." + in.Collection + "\n")
	}
	b.WriteString("Available fields and BSON types:\n")
	if len(in.Fields) == 0 {
		b.WriteString("- (none supplied; infer field names carefully)\n")
	}
	for _, field := range in.Fields {
		if field == "" {
			continue
		}
		kind := strings.TrimSpace(in.FieldTypes[field])
		if kind == "" {
			kind = "unknown"
		}
		b.WriteString(fmt.Sprintf("- %s (%s)\n", field, kind))
	}
	b.WriteString("User request:\n")
	b.WriteString(in.Description)
	b.WriteString("\n")
	return b.String()
}

func extractFilterJSON(raw string) (map[string]any, error) {
	text := strings.TrimSpace(raw)
	if strings.HasPrefix(text, "```") {
		if newline := strings.IndexByte(text, '\n'); newline >= 0 {
			text = text[newline+1:]
		}
		text = strings.TrimSuffix(strings.TrimSpace(text), "```")
	}
	start := strings.IndexByte(text, '{')
	end := strings.LastIndexByte(text, '}')
	if start < 0 || end < start {
		return nil, errors.New("response does not contain a JSON object")
	}
	candidate := text[start : end+1]
	if len(candidate) > 100*1024 {
		return nil, errors.New("filter JSON is too large")
	}
	var filter map[string]any
	if err := json.Unmarshal([]byte(candidate), &filter); err != nil {
		return nil, err
	}
	if filter == nil {
		return nil, errors.New("filter must be a JSON object")
	}
	return filter, nil
}
