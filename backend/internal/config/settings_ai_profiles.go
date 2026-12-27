package config

import (
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
)

const maxAIProfiles = 20

// AIProfile is a named, encrypted BYOK configuration. Config keeps the full
// provider settings so selecting a profile can swap credentials/endpoints
// without losing the account's agent preferences.
type AIProfile struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	Config    AISettings `json:"config"`
	UpdatedAt string     `json:"updatedAt"`
}

func (s *Settings) decryptAIProfile(profile AIProfile, cipher *Cipher) (AIProfile, error) {
	if cipher == nil {
		return profile, nil
	}
	var err error
	if profile.Config.APIKey, err = cipher.Decrypt(profile.Config.APIKey); err != nil {
		return AIProfile{}, err
	}
	if profile.Config.ADKToken, err = cipher.Decrypt(profile.Config.ADKToken); err != nil {
		return AIProfile{}, err
	}
	return profile, nil
}

// GetAIProfiles returns the account's named BYOK profiles with decryptable
// credentials in memory. Callers must never serialise the secrets to clients.
func (s *Settings) GetAIProfiles(userID string) ([]AIProfile, error) {
	key := aiUserKey(userID)
	s.mu.RLock()
	list := append([]AIProfile(nil), s.AIProfiles[key]...)
	cipher := s.cipher
	s.mu.RUnlock()
	out := make([]AIProfile, 0, len(list))
	for _, profile := range list {
		decrypted, err := s.decryptAIProfile(profile, cipher)
		if err != nil {
			return nil, err
		}
		out = append(out, decrypted)
	}
	return out, nil
}

// GetAIProfileActive returns the selected profile ID for the account.
func (s *Settings) GetAIProfileActive(userID string) string {
	key := aiUserKey(userID)
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.AIProfileActive[key]
}

// SaveAIProfile creates or updates a named profile, encrypting credentials.
func (s *Settings) SaveAIProfile(userID string, profile AIProfile) (AIProfile, error) {
	profile.Name = strings.TrimSpace(profile.Name)
	if profile.Name == "" {
		return AIProfile{}, errors.New("profile name is required")
	}
	if profile.ID == "" {
		profile.ID = uuid.NewString()
	}
	profile.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	plain := profile
	key := aiUserKey(userID)
	s.mu.Lock()
	cipher := s.cipher
	if cipher != nil {
		var err error
		if profile.Config.APIKey, err = cipher.Encrypt(profile.Config.APIKey); err != nil {
			s.mu.Unlock()
			return AIProfile{}, err
		}
		if profile.Config.ADKToken, err = cipher.Encrypt(profile.Config.ADKToken); err != nil {
			s.mu.Unlock()
			return AIProfile{}, err
		}
	}
	s.ensureMapsLocked()
	list := s.AIProfiles[key]
	replaced := false
	for index := range list {
		if list[index].ID == profile.ID {
			list[index] = profile
			replaced = true
			break
		}
	}
	if !replaced {
		if len(list) >= maxAIProfiles {
			s.mu.Unlock()
			return AIProfile{}, errors.New("at most 20 BYOK profiles are allowed")
		}
		list = append(list, profile)
	}
	s.AIProfiles[key] = list
	s.mu.Unlock()
	if s.path != "" {
		if err := s.persist(); err != nil {
			return AIProfile{}, err
		}
	}
	return plain, nil
}

// DeleteAIProfile removes a profile and clears the active pointer if needed.
func (s *Settings) DeleteAIProfile(userID, id string) error {
	key := aiUserKey(userID)
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("profile id is required")
	}
	s.mu.Lock()
	s.ensureMapsLocked()
	list := s.AIProfiles[key]
	found := false
	next := make([]AIProfile, 0, len(list))
	for _, profile := range list {
		if profile.ID == id {
			found = true
			continue
		}
		next = append(next, profile)
	}
	if !found {
		s.mu.Unlock()
		return errors.New("profile not found")
	}
	s.AIProfiles[key] = next
	if s.AIProfileActive[key] == id {
		delete(s.AIProfileActive, key)
	}
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}

// SelectAIProfile copies a stored profile's provider credentials into the
// account's active AI settings, preserving agent preferences.
func (s *Settings) SelectAIProfile(userID, id string) (AISettings, error) {
	key := aiUserKey(userID)
	id = strings.TrimSpace(id)
	s.mu.Lock()
	cipher := s.cipher
	list := s.AIProfiles[key]
	var target *AIProfile
	for index := range list {
		if list[index].ID == id {
			profile := list[index]
			target = &profile
			break
		}
	}
	if target == nil {
		s.mu.Unlock()
		return AISettings{}, errors.New("profile not found")
	}
	decrypted, err := s.decryptAIProfile(*target, cipher)
	if err != nil {
		s.mu.Unlock()
		return AISettings{}, err
	}
	current := s.AIByUser[key]
	if strings.TrimSpace(current.Provider) == "" {
		current = decrypted.Config
	} else {
		current.Provider = decrypted.Config.Provider
		current.BaseURL = decrypted.Config.BaseURL
		current.Model = decrypted.Config.Model
		current.APIMode = decrypted.Config.APIMode
		current.APIKey = decrypted.Config.APIKey
		current.ADKEndpoint = decrypted.Config.ADKEndpoint
		current.ADKAppName = decrypted.Config.ADKAppName
		current.ADKUserID = decrypted.Config.ADKUserID
		current.ADKToken = decrypted.Config.ADKToken
		current.OpenCodeSessionID = decrypted.Config.OpenCodeSessionID
	}
	if cipher != nil {
		if current.APIKey, err = cipher.Encrypt(current.APIKey); err != nil {
			s.mu.Unlock()
			return AISettings{}, err
		}
		if current.ADKToken, err = cipher.Encrypt(current.ADKToken); err != nil {
			s.mu.Unlock()
			return AISettings{}, err
		}
	}
	s.ensureMapsLocked()
	s.AIByUser[key] = current
	s.AIProfileActive[key] = id
	s.mu.Unlock()
	if s.path != "" {
		if err := s.persist(); err != nil {
			return AISettings{}, err
		}
	}
	return decrypted.Config, nil
}
