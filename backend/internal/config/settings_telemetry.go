package config

// GetErrorTracking reports whether Catch error tracking is enabled.
func (s *Settings) GetErrorTracking() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.ErrorTracking
}

// SetErrorTracking persists the Catch error tracking switch.
func (s *Settings) SetErrorTracking(enabled bool) error {
	s.mu.Lock()
	s.ErrorTracking = enabled
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}
