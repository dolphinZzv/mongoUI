package agent

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

func TestConversationPersistenceAndReload(t *testing.T) {
	dir := t.TempDir()
	cipher, err := config.NewCipher([]byte("0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "agent_conversations.json")
	manager := NewManager()
	manager.ConfigureLocal(path, cipher)
	messages := json.RawMessage(`[{"id":"m1","role":"user","content":"hello"}]`)
	conv, err := manager.SaveConversation("c1", "user-a", "hello", messages)
	if err != nil {
		t.Fatalf("SaveConversation: %v", err)
	}
	if conv.ID != "c1" || conv.Title != "hello" || len(conv.Messages) == 0 {
		t.Fatalf("saved conversation = %#v", conv)
	}
	manager.UpdateHistory("c1", "user-a", []ai.ChatMessage{
		{Role: "user", Content: "hello"},
		{Role: "assistant", Content: "hi"},
	})

	reloaded := NewManager()
	reloaded.ConfigureLocal(path, cipher)
	list := reloaded.ListConversations("user-a")
	if len(list) != 1 || list[0].ID != "c1" || list[0].Title != "hello" {
		t.Fatalf("reloaded list = %#v", list)
	}
	if got := reloaded.ListConversations("user-b"); len(got) != 0 {
		t.Fatalf("other user list = %#v", got)
	}
	got, ok := reloaded.GetConversation("c1", "user-a")
	if !ok || string(got.Messages) != string(messages) {
		t.Fatalf("reloaded conversation = %#v ok=%v", got, ok)
	}
	if _, ok := reloaded.GetConversation("c1", "user-b"); ok {
		t.Fatal("other user could read conversation")
	}
	session, err := reloaded.GetOrCreate("c1", "user-a")
	if err != nil {
		t.Fatalf("GetOrCreate: %v", err)
	}
	if history := session.History(); len(history) != 2 || history[1].Content != "hi" {
		t.Fatalf("session history = %#v", history)
	}
	if err := reloaded.DeleteConversation("c1", "user-a"); err != nil {
		t.Fatalf("DeleteConversation: %v", err)
	}
	if _, ok := reloaded.GetConversation("c1", "user-a"); ok {
		t.Fatal("deleted conversation still present")
	}
}
