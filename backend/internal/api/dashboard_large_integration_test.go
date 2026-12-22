package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

func TestIntegrationDashboardLargeCollection(t *testing.T) {
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer client.Disconnect(context.Background())
	dbName := fmt.Sprintf("mongoui_dashboard_large_%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = client.Database(dbName).Drop(context.Background()) })

	const totalDocs = 20_000
	regions := []string{"EMEA", "APAC", "NA", "LATAM", "MEA"}
	statuses := []string{"paid", "pending", "refunded"}
	coll := client.Database(dbName).Collection("orders")
	now := time.Now().UTC()
	for start := 0; start < totalDocs; start += 1000 {
		batch := make([]any, 0, 1000)
		for i := start; i < start+1000 && i < totalDocs; i++ {
			batch = append(batch, bson.D{
				{Key: "orderNo", Value: 100000 + i},
				{Key: "region", Value: regions[i%len(regions)]},
				{Key: "status", Value: statuses[i%len(statuses)]},
				{Key: "amount", Value: float64((i%500)+1) / 2},
				{Key: "createdAt", Value: now.Add(-time.Duration(i) * time.Minute)},
			})
		}
		if _, err := coll.InsertMany(ctx, batch); err != nil {
			t.Fatalf("insert batch %d: %v", start, err)
		}
	}

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "large", URI: uri})
	if err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	if err := mgr.Connect(ctx, conn.ID, uri, nil); err != nil {
		t.Fatalf("connect manager: %v", err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	handler := New(store, mgr, true, "test", nil, nil, settings).Router(nil)

	// Chart-like aggregation over 20k documents must stay bounded and fast.
	pipeline := `[{"$group":{"_id":{"x":"$region"},"v0":{"$sum":"$amount"}}},{"$sort":{"_id.x":1}}]`
	body, _ := json.Marshal(map[string]any{"pipeline": json.RawMessage(pipeline), "limit": 1000})
	req := httptest.NewRequest(http.MethodPost,
		fmt.Sprintf("/api/connections/%s/databases/%s/collections/orders/aggregate", conn.ID, dbName),
		strings.NewReader(string(body)))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	started := time.Now()
	handler.ServeHTTP(rec, req)
	elapsed := time.Since(started)
	if rec.Code != http.StatusOK {
		t.Fatalf("aggregate status = %d body=%s", rec.Code, rec.Body.String())
	}
	var envelope struct {
		Data struct {
			Documents []map[string]any `json:"documents"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode aggregate: %v", err)
	}
	if len(envelope.Data.Documents) != len(regions) {
		t.Fatalf("grouped rows = %d, want %d", len(envelope.Data.Documents), len(regions))
	}
	if elapsed > 5*time.Second {
		t.Fatalf("large aggregation took %s, want < 5s", elapsed)
	}

	// Probe query stays bounded to the requested 50 documents.
	findBody, _ := json.Marshal(map[string]any{"filter": map[string]any{}, "limit": 50})
	req = httptest.NewRequest(http.MethodPost,
		fmt.Sprintf("/api/connections/%s/databases/%s/collections/orders/find", conn.ID, dbName),
		strings.NewReader(string(findBody)))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("probe find status = %d body=%s", rec.Code, rec.Body.String())
	}
	var findEnvelope struct {
		Data struct {
			Documents []json.RawMessage `json:"documents"`
			Total     int64             `json:"total"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &findEnvelope); err != nil {
		t.Fatalf("decode find: %v", err)
	}
	if len(findEnvelope.Data.Documents) != 50 || findEnvelope.Data.Total != totalDocs {
		t.Fatalf("probe docs=%d total=%d", len(findEnvelope.Data.Documents), findEnvelope.Data.Total)
	}
}
