package config

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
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

func chartViewsDocID(scope string) string { return "chart_view:" + scope }

// GetChartViews returns a copy of the shared views for one scope.
func (s *Settings) GetChartViews(scope string) []ChartView {
	if coll := s.coordination(); coll != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		var doc sharedSettingDoc
		err := coll.FindOne(ctx, bson.M{"_id": chartViewsDocID(scope)}).Decode(&doc)
		if err != nil {
			return []ChartView{}
		}
		var views []ChartView
		if err := json.Unmarshal([]byte(doc.Data), &views); err != nil {
			return []ChartView{}
		}
		return views
	}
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
	if coll := s.coordination(); coll != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cursor, err := coll.Find(ctx, bson.M{"connectionId": connectionID})
		if err != nil {
			return map[string][]ChartView{}
		}
		defer cursor.Close(ctx)
		var docs []sharedSettingDoc
		if err := cursor.All(ctx, &docs); err != nil {
			return map[string][]ChartView{}
		}
		out := map[string][]ChartView{}
		for _, doc := range docs {
			var views []ChartView
			if err := json.Unmarshal([]byte(doc.Data), &views); err != nil || len(views) == 0 {
				continue
			}
			out[doc.Scope] = views
		}
		return out
	}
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
	if coll := s.coordination(); coll != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		var doc sharedSettingDoc
		if err := coll.FindOne(ctx, bson.M{"_id": chartViewsDocID(scope)}).Decode(&doc); err != nil {
			return 0
		}
		return doc.Version
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.ChartViewsVersion[scope]
}

// SetChartViews replaces the shared views for one scope. When expected is not
// nil the write fails with ErrChartViewsConflict if another client has written
// since that version.
func (s *Settings) SetChartViews(scope string, views []ChartView, expected *int64) (int64, error) {
	if coll := s.coordination(); coll != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		raw, err := json.Marshal(views)
		if err != nil {
			return 0, err
		}
		connectionID := ""
		if parts := strings.SplitN(scope, "::", 2); len(parts) == 2 {
			connectionID = parts[0]
		}
		docID := chartViewsDocID(scope)
		var existing sharedSettingDoc
		err = coll.FindOne(ctx, bson.M{"_id": docID}).Decode(&existing)
		found := err == nil
		if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			return 0, err
		}
		if found && expected != nil && existing.Version != *expected {
			return existing.Version, ErrChartViewsConflict
		}
		if !found && expected != nil && *expected != 0 {
			return 0, ErrChartViewsConflict
		}
		next := existing.Version + 1
		if !found {
			next = 1
		}
		if found {
			res, err := coll.UpdateOne(ctx,
				bson.M{"_id": docID, "version": existing.Version},
				bson.M{"$set": bson.M{"scope": scope, "connectionId": connectionID, "data": string(raw), "version": next}},
			)
			if err != nil {
				return existing.Version, err
			}
			if res.MatchedCount == 0 {
				return existing.Version, ErrChartViewsConflict
			}
		} else {
			doc := sharedSettingDoc{ID: docID, Scope: scope, ConnectionID: connectionID, Version: next, Data: string(raw)}
			if _, err := coll.InsertOne(ctx, doc); err != nil {
				if mongo.IsDuplicateKeyError(err) {
					return 0, ErrChartViewsConflict
				}
				return 0, err
			}
		}
		s.mu.Lock()
		s.ensureMapsLocked()
		if len(views) == 0 {
			delete(s.ChartViews, scope)
		} else {
			s.ChartViews[scope] = append([]ChartView(nil), views...)
		}
		s.ChartViewsVersion[scope] = next
		s.mu.Unlock()
		return next, nil
	}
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
