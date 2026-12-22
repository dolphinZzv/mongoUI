package config

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func TestIntegrationSharedDashboardsAndChartViews(t *testing.T) {
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer client.Disconnect(context.Background())
	if err := client.Ping(ctx, nil); err != nil {
		t.Fatalf("ping: %v", err)
	}
	dbName := fmt.Sprintf("mongoui_settings_coord_%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = client.Database(dbName).Drop(context.Background()) })
	coll := client.Database(dbName).Collection("shared_settings")

	a := NewSettings(DefaultMCPSettings())
	b := NewSettings(DefaultMCPSettings())
	a.SetCoordinationCollection(coll)
	b.SetCoordinationCollection(coll)

	rangeValue := 60
	version, err := a.SetDashboards([]DashboardConfig{{
		ID: "main", Name: "Main", Order: []string{"chart-1"}, Range: &rangeValue, Refresh: 30,
	}}, nil)
	if err != nil || version != 1 {
		t.Fatalf("set dashboards = %d err=%v", version, err)
	}
	list, gotVersion := b.GetDashboards()
	if gotVersion != 1 || len(list) != 1 || list[0].Name != "Main" {
		t.Fatalf("dashboards from second instance = %#v version=%d", list, gotVersion)
	}
	stale := int64(0)
	if _, err := b.SetDashboards([]DashboardConfig{{ID: "other", Name: "Other"}}, &stale); err != ErrDashboardsConflict {
		t.Fatalf("stale dashboard err = %v", err)
	}
	current := int64(1)
	if _, err := b.SetDashboards([]DashboardConfig{{ID: "main", Name: "Renamed"}}, &current); err != nil {
		t.Fatalf("update dashboards: %v", err)
	}

	scope := "conn::db::orders"
	v, err := a.SetChartViews(scope, []ChartView{{ID: "v1", Name: "Orders", Config: []byte(`{"type":"bar"}`), Pinned: true}}, nil)
	if err != nil || v != 1 {
		t.Fatalf("set chart views = %d err=%v", v, err)
	}
	views := b.GetChartViews(scope)
	if len(views) != 1 || views[0].Name != "Orders" || b.ChartViewsRevision(scope) != 1 {
		t.Fatalf("chart views from second instance = %#v revision=%d", views, b.ChartViewsRevision(scope))
	}
	byConn := b.ChartViewsForConnection("conn")
	if len(byConn[scope]) != 1 {
		t.Fatalf("chart views by connection = %#v", byConn)
	}
	staleChart := int64(0)
	if _, err := b.SetChartViews(scope, nil, &staleChart); err != ErrChartViewsConflict {
		t.Fatalf("stale chart views err = %v", err)
	}
}
