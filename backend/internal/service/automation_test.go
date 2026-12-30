package service

import (
	"errors"
	"path/filepath"
	"testing"

	"mongoui/internal/automation"
	"mongoui/internal/config"
)

func TestAutomationServiceValidationAndSecrets(t *testing.T) {
	settings := config.NewSettings(config.DefaultMCPSettings())
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "it", URI: "mongodb://127.0.0.1:27017"})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewAutomation(store, automation.NewStore(settings, nil), nil)
	var validation *ValidationError

	if err := svc.UpdateAlerts([]config.AlertRule{{ID: "a1"}}); err == nil {
		t.Fatal("incomplete alert should be rejected")
	} else if !errors.As(err, &validation) {
		t.Fatalf("expected ValidationError, got %v", err)
	}
	err = svc.UpdateAlerts([]config.AlertRule{{
		ID: "a1", Name: "alerts", ConnectionID: conn.ID, Database: "db", Collection: "c",
		Pipeline: `[{"$out":"copy"}]`, WebhookSecret: "secret",
	}})
	if !errors.As(err, &validation) {
		t.Fatalf("alert $out should be rejected, got %v", err)
	}
	err = svc.UpdateAlerts([]config.AlertRule{{
		ID: "a1", Name: "alerts", ConnectionID: conn.ID, Database: "db", Collection: "c",
		Filter: `{"n":{"$gt":1}}`, WebhookURL: "https://example.com/hook", WebhookSecret: "secret",
	}})
	if err != nil {
		t.Fatalf("update alerts: %v", err)
	}
	rules, statuses, err := svc.GetAlerts()
	if err != nil || len(rules) != 1 || !rules[0].HasWebhookSecret || rules[0].WebhookSecret != "" || len(statuses) != 0 {
		t.Fatalf("alerts = %#v statuses=%#v err=%v", rules, statuses, err)
	}
	// Saving without a new secret preserves the existing one.
	if err := svc.UpdateAlerts([]config.AlertRule{{
		ID: "a1", Name: "alerts2", ConnectionID: conn.ID, Database: "db", Collection: "c", WebhookURL: "https://example.com/hook2",
	}}); err != nil {
		t.Fatal(err)
	}
	stored, _ := svc.store.GetAlerts()
	if stored[0].WebhookSecret != "secret" || stored[0].Name != "alerts2" {
		t.Fatalf("secret not preserved: %#v", stored[0])
	}

	if err := svc.UpdateRunbooks([]config.Runbook{{ID: "r1", Name: "r", ConnectionID: conn.ID, Database: "db"}}); !errors.As(err, &validation) {
		t.Fatalf("runbook missing script should be rejected, got %v", err)
	}
	if err := svc.UpdateRunbooks([]config.Runbook{{ID: "r1", Name: "r", ConnectionID: conn.ID, Database: "db", Script: "db.c.find({})"}}); err != nil {
		t.Fatal(err)
	}
	runbooks, _ := svc.GetRunbooks()
	if len(runbooks) != 1 || runbooks[0].TimeoutSeconds != 60 {
		t.Fatalf("runbooks = %#v", runbooks)
	}

	if err := svc.UpdateReports([]config.ReportRule{{
		ID: "p1", Name: "p", ConnectionID: conn.ID, Database: "db", Collection: "c",
	}}); !errors.As(err, &validation) {
		t.Fatalf("report without destination should be rejected, got %v", err)
	}
	if err := svc.UpdateReports([]config.ReportRule{{
		ID: "p1", Name: "p", ConnectionID: conn.ID, Database: "db", Collection: "c", EmailTo: "a@example.com",
	}}); err != nil {
		t.Fatal(err)
	}
	reports, _, err := svc.GetReports()
	if err != nil || len(reports) != 1 || reports[0].Limit != 50 {
		t.Fatalf("reports = %#v err=%v", reports, err)
	}

	view, err := svc.UpdateSMTP(SMTPInput{Enabled: true, Host: "smtp.example.com", Port: 0, Username: "u", Password: "pw", From: "a@example.com"})
	if err != nil || view.Port != 587 || !view.HasPassword {
		t.Fatalf("smtp view = %#v err=%v", view, err)
	}
	view, err = svc.UpdateSMTP(SMTPInput{Enabled: false, Host: "smtp.example.com", Username: "u", From: "a@example.com"})
	if err != nil || !view.HasPassword {
		t.Fatalf("empty password should preserve existing: %#v err=%v", view, err)
	}
	if err := svc.TestAlert(t.Context(), config.AlertRule{}); err == nil {
		t.Fatal("test alert without running manager should fail")
	}
	if err := svc.RunReportNow("missing"); err == nil {
		t.Fatal("run missing report should fail")
	}
}
