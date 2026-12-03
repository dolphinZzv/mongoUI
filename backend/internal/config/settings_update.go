package config

import "time"

// UpdateSettings controls the automatic self-updater.
type UpdateSettings struct {
	// Auto enables the periodic update check/install.
	Auto bool `json:"auto"`
	// IntervalMinutes is how often to check, defaulting to 10 minutes.
	IntervalMinutes int `json:"intervalMinutes"`
}

// DefaultUpdateSettings enables automatic updates every 10 minutes.
func DefaultUpdateSettings() UpdateSettings {
	return UpdateSettings{Auto: true, IntervalMinutes: 10}
}

// UpdateInterval enforces sane bounds so a misconfigured value cannot hammer
// the GitHub API (minimum 5 minutes).
func (u UpdateSettings) UpdateInterval() time.Duration {
	minutes := u.IntervalMinutes
	if minutes < 5 {
		minutes = 5
	}
	return time.Duration(minutes) * time.Minute
}

// GetUpdate returns a copy of the automatic-update settings.
func (s *Settings) GetUpdate() UpdateSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.Update
}

// SetUpdate replaces the automatic-update settings and persists them.
func (s *Settings) SetUpdate(update UpdateSettings) error {
	s.mu.Lock()
	s.Update = update
	s.mu.Unlock()

	if s.path == "" {
		return nil
	}
	return s.persist()
}
