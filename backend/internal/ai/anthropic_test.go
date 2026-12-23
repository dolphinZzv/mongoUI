package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"mongoui/internal/config"
)

func TestGenerateAnthropic(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/messages" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if got := r.Header.Get("x-api-key"); got != "test-key" {
			t.Fatalf("x-api-key = %q", got)
		}
		if got := r.Header.Get("anthropic-version"); got == "" {
			t.Fatal("anthropic-version header missing")
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["model"] != "claude-test" {
			t.Fatalf("model = %#v", body["model"])
		}
		if body["system"] == "" {
			t.Fatal("system prompt missing")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"content":[{"type":"thinking","thinking":"reasoning"},{"type":"text","text":"{\"status\":\"active\"}"}]}`))
	}))
	defer server.Close()

	got, err := GenerateFilter(context.Background(), config.AISettings{
		Provider: "anthropic",
		BaseURL:  server.URL + "/v1",
		Model:    "claude-test",
		APIKey:   "test-key",
	}, "active documents")
	if err != nil {
		t.Fatalf("GenerateFilter: %v", err)
	}
	if got != `{"status":"active"}` {
		t.Fatalf("response = %q", got)
	}
}

func TestChatWithToolsAnthropicToolCall(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["system"] != "system prompt" {
			t.Fatalf("system = %#v", body["system"])
		}
		tools, _ := body["tools"].([]any)
		if len(tools) != 1 {
			t.Fatalf("tools = %#v", body["tools"])
		}
		tool, _ := tools[0].(map[string]any)
		if tool["name"] != "echo" {
			t.Fatalf("tool = %#v", tool)
		}
		if schema, ok := tool["input_schema"].(map[string]any); !ok || schema["type"] != "object" {
			t.Fatalf("input_schema = %#v", tool["input_schema"])
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"content":[{"type":"thinking","thinking":"using echo"},{"type":"text","text":"calling tool"},{"type":"tool_use","id":"toolu_1","name":"echo","input":{"text":"hello"}}]}`))
	}))
	defer server.Close()

	resp, err := ChatWithTools(context.Background(), config.AISettings{
		Provider: "anthropic",
		BaseURL:  server.URL + "/v1",
		Model:    "claude-test",
		APIKey:   "test-key",
	}, "system prompt", []ChatMessage{{Role: "user", Content: "hi"}}, []ToolDefinition{{
		Name:        "echo",
		Description: "echo text",
		Parameters:  map[string]any{"type": "object", "properties": map[string]any{}},
	}})
	if err != nil {
		t.Fatalf("ChatWithTools: %v", err)
	}
	if resp.Content != "calling tool" {
		t.Fatalf("content = %q", resp.Content)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].ID != "toolu_1" || resp.ToolCalls[0].Name != "echo" || resp.ToolCalls[0].Arguments != `{"text":"hello"}` {
		t.Fatalf("tool calls = %#v", resp.ToolCalls)
	}
}

func TestAnthropicMessagesMergesToolResults(t *testing.T) {
	messages := anthropicMessages([]ChatMessage{
		{Role: "user", Content: "hi"},
		{Role: "assistant", Content: "checking", ToolCalls: []ToolCall{
			{ID: "a", Name: "one", Arguments: `{"x":1}`},
			{ID: "b", Name: "two", Arguments: `{"y":2}`},
		}},
		{Role: "tool", ToolCallID: "a", Name: "one", Content: "result a"},
		{Role: "tool", ToolCallID: "b", Name: "two", Content: "result b"},
		{Role: "user", Content: "next"},
	})
	if len(messages) != 3 {
		t.Fatalf("messages = %#v", messages)
	}
	if messages[1]["role"] != "assistant" {
		t.Fatalf("assistant role = %#v", messages[1])
	}
	assistantBlocks, _ := messages[1]["content"].([]any)
	if len(assistantBlocks) != 3 {
		t.Fatalf("assistant blocks = %#v", assistantBlocks)
	}
	firstUse, _ := assistantBlocks[1].(map[string]any)
	if firstUse["type"] != "tool_use" || firstUse["id"] != "a" {
		t.Fatalf("first tool_use = %#v", firstUse)
	}
	if input, _ := firstUse["input"].(map[string]any); input["x"] != float64(1) {
		t.Fatalf("tool input = %#v", firstUse["input"])
	}
	userBlocks, _ := messages[2]["content"].([]any)
	if len(userBlocks) != 3 {
		t.Fatalf("merged user blocks = %#v", userBlocks)
	}
	firstResult, _ := userBlocks[0].(map[string]any)
	if firstResult["type"] != "tool_result" || firstResult["tool_use_id"] != "a" || firstResult["content"] != "result a" {
		t.Fatalf("first tool_result = %#v", firstResult)
	}
	lastText, _ := userBlocks[2].(map[string]any)
	if lastText["type"] != "text" || lastText["text"] != "next" {
		t.Fatalf("last user text = %#v", lastText)
	}
}

func TestAnthropicBaseModelDefaults(t *testing.T) {
	base, model := anthropicBaseModel(config.AISettings{})
	if base != "https://api.anthropic.com/v1" || model != "claude-sonnet-4-5" {
		t.Fatalf("base=%q model=%q", base, model)
	}
	base, _ = anthropicBaseModel(config.AISettings{BaseURL: "https://api.anthropic.com"})
	if base != "https://api.anthropic.com/v1" {
		t.Fatalf("root base = %q", base)
	}
	base, _ = anthropicBaseModel(config.AISettings{BaseURL: "https://api.longcat.chat/anthropic"})
	if base != "https://api.longcat.chat/anthropic/v1" {
		t.Fatalf("custom prefix base = %q", base)
	}
	base, _ = anthropicBaseModel(config.AISettings{BaseURL: "https://api.longcat.chat/anthropic/v1/"})
	if base != "https://api.longcat.chat/anthropic/v1" {
		t.Fatalf("custom base = %q", base)
	}
}
