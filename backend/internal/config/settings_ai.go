package config

import "strings"

// LocalAIUser is the AI settings key used when authentication is disabled, so a
// single-install deployment still has one BYOK profile.
const LocalAIUser = "local"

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
	Provider         string `json:"provider"` // openai | gemini | adk
	BaseURL          string `json:"baseURL"`
	Model            string `json:"model"`
	APIMode          string `json:"apiMode"` // chat | responses (OpenAI only)
	APIKey           string `json:"apiKey"`
	ADKEndpoint      string `json:"adkEndpoint"`
	ADKAppName       string `json:"adkAppName"`
	ADKUserID        string `json:"adkUserID"`
	ADKToken         string `json:"adkToken"`
	SystemPrompt     string `json:"systemPrompt,omitempty"`
	ChatHistoryMode  string `json:"chatHistoryMode,omitempty"`
	AllowAgentJS     bool   `json:"allowAgentJS,omitempty"`
	AllowAgentScript bool   `json:"allowAgentScript,omitempty"`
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
