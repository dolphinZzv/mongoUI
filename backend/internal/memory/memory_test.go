package memory

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"mongoui/internal/config"
)

func TestMemoryStoreReadWriteAndBounds(t *testing.T) {
	dir := t.TempDir()
	settings := config.NewSettings(config.DefaultMCPSettings())
	store := New(settings, dir)

	content, cfg, err := store.Read()
	if err != nil || !cfg.Enabled || content != "" {
		t.Fatalf("initial read = %q cfg=%#v err=%v", content, cfg, err)
	}
	if err := store.Write("# Memory\n\n- use UTC\n"); err != nil {
		t.Fatalf("write: %v", err)
	}
	content, _, err = store.Read()
	if err != nil || !strings.Contains(content, "use UTC") {
		t.Fatalf("read after write = %q err=%v", content, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "memory.md")); err != nil {
		t.Fatalf("memory file missing: %v", err)
	}

	if err := settings.SetMemory(config.MemorySettings{Enabled: false, Path: "memory.md", MaxChars: 24000}); err != nil {
		t.Fatal(err)
	}
	content, cfg, err = store.Read()
	if err != nil || cfg.Enabled || content != "" {
		t.Fatalf("disabled read = %q cfg=%#v err=%v", content, cfg, err)
	}
	raw, _, _ := store.ReadRaw()
	if !strings.Contains(raw, "use UTC") {
		t.Fatalf("disabled ReadRaw lost content: %q", raw)
	}

	bad := config.MemorySettings{Enabled: true, Path: "../escape.md", MaxChars: 24000}
	if _, _, err := store.InfoFor(bad); err == nil {
		t.Fatal("path traversal should be rejected")
	}
	absolute := config.MemorySettings{Enabled: true, Path: filepath.Join(dir, "abs.md"), MaxChars: 24000}
	if _, _, err := store.InfoFor(absolute); err == nil {
		t.Fatal("absolute path should be rejected")
	}
}
