package config

import "errors"

// DashboardConfig is a named, team-shared layout over the pinned chart views.
// Range is a rolling time window in minutes: nil keeps each chart's own setting,
// 0 means all data, and positive values override the window for every temporal
// chart on the dashboard.
type DashboardConfig struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Order     []string       `json:"order,omitempty"`
	Spans     map[string]int `json:"spans,omitempty"`
	Hidden    []string       `json:"hidden,omitempty"`
	Filter    string         `json:"filter,omitempty"`
	Range     *int           `json:"range,omitempty"`
	Refresh   int            `json:"refresh,omitempty"`
	UpdatedAt string         `json:"updatedAt,omitempty"`
	UpdatedBy string         `json:"updatedBy,omitempty"`
}

// ErrDashboardsConflict is returned when a dashboard write is based on a stale
// version.
var ErrDashboardsConflict = errors.New("dashboards were changed by someone else")

func cloneDashboard(d DashboardConfig) DashboardConfig {
	d.Order = append([]string(nil), d.Order...)
	d.Hidden = append([]string(nil), d.Hidden...)
	if d.Spans != nil {
		spans := make(map[string]int, len(d.Spans))
		for key, value := range d.Spans {
			spans[key] = value
		}
		d.Spans = spans
	}
	if d.Range != nil {
		value := *d.Range
		d.Range = &value
	}
	return d
}

// GetDashboards returns a deep copy of the shared dashboards and its version.
func (s *Settings) GetDashboards() ([]DashboardConfig, int64) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]DashboardConfig, len(s.Dashboards))
	for i, dashboard := range s.Dashboards {
		out[i] = cloneDashboard(dashboard)
	}
	return out, s.DashboardsVersion
}

// SetDashboards replaces the shared dashboards. When expected is not nil the
// write fails if another client has written since that version.
func (s *Settings) SetDashboards(dashboards []DashboardConfig, expected *int64) (int64, error) {
	s.mu.Lock()
	current := s.DashboardsVersion
	if expected != nil && *expected != current {
		s.mu.Unlock()
		return current, ErrDashboardsConflict
	}
	nextList := make([]DashboardConfig, len(dashboards))
	for i, dashboard := range dashboards {
		nextList[i] = cloneDashboard(dashboard)
	}
	s.Dashboards = nextList
	next := current + 1
	s.DashboardsVersion = next
	s.mu.Unlock()
	if s.path == "" {
		return next, nil
	}
	if err := s.persist(); err != nil {
		return next, err
	}
	return next, nil
}
