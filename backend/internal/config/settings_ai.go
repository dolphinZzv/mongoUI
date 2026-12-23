package config

import "strings"

// LocalAIUser is the AI settings key used when authentication is disabled, so a
// single-install deployment still has one BYOK profile.
const LocalAIUser = "local"

// Defaults and bounds for automatic conversation handoff. These are defaults
// only; each account can override them in Settings → AI.
const (
	DefaultHandoffMessageThreshold   = 32
	DefaultHandoffTokenThreshold     = 20_000
	DefaultHandoffCharThreshold      = 80_000
	MinHandoffMessageThreshold       = 4
	MaxHandoffMessageThreshold       = 500
	MinHandoffTokenThreshold         = 1_000
	MaxHandoffTokenThreshold         = 500_000
	MinHandoffCharThreshold          = 4_000
	MaxHandoffCharThreshold          = 2_000_000
	DefaultAgentMaxSteps             = 12
	MinAgentMaxSteps                 = 1
	MaxAgentMaxSteps                 = 100
	DefaultAgentTurnTimeoutSeconds   = 180
	MinAgentTurnTimeoutSeconds       = 10
	MaxAgentTurnTimeoutSeconds       = 3600
	DefaultAgentCommandWaitSeconds   = 45
	MinAgentCommandWaitSeconds       = 5
	MaxAgentCommandWaitSeconds       = 300
	DefaultAgentScriptTimeoutSeconds = 60
	MinAgentScriptTimeoutSeconds     = 5
	MaxAgentScriptTimeoutSeconds     = 3600
	DefaultAgentToolResultMaxChars   = 24_000
	MinAgentToolResultMaxChars       = 1_000
	MaxAgentToolResultMaxChars       = 200_000
	DefaultHandoffTimeoutSeconds     = 60
	MinHandoffTimeoutSeconds         = 10
	MaxHandoffTimeoutSeconds         = 3600
	DefaultHandoffTranscriptMaxChars = 60_000
	MinHandoffTranscriptMaxChars     = 2_000
	MaxHandoffTranscriptMaxChars     = 500_000
	DefaultHandoffSummaryMaxChars    = 12_000
	MinHandoffSummaryMaxChars        = 500
	MaxHandoffSummaryMaxChars        = 100_000
	DefaultAIRequestTimeoutSeconds   = 90
	MinAIRequestTimeoutSeconds       = 10
	MaxAIRequestTimeoutSeconds       = 600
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
	Provider                  string `json:"provider"` // openai | gemini | anthropic | opencode | adk
	BaseURL                   string `json:"baseURL"`
	Model                     string `json:"model"`
	APIMode                   string `json:"apiMode"` // chat | responses (OpenAI only)
	APIKey                    string `json:"apiKey"`
	ADKEndpoint               string `json:"adkEndpoint"`
	ADKAppName                string `json:"adkAppName"`
	ADKUserID                 string `json:"adkUserID"`
	ADKToken                  string `json:"adkToken"`
	OpenCodeSessionID         string `json:"openCodeSessionID,omitempty"`
	SystemPrompt              string `json:"systemPrompt,omitempty"`
	ChatHistoryMode           string `json:"chatHistoryMode,omitempty"`
	AllowAgentJS              bool   `json:"allowAgentJS,omitempty"`
	AllowAgentScript          bool   `json:"allowAgentScript,omitempty"`
	HandoffMode               string `json:"handoffMode,omitempty"` // auto | manual
	HandoffMessageThreshold   int    `json:"handoffMessageThreshold,omitempty"`
	HandoffTokenThreshold     int    `json:"handoffTokenThreshold,omitempty"`
	HandoffCharThreshold      int    `json:"handoffCharThreshold,omitempty"`
	HandoffPrompt             string `json:"handoffPrompt,omitempty"`
	AgentMaxSteps             *int   `json:"agentMaxSteps,omitempty"`
	AgentTurnTimeoutSeconds   int    `json:"agentTurnTimeoutSeconds,omitempty"`
	AgentCommandWaitSeconds   int    `json:"agentCommandWaitSeconds,omitempty"`
	AgentScriptTimeoutSeconds int    `json:"agentScriptTimeoutSeconds,omitempty"`
	AgentToolResultMaxChars   int    `json:"agentToolResultMaxChars,omitempty"`
	HandoffTimeoutSeconds     int    `json:"handoffTimeoutSeconds,omitempty"`
	HandoffTranscriptMaxChars int    `json:"handoffTranscriptMaxChars,omitempty"`
	HandoffSummaryMaxChars    int    `json:"handoffSummaryMaxChars,omitempty"`
	AIRequestTimeoutSeconds   int    `json:"aiRequestTimeoutSeconds,omitempty"`
}

// AgentStepLimit returns the configured per-turn tool-call limit and whether
// it is unlimited (explicit 0). Missing values use the default limit.
func orDefault(value, fallback int) int {
	if value <= 0 {
		return fallback
	}
	return value
}

// EffectiveAgentTurnTimeoutSeconds returns the configured per-turn timeout,
// falling back to the default for older settings files.
func (a AISettings) EffectiveAgentTurnTimeoutSeconds() int {
	return orDefault(a.AgentTurnTimeoutSeconds, DefaultAgentTurnTimeoutSeconds)
}

func (a AISettings) EffectiveAgentCommandWaitSeconds() int {
	return orDefault(a.AgentCommandWaitSeconds, DefaultAgentCommandWaitSeconds)
}

func (a AISettings) EffectiveAgentScriptTimeoutSeconds() int {
	return orDefault(a.AgentScriptTimeoutSeconds, DefaultAgentScriptTimeoutSeconds)
}

func (a AISettings) EffectiveAgentToolResultMaxChars() int {
	return orDefault(a.AgentToolResultMaxChars, DefaultAgentToolResultMaxChars)
}

func (a AISettings) EffectiveHandoffTimeoutSeconds() int {
	return orDefault(a.HandoffTimeoutSeconds, DefaultHandoffTimeoutSeconds)
}

func (a AISettings) EffectiveHandoffTranscriptMaxChars() int {
	return orDefault(a.HandoffTranscriptMaxChars, DefaultHandoffTranscriptMaxChars)
}

func (a AISettings) EffectiveHandoffSummaryMaxChars() int {
	return orDefault(a.HandoffSummaryMaxChars, DefaultHandoffSummaryMaxChars)
}

func (a AISettings) EffectiveAIRequestTimeoutSeconds() int {
	return orDefault(a.AIRequestTimeoutSeconds, DefaultAIRequestTimeoutSeconds)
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
