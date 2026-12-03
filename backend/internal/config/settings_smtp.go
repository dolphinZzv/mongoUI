package config

// SMTPSettings configures outbound alert email. Password is encrypted at rest.
type SMTPSettings struct {
	Enabled  bool   `json:"enabled"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password,omitempty"`
	From     string `json:"from"`
}

// GetSMTP returns SMTP settings with the password decrypted.
func (s *Settings) GetSMTP() (SMTPSettings, error) {
	s.mu.RLock()
	cfg := s.SMTP
	cipher := s.cipher
	s.mu.RUnlock()
	if cipher == nil || cfg.Password == "" {
		return cfg, nil
	}
	password, err := cipher.Decrypt(cfg.Password)
	if err != nil {
		return SMTPSettings{}, err
	}
	cfg.Password = password
	return cfg, nil
}

// SetSMTP replaces SMTP settings, encrypting the password.
func (s *Settings) SetSMTP(cfg SMTPSettings) error {
	s.mu.Lock()
	cipher := s.cipher
	if cipher != nil {
		var err error
		if cfg.Password, err = cipher.Encrypt(cfg.Password); err != nil {
			s.mu.Unlock()
			return err
		}
	}
	s.SMTP = cfg
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}
