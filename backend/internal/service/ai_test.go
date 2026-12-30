package service

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

func TestAIServiceMergeNormalizeAndProfiles(t *testing.T) {
	settings := config.NewSettings(config.DefaultMCPSettings())
	svc := NewAI(settings)
	// Validation errors are typed so HTTP handlers can map 400 vs 503.
	_, err := svc.Update("local", AISettingsInput{Provider: "invalid"})
	var validation *ValidationError
	if !errors.As(err, &validation) {
		t.Fatalf("expected ValidationError, got %v", err)
	}

	view, err := svc.Update("local", AISettingsInput{
		Provider: "openai",
		BaseURL:  "https://api.openai.com/v1",
		Model:    "gpt-4o-mini",
		APIKey:   strPtr("sk-secret-123456"),
	})
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if view.Provider != "openai" || !view.HasAPIKey || view.AgentSupported != true {
		t.Fatalf("unexpected view: %#v", view)
	}
	got, err := svc.Get("local")
	if err != nil || got.Provider != "openai" || !got.HasAPIKey {
		t.Fatalf("get = %#v err=%v", got, err)
	}

	profile, active, err := svc.SaveProfile("local", AIProfileInput{Name: "Prod", Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-4o-mini"})
	if err != nil {
		t.Fatalf("save profile: %v", err)
	}
	if profile.ID == "" || active != "" || profile.APIKeyMasked != "sk-****3456" {
		t.Fatalf("profile = %#v active=%q", profile, active)
	}
	active, views, err := svc.ListProfiles("local")
	if err != nil || len(views) != 1 || active != "" {
		t.Fatalf("list profiles active=%q views=%#v err=%v", active, views, err)
	}
	active, selected, err := svc.SelectProfile("local", profile.ID)
	if err != nil || active != profile.ID || selected.Provider != "openai" || !selected.HasAPIKey {
		t.Fatalf("select active=%q selected=%#v err=%v", active, selected, err)
	}
	if _, err := svc.DeleteProfile("local", profile.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, _, err := svc.SelectProfile("local", "missing"); err == nil {
		t.Fatal("expected not found error")
	} else {
		var missing *NotFoundError
		if !errors.As(err, &missing) {
			t.Fatalf("expected NotFoundError, got %v", err)
		}
	}
}

func TestAIServiceFilterValidation(t *testing.T) {
	svc := NewAI(config.NewSettings(config.DefaultMCPSettings()))
	_, err := svc.GenerateFilter(t.Context(), "local", AIFilterInput{Description: "  "})
	var validation *ValidationError
	if !errors.As(err, &validation) {
		t.Fatalf("expected ValidationError, got %v", err)
	}
	_, err = svc.GenerateFilter(t.Context(), "local", AIFilterInput{Description: "find active"})
	var configErr *ConfigError
	if !errors.As(err, &configErr) {
		t.Fatalf("expected ConfigError for unconfigured provider, got %v", err)
	}
	_, err = svc.FixMQL(t.Context(), "local", AIFixMQLInput{Query: "   "})
	if !errors.As(err, &validation) {
		t.Fatalf("expected ValidationError for empty MQL, got %v", err)
	}
	if got, err := ExtractFilterJSON("```json\n{\"a\":1}\n```"); err != nil || got["a"] != float64(1) {
		t.Fatalf("extract filter = %#v err=%v", got, err)
	}
}

func strPtr(value string) *string { return &value }

func TestAIServiceUpdateModelAndListSavedModels(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" || r.Header.Get("Authorization") != "Bearer sk-saved-key" {
			http.Error(w, "unexpected request", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"model-b"},{"id":"model-a"}]}`))
	}))
	defer upstream.Close()

	svc := NewAI(config.NewSettings(config.DefaultMCPSettings()))
	if _, err := svc.Update("local", AISettingsInput{
		Provider: "openai",
		BaseURL:  upstream.URL,
		Model:    "model-a",
		APIKey:   strPtr("sk-saved-key"),
	}); err != nil {
		t.Fatalf("setup update: %v", err)
	}

	view, err := svc.UpdateModel("local", " model-b ")
	if err != nil {
		t.Fatalf("update model: %v", err)
	}
	if view.Model != "model-b" || view.Provider != "openai" || !view.HasAPIKey {
		t.Fatalf("unexpected updated view: %#v", view)
	}

	_, err = svc.UpdateModel("local", "   ")
	var validation *ValidationError
	if !errors.As(err, &validation) {
		t.Fatalf("empty model should be ValidationError, got %v", err)
	}
	if _, err := svc.UpdateModel("other-user", "model-c"); !errors.As(err, &validation) {
		t.Fatalf("unconfigured user should be ValidationError, got %v", err)
	}

	list, err := svc.ListSavedModels(t.Context(), "local")
	if err != nil {
		t.Fatalf("list saved models: %v", err)
	}
	if list["provider"] != "openai" {
		t.Fatalf("provider = %#v", list["provider"])
	}
	models, ok := list["models"].([]ai.ModelInfo)
	if !ok || len(models) != 2 || models[0].ID != "model-a" || models[1].ID != "model-b" {
		t.Fatalf("models = %#v", list["models"])
	}
}
