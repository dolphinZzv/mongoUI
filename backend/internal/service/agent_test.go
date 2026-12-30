package service

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"mongoui/internal/agent"
	"mongoui/internal/config"
	"mongoui/internal/mcp"
	"mongoui/internal/memory"
	"mongoui/internal/mongoclient"
)

func TestAgentPromptAndValidation(t *testing.T) {
	settings := config.NewSettings(config.DefaultMCPSettings())
	dir := t.TempDir()
	store, err := config.NewStore(filepath.Join(dir, "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	mcpServer := mcp.New(store, mgr, "test", settings)
	memoryStore := memory.New(settings, dir)
	if err := memoryStore.Write("- prefer UTC dates\n"); err != nil {
		t.Fatal(err)
	}
	svc := NewAgent(settings, mcpServer, agent.NewManager(), memoryStore)
	prompt := svc.BuildSystemPrompt(map[string]any{"page": "collection", "commands": []any{"context.get", "filter.apply"}}, config.AISettings{AllowAgentJS: false})
	if !strings.Contains(prompt, "context.get, filter.apply") || !strings.Contains(prompt, "prefer UTC dates") {
		t.Fatalf("prompt missing context/memory: %s", prompt)
	}
	access := mcp.AgentAccess{Scopes: []string{"read", "write", "admin"}, Actor: "tester"}
	tools, err := svc.Tools(access, config.AISettings{})
	if err != nil || len(tools) == 0 {
		t.Fatalf("tools = %d err=%v", len(tools), err)
	}
	if err := ValidateAgentProvider(config.AISettings{Provider: "adk"}); err == nil {
		t.Fatal("ADK must be rejected for tool calling")
	}
	if err := ValidateAgentProvider(config.AISettings{Provider: "openai"}); err != nil {
		t.Fatalf("openai rejected: %v", err)
	}

	// Empty turn is rejected before touching sessions or providers.
	err = svc.Chat(t.Context(), "local", AgentChatInput{Message: "  "}, access, AgentChatHooks{})
	var validation *ValidationError
	if !errors.As(err, &validation) {
		t.Fatalf("expected ValidationError, got %v", err)
	}
	// Unconfigured AI settings surface as a config error (HTTP 503).
	err = svc.Chat(t.Context(), "local", AgentChatInput{Message: "hi"}, access, AgentChatHooks{})
	var configErr *ConfigError
	if !errors.As(err, &configErr) {
		t.Fatalf("expected ConfigError, got %v", err)
	}
	if _, err := svc.GetConversation("local", "missing"); err == nil {
		t.Fatal("expected conversation not found")
	} else {
		var missing *NotFoundError
		if !errors.As(err, &missing) {
			t.Fatalf("expected NotFoundError, got %v", err)
		}
	}
	if _, err := svc.Handoff(t.Context(), "local", AgentHandoffInput{}); !errors.As(err, &validation) {
		t.Fatalf("expected handoff validation error, got %v", err)
	}
}
