package api

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/bson"

	"mongoui/internal/config"
	"mongoui/internal/mcp"
	"mongoui/internal/mongoclient"
)

func TestIntegrationAgentWriteProposalFlow(t *testing.T) {
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "it", URI: uri})
	if err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := mgr.Connect(ctx, conn.ID, uri, nil); err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer mgr.CloseAll()
	client, err := mgr.Get(conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	dbName := fmt.Sprintf("mongoui_agent_%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = client.Database(dbName).Drop(context.Background()) })
	coll := client.Database(dbName).Collection("orders")
	if _, err := coll.InsertOne(ctx, bson.D{{Key: "status", Value: "pending"}, {Key: "amount", Value: 10}}); err != nil {
		t.Fatal(err)
	}

	settings := config.NewSettings(config.DefaultMCPSettings())
	server := mcp.New(store, mgr, "test", settings)
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(server)
	access := mcp.AgentAccess{
		Scopes: []string{"read", "write", "admin"},
		Actor:  "agent-test",
	}

	// Read-only access must not expose or execute write tools.
	readOnly := mcp.AgentAccess{Scopes: []string{"read"}, Actor: "readonly"}
	if _, err := server.CallAgentTool(readOnly, "mongoui_update", map[string]any{}); err == nil {
		t.Fatal("read-only agent access executed a write tool")
	}

	result, err := server.CallAgentTool(access, "mongoui_update", map[string]any{
		"connectionId": conn.ID,
		"database":     dbName,
		"collection":   "orders",
		"filter":       map[string]any{"status": "pending"},
		"update":       map[string]any{"$set": map[string]any{"status": "paid"}},
		"many":         true,
	})
	if err != nil {
		t.Fatalf("CallAgentTool update: %v", err)
	}
	var parsed struct {
		Proposal struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		} `json:"proposal"`
	}
	if err := json.Unmarshal([]byte(result), &parsed); err != nil {
		t.Fatalf("decode proposal result: %v (%s)", err, result)
	}
	if parsed.Proposal.ID == "" || parsed.Proposal.Status != "pending" {
		t.Fatalf("unexpected proposal: %s", result)
	}
	pendingCount := func() int64 {
		n, err := coll.CountDocuments(context.Background(), bson.D{{Key: "status", Value: "pending"}})
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	if pendingCount() != 1 {
		t.Fatal("agent write tool modified data before approval")
	}
	if err := server.ApproveProposal(parsed.Proposal.ID, "admin"); err != nil {
		t.Fatalf("approve: %v", err)
	}
	if _, err := server.ApplyProposal(parsed.Proposal.ID); err != nil {
		t.Fatalf("apply: %v", err)
	}
	if pendingCount() != 0 {
		t.Fatal("approved proposal was not applied")
	}
	if err := server.RollbackProposal(parsed.Proposal.ID); err != nil {
		t.Fatalf("rollback: %v", err)
	}
	if pendingCount() != 1 {
		t.Fatal("rollback did not restore the document")
	}
}

func TestIntegrationAgentSearchAndCopyFlow(t *testing.T) {
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "it", URI: uri})
	if err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := mgr.Connect(ctx, conn.ID, uri, nil); err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer mgr.CloseAll()
	client, err := mgr.Get(conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	dbName := fmt.Sprintf("mongoui_agent_multi_%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = client.Database(dbName).Drop(context.Background()) })
	_, err = client.Database(dbName).Collection("users").InsertMany(ctx, []any{
		bson.D{{Key: "name", Value: "Alice"}, {Key: "profile", Value: bson.D{{Key: "city", Value: "Shanghai"}}}},
		bson.D{{Key: "name", Value: "Bob"}, {Key: "profile", Value: bson.D{{Key: "city", Value: "Beijing"}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	server := mcp.New(store, mgr, "test", settings)
	access := mcp.AgentAccess{Scopes: []string{"read", "write", "admin"}, Actor: "agent-test"}

	searchText, err := server.CallAgentTool(access, "mongoui_search", map[string]any{
		"connectionId": conn.ID, "database": dbName, "term": "Alice",
	})
	if err != nil {
		t.Fatalf("search: %v", err)
	}
	if !strings.Contains(searchText, `"collection": "users"`) || !strings.Contains(searchText, `"count": 1`) {
		t.Fatalf("unexpected search result: %s", searchText)
	}

	// Schema tool must expose nested subdocument paths.
	schemaText, err := server.CallAgentTool(access, "mongoui_collection_schema", map[string]any{
		"connectionId": conn.ID, "database": dbName, "collection": "users",
	})
	if err != nil {
		t.Fatalf("schema: %v", err)
	}
	if !strings.Contains(schemaText, `"profile.city"`) {
		t.Fatalf("nested schema path missing: %s", schemaText)
	}

	copyResult, err := server.CallAgentTool(access, "mongoui_copy_collection", map[string]any{
		"connectionId": conn.ID, "database": dbName, "collection": "users",
		"targetDatabase": dbName, "targetCollection": "users_copy",
	})
	if err != nil {
		t.Fatalf("copy tool: %v", err)
	}
	var parsed struct {
		Proposal struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		} `json:"proposal"`
	}
	if err := json.Unmarshal([]byte(copyResult), &parsed); err != nil || parsed.Proposal.ID == "" {
		t.Fatalf("copy did not create a proposal: %s (%v)", copyResult, err)
	}
	if _, err := client.Database(dbName).Collection("users_copy").CountDocuments(ctx, bson.D{}); err != nil {
		// collection may not exist yet, but must not contain documents before approval
	} else if n, _ := client.Database(dbName).Collection("users_copy").CountDocuments(ctx, bson.D{}); n != 0 {
		t.Fatalf("copy happened before approval: %d documents", n)
	}
	if err := server.ApproveProposal(parsed.Proposal.ID, "admin"); err != nil {
		t.Fatalf("approve copy: %v", err)
	}
	if _, err := server.ApplyProposal(parsed.Proposal.ID); err != nil {
		t.Fatalf("apply copy: %v", err)
	}
	n, err := client.Database(dbName).Collection("users_copy").CountDocuments(ctx, bson.D{})
	if err != nil || n != 2 {
		t.Fatalf("target count = %d err=%v", n, err)
	}
}
