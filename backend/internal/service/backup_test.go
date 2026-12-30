package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

func TestBackupServiceLifecycleAndValidation(t *testing.T) {
	dir := t.TempDir()
	store, err := config.NewStore(filepath.Join(dir, "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	svc := NewBackupService(dir, mongoclient.NewManager(), store, nil)
	defer svc.Close()

	if _, err := svc.Create(CreateBackupInput{}); err == nil {
		t.Fatal("empty task should fail validation")
	} else {
		var validation *ValidationError
		if !errors.As(err, &validation) {
			t.Fatalf("expected ValidationError, got %v", err)
		}
	}
	task, err := svc.Create(CreateBackupInput{
		Name: "nightly", ConnectionID: "c1", Database: "db", Collection: "col",
		Format: "CSV", IntervalMinutes: 1,
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if task.Format != "csv" || task.IntervalMinutes != 60 {
		t.Fatalf("normalized task = %#v", task)
	}
	if got := svc.List(); len(got) != 1 || got[0].ID != task.ID {
		t.Fatalf("list = %#v", got)
	}
	enabled := true
	interval := 30
	updated, err := svc.Update(task.ID, UpdateBackupInput{Enabled: &enabled, IntervalMinutes: &interval})
	if err != nil || !updated.Enabled || updated.IntervalMinutes != 30 {
		t.Fatalf("update = %#v err=%v", updated, err)
	}
	if _, err := svc.Update("missing", UpdateBackupInput{}); err == nil {
		t.Fatal("expected not found")
	} else {
		var missing *NotFoundError
		if !errors.As(err, &missing) {
			t.Fatalf("expected NotFoundError, got %v", err)
		}
	}
	files, err := svc.Files(task.ID)
	if err != nil || len(files) != 0 {
		t.Fatalf("files = %#v err=%v", files, err)
	}
	if _, _, err := svc.OpenDownload(task.ID, "../escape"); err == nil {
		t.Fatal("path traversal should be rejected")
	}
	// Checksum helpers.
	path := filepath.Join(dir, "sample.json")
	if err := os.WriteFile(path, []byte("[]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := WriteBackupChecksum(path, []byte{1, 2, 3}); err != nil {
		t.Fatal(err)
	}
	if _, err := VerifyBackupChecksum(path); err == nil {
		t.Fatal("wrong checksum should fail")
	}
	if err := svc.Delete(task.ID); err != nil {
		t.Fatal(err)
	}
}

func TestBackupServiceRestoreReadOnlyAndMissing(t *testing.T) {
	dir := t.TempDir()
	store, err := config.NewStore(filepath.Join(dir, "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "ro", URI: "mongodb://127.0.0.1:27017", ReadOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewBackupService(dir, mongoclient.NewManager(), store, nil)
	defer svc.Close()
	if _, err := svc.Restore(context.Background(), "missing", "f", false); err == nil {
		t.Fatal("missing task should fail")
	}
	task, err := svc.Create(CreateBackupInput{ConnectionID: conn.ID, Database: "db", Collection: "c"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = svc.Restore(context.Background(), task.ID, "bad", false)
	var forbidden *ForbiddenError
	if !errors.As(err, &forbidden) {
		t.Fatalf("expected ForbiddenError for read-only connection, got %v", err)
	}
}
