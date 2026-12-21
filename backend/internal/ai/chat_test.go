package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"mongoui/internal/config"
)

func TestChatWithToolsOpenAIToolCall(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	var sawTools bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if tools, ok := body["tools"].([]any); !ok || len(tools) != 1 {
			t.Fatalf("tools not sent: %#v", body["tools"])
		} else {
			sawTools = true
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":null,"tool_calls":[{"id":"call_1","type":"function","function":{"name":"echo","arguments":"{\"text\":\"hello\"}"}}]}}]}`))
	}))
	defer server.Close()

	resp, err := ChatWithTools(context.Background(), config.AISettings{
		Provider: "openai",
		BaseURL:  server.URL,
		Model:    "LongCat-2.6-Flash-Preview",
		APIKey:   "test-key",
		APIMode:  "chat",
	}, "system", []ChatMessage{{Role: "user", Content: "hi"}}, []ToolDefinition{{
		Name:        "echo",
		Description: "echo text",
		Parameters:  map[string]any{"type": "object"},
	}})
	if err != nil {
		t.Fatalf("ChatWithTools: %v", err)
	}
	if !sawTools {
		t.Fatal("tools were not sent to the provider")
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].Name != "echo" || resp.ToolCalls[0].Arguments != `{"text":"hello"}` {
		t.Fatalf("tool calls = %#v", resp.ToolCalls)
	}
}

func TestChatWithToolsOpenAIResponsesToolCall(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/responses" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"output":[{"type":"function_call","call_id":"call_2","name":"echo","arguments":"{\"text\":\"hi\"}"}]}`))
	}))
	defer server.Close()

	resp, err := ChatWithTools(context.Background(), config.AISettings{
		Provider: "openai",
		BaseURL:  server.URL,
		Model:    "test",
		APIKey:   "test-key",
		APIMode:  "responses",
	}, "system", []ChatMessage{{Role: "user", Content: "hi"}}, []ToolDefinition{{
		Name: "echo", Description: "echo", Parameters: map[string]any{"type": "object"},
	}})
	if err != nil {
		t.Fatalf("ChatWithTools: %v", err)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].ID != "call_2" || resp.ToolCalls[0].Name != "echo" {
		t.Fatalf("tool calls = %#v", resp.ToolCalls)
	}
}

func TestChatWithToolsGeminiFunctionCall(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models/gemini-test:generateContent" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if _, ok := body["tools"]; !ok {
			t.Fatal("Gemini tools missing")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"functionCall":{"name":"echo","args":{"text":"hello"}}}]}}]}`))
	}))
	defer server.Close()

	resp, err := ChatWithTools(context.Background(), config.AISettings{
		Provider: "gemini",
		BaseURL:  server.URL,
		Model:    "gemini-test",
		APIKey:   "test-key",
	}, "system", []ChatMessage{{Role: "user", Content: "hi"}}, []ToolDefinition{{
		Name: "echo", Description: "echo", Parameters: map[string]any{"type": "object"},
	}})
	if err != nil {
		t.Fatalf("ChatWithTools: %v", err)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].Name != "echo" || resp.ToolCalls[0].Arguments != `{"text":"hello"}` {
		t.Fatalf("tool calls = %#v", resp.ToolCalls)
	}
}
