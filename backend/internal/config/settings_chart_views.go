package config

import (
	"encoding/json"
	"errors"
	"strings"
)

// Settings persists server-wide preferences that are not connection specific.
// ChartView is a named, optionally shared chart configuration for one
// connection/database/collection scope.
type ChartView struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Config    json.RawMessage `json:"config"`
	Filter    string          `json:"filter,omitempty"`
	Pinned    bool            `json:"pinned,omitempty"`
	UpdatedAt string          `json:"updatedAt,omitempty"`
	UpdatedBy string          `json:"updatedBy,omitempty"`
}

// ErrChartViewsConflict is returned when a chart-view write is based on a stale
// version.
var ErrChartViewsConflict = errors.New("chart views were changed by someone else")

// GetChartViews returns a copy of the shared views for one scope.
func (s *Settings) GetChartViews(scope string) []ChartView {
	s.mu.RLock()
	defer s.mu.RUnlock()
	views := s.ChartViews[scope]
	out := make([]ChartView, len(views))
	copy(out, views)
	return out
}

// ChartViewsForConnection returns every shared view whose scope belongs to the
// connection, used by the connection overview's pinned charts.
func (s *Settings) ChartViewsForConnection(connectionID string) map[string][]ChartView {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := map[string][]ChartView{}
	prefix := connectionID + "::"
	for scope, views := range s.ChartViews {
		if strings.HasPrefix(scope, prefix) && len(views) > 0 {
			copied := make([]ChartView, len(views))
			copy(copied, views)
			out[scope] = copied
		}
	}
	return out
}

// ChartViewsRevision returns the current write version for a scope.
func (s *Settings) ChartViewsRevision(scope string) int64 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.ChartViewsVersion[scope]
}

// SetChartViews replaces the shared views for one scope. When expected is not
// nil the write fails with ErrChartViewsConflict if another client has written
// since that version.
func (s *Settings) SetChartViews(scope string, views []ChartView, expected *int64) (int64, error) {
	s.mu.Lock()
	s.ensureMapsLocked()
	current := s.ChartViewsVersion[scope]
	if expected != nil && *expected != current {
		s.mu.Unlock()
		return current, ErrChartViewsConflict
	}
	if len(views) == 0 {
		delete(s.ChartViews, scope)
	} else {
		s.ChartViews[scope] = append([]ChartView(nil), views...)
	}
	next := current + 1
	s.ChartViewsVersion[scope] = next
	s.mu.Unlock()
	if s.path == "" {
		return next, nil
	}
	if err := s.persist(); err != nil {
		return next, err
	}
	return next, nil
}
