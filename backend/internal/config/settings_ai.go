package config

import "strings"

// LocalAIUser is the AI settings key used when authentication is disabled, so a
// single-install deployment still has one BYOK profile.
const LocalAIUser = "local"

// Defaults and bounds for automatic conversation handoff. These are defaults
// only; each account can override them in Settings → AI.
const (
	DefaultHandoffMessageThreshold = 32
	DefaultHandoffTokenThreshold   = 20_000
	DefaultHandoffCharThreshold    = 80_000
	MinHandoffMessageThreshold     = 4
	MaxHandoffMessageThreshold     = 500
	MinHandoffTokenThreshold       = 1_000
	MaxHandoffTokenThreshold       = 500_000
	MinHandoffCharThreshold        = 4_000
	MaxHandoffCharThreshold        = 2_000_000
	DefaultAgentMaxSteps           = 12
	MinAgentMaxSteps               = 1
	MaxAgentMaxSteps               = 100
	DefaultAgentTurnTimeoutSeconds = 180
	MinAgentTurnTimeoutSeconds     = 10
	MaxAgentTurnTimeoutSeconds     = 3600
)

// aiUserKey normalizes an account ID for the per-user AI settings map. An empty
// ID means auth is disabled and maps to the shared local profile.
func aiUserKey(userID string) string {
	if key := strings.TrimSpace(userID); key != "" {
		return key
	}
	return LocalAIUser
}

// AISettings configures the BYOK model used by natural-language filter
// generation. Settings are stored per account; APIKey and ADKToken are
// encrypted at rest by Settings.
type AISettings struct {
	Provider                string `json:"provider"` // openai | gemini | adk
	BaseURL                 string `json:"baseURL"`
	Model                   string `json:"model"`
	APIMode                 string `json:"apiMode"` // chat | responses (OpenAI only)
	APIKey                  string `json:"apiKey"`
	ADKEndpoint             string `json:"adkEndpoint"`
	ADKAppName              string `json:"adkAppName"`
	ADKUserID               string `json:"adkUserID"`
	ADKToken                string `json:"adkToken"`
	SystemPrompt            string `json:"systemPrompt,omitempty"`
	ChatHistoryMode         string `json:"chatHistoryMode,omitempty"`
	AllowAgentJS            bool   `json:"allowAgentJS,omitempty"`
	AllowAgentScript        bool   `json:"allowAgentScript,omitempty"`
	HandoffMode             string `json:"handoffMode,omitempty"` // auto | manual
	HandoffMessageThreshold int    `json:"handoffMessageThreshold,omitempty"`
	HandoffTokenThreshold   int    `json:"handoffTokenThreshold,omitempty"`
	HandoffCharThreshold    int    `json:"handoffCharThreshold,omitempty"`
	HandoffPrompt           string `json:"handoffPrompt,omitempty"`
	AgentMaxSteps           *int   `json:"agentMaxSteps,omitempty"`
	AgentTurnTimeoutSeconds int    `json:"agentTurnTimeoutSeconds,omitempty"`
}

// AgentStepLimit returns the configured per-turn tool-call limit and whether
// it is unlimited (explicit 0). Missing values use the default limit.
// EffectiveAgentTurnTimeoutSeconds returns the configured per-turn timeout,
// falling back to the default for older settings files.
func (a AISettings) EffectiveAgentTurnTimeoutSeconds() int {
	if a.AgentTurnTimeoutSeconds <= 0 {
		return DefaultAgentTurnTimeoutSeconds
	}
	return a.AgentTurnTimeoutSeconds
}

func (a AISettings) AgentStepLimit() (limit int, unlimited bool) {
	if a.AgentMaxSteps == nil {
		return DefaultAgentMaxSteps, false
	}
	if *a.AgentMaxSteps == 0 {
		return 0, true
	}
	return *a.AgentMaxSteps, false
}

// HandoffConfig returns effective handoff settings, applying defaults for
// installations whose saved settings predate these fields.
func (a AISettings) HandoffConfig() (auto bool, messageLimit, tokenLimit, charLimit int) {
	auto = strings.ToLower(strings.TrimSpace(a.HandoffMode)) != "manual"
	messageLimit = a.HandoffMessageThreshold
	if messageLimit <= 0 {
		messageLimit = DefaultHandoffMessageThreshold
	}
	tokenLimit = a.HandoffTokenThreshold
	if tokenLimit <= 0 {
		tokenLimit = DefaultHandoffTokenThreshold
	}
	charLimit = a.HandoffCharThreshold
	if charLimit <= 0 {
		charLimit = DefaultHandoffCharThreshold
	}
	return auto, messageLimit, tokenLimit, charLimit
}

// GetAI returns the account's AI settings with credentials decrypted.
func (s *Settings) GetAI(userID string) (AISettings, error) {
	key := aiUserKey(userID)
	s.mu.RLock()
	ai := s.AIByUser[key]
	cipher := s.cipher
	s.mu.RUnlock()
	if cipher == nil {
		return ai, nil
	}
	var err error
	if ai.APIKey, err = cipher.Decrypt(ai.APIKey); err != nil {
		return AISettings{}, err
	}
	if ai.ADKToken, err = cipher.Decrypt(ai.ADKToken); err != nil {
		return AISettings{}, err
	}
	return ai, nil
}

// SetAI replaces one account's AI settings, encrypting credentials before they
// are persisted. An empty provider removes the profile.
func (s *Settings) SetAI(userID string, ai AISettings) error {
	key := aiUserKey(userID)
	s.mu.Lock()
	cipher := s.cipher
	if cipher != nil {
		var err error
		if ai.APIKey, err = cipher.Encrypt(ai.APIKey); err != nil {
			s.mu.Unlock()
			return err
		}
		if ai.ADKToken, err = cipher.Encrypt(ai.ADKToken); err != nil {
			s.mu.Unlock()
			return err
		}
	}
	s.ensureMapsLocked()
	if strings.TrimSpace(ai.Provider) == "" {
		delete(s.AIByUser, key)
	} else {
		s.AIByUser[key] = ai
	}
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}
