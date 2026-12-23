package ai

import (
	"net/url"
	"strings"

	"github.com/google/uuid"

	"mongoui/internal/config"
)

const (
	defaultOpenCodeBaseURL = "https://opencode.ai/inference/openai/v1"
	defaultOpenCodeModel   = "big-pickle"
)

// isOpenCodeConfig returns true for the dedicated OpenCode provider or any
// endpoint hosted on opencode.ai.
func isOpenCodeConfig(cfg config.AISettings) bool {
	if strings.EqualFold(strings.TrimSpace(cfg.Provider), "opencode") {
		return true
	}
	raw := strings.TrimSpace(cfg.BaseURL)
	if raw == "" {
		return false
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "opencode.ai" || strings.HasSuffix(host, ".opencode.ai")
}

// NewOpenCodeSessionID creates an OpenCode-compatible session identifier.
func NewOpenCodeSessionID() string {
	return "ses_" + strings.ReplaceAll(uuid.NewString(), "-", "")
}

func openCodeHeaders(cfg config.AISettings) map[string]string {
	if !isOpenCodeConfig(cfg) {
		return nil
	}
	session := strings.TrimSpace(cfg.OpenCodeSessionID)
	if session == "" {
		session = NewOpenCodeSessionID()
	}
	return map[string]string{
		"x-opencode-session-id": session,
		"x-opencode-session":    session,
		"x-session-affinity":    session,
		"X-Session-Id":          session,
		"x-opencode-client":     "mongoui",
	}
}

func withOpenCodeHeaders(cfg config.AISettings, headers map[string]string) map[string]string {
	extra := openCodeHeaders(cfg)
	if len(extra) == 0 {
		return headers
	}
	if headers == nil {
		headers = map[string]string{}
	}
	for key, value := range extra {
		headers[key] = value
	}
	return headers
}

func openAIHeaders(cfg config.AISettings) map[string]string {
	return withOpenCodeHeaders(cfg, map[string]string{
		"Authorization": "Bearer " + strings.TrimSpace(cfg.APIKey),
	})
}
