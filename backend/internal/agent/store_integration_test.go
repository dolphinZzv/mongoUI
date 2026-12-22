package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"mongoui/internal/ai"
)

func TestIntegrationConversationCollection(t *testing.T) {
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
	dbName := fmt.Sprintf("mongoui_agent_store_%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = client.Database(dbName).Drop(context.Background()) })
	coll := client.Database(dbName).Collection("agent_conversations")

	manager := NewManager()
	manager.SetCollection(coll)
	messages := json.RawMessage(`[{"id":"m1","role":"user","content":"hello"}]`)
	conv, err := manager.SaveConversationIfRevision("c1", "owner-a", "hello", messages, nil)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	if conv.Revision != 1 {
		t.Fatalf("revision = %d, want 1", conv.Revision)
	}
	zero := int64(0)
	if _, err := manager.SaveConversationIfRevision("c1", "owner-a", "stale", messages, &zero); err == nil || !strings.Contains(err.Error(), "another tab") {
		t.Fatalf("stale revision err = %v", err)
	}
	if _, err := manager.SaveConversationIfRevision("c1", "owner-b", "other", messages, nil); err == nil || !strings.Contains(err.Error(), "another account") {
		t.Fatalf("other owner err = %v", err)
	}
	manager.UpdateHistory("c1", "owner-a", []ai.ChatMessage{{Role: "user", Content: "hello"}})

	// Simulate another instance sharing the coordination collection.
	other := NewManager()
	other.SetCollection(coll)
	got, ok := other.GetConversation("c1", "owner-a")
	if !ok || got.Title != "hello" || len(got.History) != 1 {
		t.Fatalf("get from second instance = %#v ok=%v", got, ok)
	}
	if _, ok := other.GetConversation("c1", "owner-b"); ok {
		t.Fatal("other owner could read conversation")
	}
	list := other.ListConversations("owner-a")
	if len(list) != 1 || list[0].ID != "c1" {
		t.Fatalf("list = %#v", list)
	}
	session, err := other.GetOrCreate("c1", "owner-a")
	if err != nil || len(session.History()) != 1 {
		t.Fatalf("GetOrCreate history = %#v err=%v", session.History(), err)
	}
	one := int64(1)
	updated, err := other.SaveConversationIfRevision("c1", "owner-a", "updated", messages, &one)
	if err != nil || updated.Revision != 2 {
		t.Fatalf("update = %#v err=%v", updated, err)
	}
	if err := other.DeleteConversation("c1", "owner-b"); err == nil || !strings.Contains(err.Error(), "another account") {
		t.Fatalf("delete other owner err = %v", err)
	}
	if err := other.DeleteConversation("c1", "owner-a"); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, ok := other.GetConversation("c1", "owner-a"); ok {
		t.Fatal("deleted conversation still present")
	}
}
