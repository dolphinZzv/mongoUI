package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mongoui/internal/config"
)

func TestOpenCodeHeaders(t *testing.T) {
	cfg := config.AISettings{
		Provider:          "opencode",
		BaseURL:           "https://opencode.ai/inference/openai/v1",
		APIKey:            "test-key",
		OpenCodeSessionID: "ses_explicit",
	}
	headers := openAIHeaders(cfg)
	if headers["Authorization"] != "Bearer test-key" {
		t.Fatalf("authorization = %q", headers["Authorization"])
	}
	for _, key := range []string{"x-opencode-session-id", "x-opencode-session", "x-session-affinity", "X-Session-Id"} {
		if headers[key] != "ses_explicit" {
			t.Fatalf("%s = %q", key, headers[key])
		}
	}

	cfg.OpenCodeSessionID = ""
	generated := openCodeHeaders(cfg)
	if !strings.HasPrefix(generated["x-opencode-session-id"], "ses_") {
		t.Fatalf("auto session = %q", generated["x-opencode-session-id"])
	}

	anthropic := config.AISettings{
		Provider:          "anthropic",
		BaseURL:           "https://opencode.ai/inference/anthropic/v1",
		APIKey:            "test-key",
		OpenCodeSessionID: "ses_anthropic",
	}
	anthropicHeaders := anthropicHeaders(anthropic)
	if anthropicHeaders["x-api-key"] != "test-key" || anthropicHeaders["x-opencode-session-id"] != "ses_anthropic" || anthropicHeaders["X-Session-Id"] != "ses_anthropic" {
		t.Fatalf("anthropic headers = %#v", anthropicHeaders)
	}

	plain := openAIHeaders(config.AISettings{Provider: "openai", BaseURL: "https://api.openai.com/v1", APIKey: "k"})
	if _, ok := plain["x-opencode-session-id"]; ok {
		t.Fatalf("plain OpenAI request got OpenCode headers: %#v", plain)
	}
}

func TestChatWithToolsOpenCode(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	var sawSession bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
		}
		if r.Header.Get("x-opencode-session-id") != "ses_test" || r.Header.Get("X-Session-Id") != "ses_test" {
			t.Fatalf("OpenCode session headers missing: %#v", r.Header)
		}
		sawSession = true
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["model"] != defaultOpenCodeModel {
			t.Fatalf("default model = %#v", body["model"])
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`))
	}))
	defer server.Close()

	resp, err := ChatWithTools(context.Background(), config.AISettings{
		Provider:          "opencode",
		BaseURL:           server.URL,
		APIKey:            "test-key",
		OpenCodeSessionID: "ses_test",
	}, "system", []ChatMessage{{Role: "user", Content: "hi"}}, nil)
	if err != nil {
		t.Fatalf("ChatWithTools: %v", err)
	}
	if !sawSession || resp.Content != "ok" {
		t.Fatalf("resp = %#v sawSession=%v", resp, sawSession)
	}
}

func TestListOpenCodeModels(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		if r.Header.Get("x-opencode-session-id") != "ses_models" {
			t.Fatalf("session header = %q", r.Header.Get("x-opencode-session-id"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"big-pickle","name":"Big Pickle"}]}`))
	}))
	defer server.Close()

	models, err := ListModels(context.Background(), config.AISettings{
		Provider:          "opencode",
		BaseURL:           server.URL,
		APIKey:            "test-key",
		OpenCodeSessionID: "ses_models",
	})
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if len(models) != 1 || models[0].ID != "big-pickle" || models[0].Name != "Big Pickle" {
		t.Fatalf("models = %#v", models)
	}
}
