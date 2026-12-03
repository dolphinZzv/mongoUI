package config

// AlertRule is a server-side threshold alert. Secrets are encrypted at rest.
type AlertRule struct {
	ID              string  `json:"id"`
	Name            string  `json:"name"`
	ConnectionID    string  `json:"connectionId"`
	Database        string  `json:"database"`
	Collection      string  `json:"collection"`
	Filter          string  `json:"filter"`
	Metric          string  `json:"metric"` // count | value
	Pipeline        string  `json:"pipeline,omitempty"`
	ValueField      string  `json:"valueField,omitempty"`
	Operator        string  `json:"operator"` // above | below
	Threshold       float64 `json:"threshold"`
	IntervalSeconds int     `json:"intervalSeconds"`
	CooldownSeconds int     `json:"cooldownSeconds"`
	WebhookURL      string  `json:"webhookUrl,omitempty"`
	WebhookSecret   string  `json:"webhookSecret,omitempty"`
	EmailTo         string  `json:"emailTo,omitempty"`
	Enabled         bool    `json:"enabled"`
}

// ReportRule is a scheduled read-only data report delivered by email/webhook.
type ReportRule struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	ConnectionID    string `json:"connectionId"`
	Database        string `json:"database"`
	Collection      string `json:"collection"`
	Filter          string `json:"filter,omitempty"`
	Pipeline        string `json:"pipeline,omitempty"`
	Limit           int    `json:"limit,omitempty"`
	IntervalSeconds int    `json:"intervalSeconds"`
	WebhookURL      string `json:"webhookUrl,omitempty"`
	WebhookSecret   string `json:"webhookSecret,omitempty"`
	EmailTo         string `json:"emailTo,omitempty"`
	Enabled         bool   `json:"enabled"`
}

// Runbook is a scheduled mongosh-style script.
type Runbook struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	ConnectionID    string `json:"connectionId"`
	Database        string `json:"database"`
	Script          string `json:"script"`
	IntervalSeconds int    `json:"intervalSeconds"`
	TimeoutSeconds  int    `json:"timeoutSeconds"`
	Enabled         bool   `json:"enabled"`
}

// GetAlerts returns the alert rules with webhook secrets decrypted.
func (s *Settings) GetAlerts() ([]AlertRule, error) {
	s.mu.RLock()
	rules := make([]AlertRule, 0, len(s.Alerts))
	cipher := s.cipher
	for _, rule := range s.Alerts {
		rules = append(rules, rule)
	}
	s.mu.RUnlock()
	if cipher == nil {
		return rules, nil
	}
	for i := range rules {
		var err error
		if rules[i].WebhookSecret, err = cipher.Decrypt(rules[i].WebhookSecret); err != nil {
			return nil, err
		}
	}
	return rules, nil
}

// SetAlerts replaces the alert rules, encrypting webhook secrets.
func (s *Settings) SetAlerts(rules []AlertRule) error {
	s.mu.Lock()
	cipher := s.cipher
	next := make(map[string]AlertRule, len(rules))
	for _, rule := range rules {
		if cipher != nil {
			var err error
			if rule.WebhookSecret, err = cipher.Encrypt(rule.WebhookSecret); err != nil {
				s.mu.Unlock()
				return err
			}
		}
		next[rule.ID] = rule
	}
	s.Alerts = next
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}

// GetRunbooks returns a copy of the scheduled runbooks.
func (s *Settings) GetRunbooks() []Runbook {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Runbook, 0, len(s.Runbooks))
	for _, runbook := range s.Runbooks {
		out = append(out, runbook)
	}
	return out
}

// SetRunbooks replaces the scheduled runbooks.
func (s *Settings) SetRunbooks(runbooks []Runbook) error {
	s.mu.Lock()
	next := make(map[string]Runbook, len(runbooks))
	for _, runbook := range runbooks {
		next[runbook.ID] = runbook
	}
	s.Runbooks = next
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}

// GetReports returns a copy of the scheduled data reports with secrets decrypted.
func (s *Settings) GetReports() ([]ReportRule, error) {
	s.mu.RLock()
	reports := make([]ReportRule, 0, len(s.Reports))
	cipher := s.cipher
	for _, report := range s.Reports {
		reports = append(reports, report)
	}
	s.mu.RUnlock()
	if cipher == nil {
		return reports, nil
	}
	for i := range reports {
		var err error
		if reports[i].WebhookSecret, err = cipher.Decrypt(reports[i].WebhookSecret); err != nil {
			return nil, err
		}
	}
	return reports, nil
}

// SetReports replaces the scheduled reports, encrypting webhook secrets.
func (s *Settings) SetReports(reports []ReportRule) error {
	s.mu.Lock()
	cipher := s.cipher
	next := make(map[string]ReportRule, len(reports))
	for _, report := range reports {
		if cipher != nil {
			var err error
			if report.WebhookSecret, err = cipher.Encrypt(report.WebhookSecret); err != nil {
				s.mu.Unlock()
				return err
			}
		}
		next[report.ID] = report
	}
	s.Reports = next
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}
