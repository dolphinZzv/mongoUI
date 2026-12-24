package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mongoui/internal/config"
)

func writeSSE(w http.ResponseWriter, frames ...string) {
	w.Header().Set("Content-Type", "text/event-stream")
	for _, frame := range frames {
		_, _ = fmt.Fprint(w, frame)
	}
}

func TestStreamOpenAIChat(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["stream"] != true {
			t.Fatalf("stream = %#v", body["stream"])
		}
		writeSSE(w,
			"data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
			"data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n",
			"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"echo\",\"arguments\":\"{\\\"x\\\":\"}}]}}]}\n\n",
			"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"1}\"}}]}}]}\n\n",
			"data: [DONE]\n\n",
		)
	}))
	defer server.Close()

	var deltas string
	resp, err := StreamChatWithTools(context.Background(), config.AISettings{
		Provider: "openai", BaseURL: server.URL, APIKey: "k", APIMode: "chat",
	}, "sys", []ChatMessage{{Role: "user", Content: "hi"}}, []ToolDefinition{{Name: "echo"}}, func(delta string) {
		deltas += delta
	})
	if err != nil {
		t.Fatalf("StreamChatWithTools: %v", err)
	}
	if deltas != "Hello" || resp.Content != "Hello" {
		t.Fatalf("deltas=%q content=%q", deltas, resp.Content)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].ID != "call_1" || resp.ToolCalls[0].Name != "echo" || resp.ToolCalls[0].Arguments != `{"x":1}` {
		t.Fatalf("tool calls = %#v", resp.ToolCalls)
	}
}

func TestStreamAnthropic(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["stream"] != true {
			t.Fatalf("stream = %#v", body["stream"])
		}
		writeSSE(w,
			"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n",
			"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hi \"}}\n\n",
			"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"there\"}}\n\n",
			"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"echo\",\"input\":{}}}\n\n",
			"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"text\\\":\\\"ok\\\"}\"}}\n\n",
			"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
		)
	}))
	defer server.Close()

	var deltas string
	resp, err := StreamChatWithTools(context.Background(), config.AISettings{
		Provider: "anthropic", BaseURL: server.URL + "/v1", APIKey: "k",
	}, "sys", []ChatMessage{{Role: "user", Content: "hi"}}, []ToolDefinition{{Name: "echo"}}, func(delta string) {
		deltas += delta
	})
	if err != nil {
		t.Fatalf("StreamChatWithTools: %v", err)
	}
	if deltas != "Hi there" || resp.Content != "Hi there" {
		t.Fatalf("deltas=%q content=%q", deltas, resp.Content)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].ID != "toolu_1" || resp.ToolCalls[0].Name != "echo" || resp.ToolCalls[0].Arguments != `{"text":"ok"}` {
		t.Fatalf("tool calls = %#v", resp.ToolCalls)
	}
}

func TestStreamGemini(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.URL.Path, ":streamGenerateContent") {
			t.Fatalf("path = %s", r.URL.Path)
		}
		if r.URL.Query().Get("alt") != "sse" {
			t.Fatalf("alt = %q", r.URL.Query().Get("alt"))
		}
		writeSSE(w,
			"data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hel\"}]}}]}\n\n",
			"data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"lo\"}]}}]}\n\n",
		)
	}))
	defer server.Close()

	var deltas string
	resp, err := StreamChatWithTools(context.Background(), config.AISettings{
		Provider: "gemini", BaseURL: server.URL, Model: "gemini-test", APIKey: "k",
	}, "sys", []ChatMessage{{Role: "user", Content: "hi"}}, nil, func(delta string) {
		deltas += delta
	})
	if err != nil {
		t.Fatalf("StreamChatWithTools: %v", err)
	}
	if deltas != "Hello" || resp.Content != "Hello" {
		t.Fatalf("deltas=%q content=%q", deltas, resp.Content)
	}
}

func TestStreamOpenAIFallsBackToJSON(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"fallback"}}]}`))
	}))
	defer server.Close()

	var deltas string
	resp, err := StreamChatWithTools(context.Background(), config.AISettings{
		Provider: "openai", BaseURL: server.URL, APIKey: "k",
	}, "sys", []ChatMessage{{Role: "user", Content: "hi"}}, nil, func(delta string) {
		deltas += delta
	})
	if err != nil {
		t.Fatalf("StreamChatWithTools: %v", err)
	}
	if deltas != "fallback" || resp.Content != "fallback" {
		t.Fatalf("deltas=%q content=%q", deltas, resp.Content)
	}
}
