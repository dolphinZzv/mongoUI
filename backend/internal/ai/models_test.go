package ai

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"mongoui/internal/config"
)

func TestListOpenAIModels(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/models" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"model-b"},{"id":"model-a"},{"id":"model-a"}]}`))
	}))
	defer server.Close()

	models, err := ListModels(context.Background(), config.AISettings{
		Provider: "openai",
		BaseURL:  server.URL,
		APIKey:   "test-key",
	})
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if len(models) != 2 || models[0].ID != "model-a" || models[1].ID != "model-b" {
		t.Fatalf("models = %#v", models)
	}
}

func TestListAnthropicModels(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/v1/models" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if r.URL.Query().Get("limit") != "1000" {
			t.Fatalf("limit query = %q", r.URL.Query().Get("limit"))
		}
		if r.Header.Get("x-api-key") != "test-key" || r.Header.Get("anthropic-version") == "" {
			t.Fatalf("headers = %#v", r.Header)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"claude-b","display_name":"Claude B"},{"id":"claude-a","display_name":""}]}`))
	}))
	defer server.Close()

	models, err := ListModels(context.Background(), config.AISettings{
		Provider: "anthropic",
		BaseURL:  server.URL,
		APIKey:   "test-key",
	})
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if len(models) != 2 || models[0].ID != "claude-a" || models[0].Name != "claude-a" || models[1].ID != "claude-b" || models[1].Name != "Claude B" {
		t.Fatalf("models = %#v", models)
	}
}

func TestListGeminiModels(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" || r.URL.Query().Get("key") != "test-key" {
			t.Fatalf("unexpected request: %s", r.URL.String())
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"models":[{"name":"models/gemini-b","displayName":"Gemini B"},{"name":"models/gemini-a","displayName":""}]}`))
	}))
	defer server.Close()

	models, err := ListModels(context.Background(), config.AISettings{
		Provider: "gemini",
		BaseURL:  server.URL,
		APIKey:   "test-key",
	})
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if len(models) != 2 || models[0].ID != "gemini-a" || models[1].ID != "gemini-b" || models[1].Name != "Gemini B" {
		t.Fatalf("models = %#v", models)
	}
}

func TestListADKModelsUnsupported(t *testing.T) {
	if _, err := ListModels(context.Background(), config.AISettings{Provider: "adk"}); err == nil {
		t.Fatal("expected ADK model listing to be rejected")
	}
}
