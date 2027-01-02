package config

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// DashboardConfig is a named, team-shared layout over the pinned chart views.
// Range is a rolling time window in minutes: nil keeps each chart's own setting,
// 0 means all data, and positive values override the window for every temporal
// chart on the dashboard.
type DashboardConfig struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Order     []string       `json:"order,omitempty"`
	Spans     map[string]int `json:"spans,omitempty"`
	RowSpans  map[string]int `json:"rowSpans,omitempty"`
	Hidden    []string       `json:"hidden,omitempty"`
	Filter    string         `json:"filter,omitempty"`
	Columns   int            `json:"columns,omitempty"`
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
	if d.RowSpans != nil {
		rows := make(map[string]int, len(d.RowSpans))
		for key, value := range d.RowSpans {
			rows[key] = value
		}
		d.RowSpans = rows
	}
	if d.Range != nil {
		value := *d.Range
		d.Range = &value
	}
	return d
}

type sharedSettingDoc struct {
	ID           string `bson:"_id"`
	Scope        string `bson:"scope,omitempty"`
	ConnectionID string `bson:"connectionId,omitempty"`
	Version      int64  `bson:"version"`
	Data         string `bson:"data"`
}

// SetCoordinationCollection switches shared dashboards and chart views to a
// coordination collection so multiple instances see the same team state.
func (s *Settings) SetCoordinationCollection(coll *mongo.Collection) {
	if coll == nil {
		return
	}
	s.mu.Lock()
	s.coord = coll
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, _ = coll.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "connectionId", Value: 1}},
		Options: options.Index().SetName("shared_settings_connection"),
	})
}

func (s *Settings) coordination() *mongo.Collection {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.coord
}

// GetDashboards returns a deep copy of the shared dashboards and its version.
func (s *Settings) GetDashboards() ([]DashboardConfig, int64) {
	if coll := s.coordination(); coll != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		var doc sharedSettingDoc
		err := coll.FindOne(ctx, bson.M{"_id": "dashboards"}).Decode(&doc)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return []DashboardConfig{}, 0
		}
		if err != nil {
			s.mu.RLock()
			defer s.mu.RUnlock()
			out := make([]DashboardConfig, len(s.Dashboards))
			for i, dashboard := range s.Dashboards {
				out[i] = cloneDashboard(dashboard)
			}
			return out, s.DashboardsVersion
		}
		var list []DashboardConfig
		if err := json.Unmarshal([]byte(doc.Data), &list); err != nil {
			list = []DashboardConfig{}
		}
		return list, doc.Version
	}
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
	nextList := make([]DashboardConfig, len(dashboards))
	for i, dashboard := range dashboards {
		nextList[i] = cloneDashboard(dashboard)
	}
	if coll := s.coordination(); coll != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		raw, err := json.Marshal(nextList)
		if err != nil {
			return 0, err
		}
		var existing sharedSettingDoc
		err = coll.FindOne(ctx, bson.M{"_id": "dashboards"}).Decode(&existing)
		found := err == nil
		if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			return 0, err
		}
		if found && expected != nil && existing.Version != *expected {
			return existing.Version, ErrDashboardsConflict
		}
		if !found && expected != nil && *expected != 0 {
			return 0, ErrDashboardsConflict
		}
		next := existing.Version + 1
		if !found {
			next = 1
		}
		if found {
			res, err := coll.UpdateOne(ctx,
				bson.M{"_id": "dashboards", "version": existing.Version},
				bson.M{"$set": bson.M{"data": string(raw), "version": next}},
			)
			if err != nil {
				return existing.Version, err
			}
			if res.MatchedCount == 0 {
				return existing.Version, ErrDashboardsConflict
			}
		} else {
			if _, err := coll.InsertOne(ctx, sharedSettingDoc{ID: "dashboards", Version: next, Data: string(raw)}); err != nil {
				if mongo.IsDuplicateKeyError(err) {
					return 0, ErrDashboardsConflict
				}
				return 0, err
			}
		}
		s.mu.Lock()
		s.Dashboards = nextList
		s.DashboardsVersion = next
		s.mu.Unlock()
		return next, nil
	}
	s.mu.Lock()
	current := s.DashboardsVersion
	if expected != nil && *expected != current {
		s.mu.Unlock()
		return current, ErrDashboardsConflict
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
