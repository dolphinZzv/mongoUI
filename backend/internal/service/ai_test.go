package service

import (
	"errors"
	"testing"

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
