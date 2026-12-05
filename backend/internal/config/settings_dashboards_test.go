package config

import (
	"errors"
	"testing"
)

func intPtr(value int) *int { return &value }

func TestDashboardSettingsRoundTrip(t *testing.T) {
	s := NewSettings(DefaultMCPSettings())
	if list, version := s.GetDashboards(); len(list) != 0 || version != 0 {
		t.Fatalf("initial dashboards = %#v version=%d", list, version)
	}

	dashboard := DashboardConfig{
		ID:      "main",
		Name:    "Main",
		Order:   []string{"a", "b"},
		Spans:   map[string]int{"a": 2},
		Hidden:  []string{"c"},
		Filter:  `{"status":"active"}`,
		Range:   intPtr(60),
		Refresh: 30,
	}
	version := int64(0)
	next, err := s.SetDashboards([]DashboardConfig{dashboard}, &version)
	if err != nil {
		t.Fatal(err)
	}
	if next != 1 {
		t.Fatalf("version = %d, want 1", next)
	}

	list, current := s.GetDashboards()
	if current != 1 || len(list) != 1 {
		t.Fatalf("dashboards = %#v version=%d", list, current)
	}
	got := list[0]
	if got.ID != "main" || got.Name != "Main" || got.Refresh != 30 || got.Range == nil || *got.Range != 60 {
		t.Fatalf("dashboard = %#v", got)
	}

	// The returned value must be a deep copy.
	got.Order[0] = "changed"
	got.Hidden[0] = "changed"
	got.Spans["a"] = 3
	*got.Range = 0
	again, _ := s.GetDashboards()
	stored := again[0]
	if stored.Order[0] != "a" || stored.Hidden[0] != "c" || stored.Spans["a"] != 2 || *stored.Range != 60 {
		t.Fatalf("stored dashboard was mutated: %#v", stored)
	}
}

func TestDashboardSettingsConflict(t *testing.T) {
	s := NewSettings(DefaultMCPSettings())
	stale := int64(0)
	if _, err := s.SetDashboards([]DashboardConfig{{ID: "a", Name: "A"}}, &stale); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetDashboards([]DashboardConfig{{ID: "b", Name: "B"}}, &stale); !errors.Is(err, ErrDashboardsConflict) {
		t.Fatalf("stale write error = %v, want conflict", err)
	}
}
