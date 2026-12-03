package config

import "errors"

// SavedQuery is a reusable SQL statement or aggregation pipeline.
type SavedQuery struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Text      string `json:"text"`
	UpdatedAt string `json:"updatedAt,omitempty"`
	UpdatedBy string `json:"updatedBy,omitempty"`
}

// ErrSavedQueriesConflict is returned when a saved-query write is based on a
// stale version.
var ErrSavedQueriesConflict = errors.New("saved queries were changed by someone else")

// GetSavedQueries returns a copy of the team queries for one scope.
func (s *Settings) GetSavedQueries(scope string) []SavedQuery {
	s.mu.RLock()
	defer s.mu.RUnlock()
	queries := s.SavedQueries[scope]
	out := make([]SavedQuery, len(queries))
	copy(out, queries)
	return out
}

// SavedQueriesRevision returns the current write version for a scope.
func (s *Settings) SavedQueriesRevision(scope string) int64 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.SavedQueriesVersion[scope]
}

// SetSavedQueries replaces the team queries for one scope with optimistic
// concurrency control.
func (s *Settings) SetSavedQueries(scope string, queries []SavedQuery, expected *int64) (int64, error) {
	s.mu.Lock()
	s.ensureMapsLocked()
	current := s.SavedQueriesVersion[scope]
	if expected != nil && *expected != current {
		s.mu.Unlock()
		return current, ErrSavedQueriesConflict
	}
	if len(queries) == 0 {
		delete(s.SavedQueries, scope)
	} else {
		s.SavedQueries[scope] = append([]SavedQuery(nil), queries...)
	}
	next := current + 1
	s.SavedQueriesVersion[scope] = next
	s.mu.Unlock()
	if s.path == "" {
		return next, nil
	}
	if err := s.persist(); err != nil {
		return next, err
	}
	return next, nil
}
