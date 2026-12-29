// Package memory manages the persistent user-maintained memory.md file read by
// the built-in AI assistant.
package memory

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"mongoui/internal/config"
)

type Store struct {
	settings *config.Settings
	dir      string
}

func New(settings *config.Settings, dataDir string) *Store {
	return &Store{settings: settings, dir: strings.TrimSpace(dataDir)}
}

func (s *Store) resolvePath(cfg config.MemorySettings) (string, error) {
	clean := filepath.Clean(cfg.Path)
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(os.PathSeparator)) {
		return "", errors.New("memory path must stay inside the server data directory")
	}
	base := s.dir
	if base == "" {
		base = "."
	}
	full := filepath.Join(base, clean)
	rel, err := filepath.Rel(base, full)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return "", errors.New("memory path must stay inside the server data directory")
	}
	return full, nil
}

func (s *Store) Info() (config.MemorySettings, string, error) {
	return s.InfoFor(s.settings.GetMemory())
}

func (s *Store) InfoFor(cfg config.MemorySettings) (config.MemorySettings, string, error) {
	cfg = cfg.Normalized()
	path, err := s.resolvePath(cfg)
	return cfg, path, err
}

// ReadRaw returns the memory file content regardless of the enabled flag; the
// settings UI uses it so operators can still inspect or edit a disabled file.
func (s *Store) ReadRaw() (string, config.MemorySettings, error) {
	cfg, path, err := s.Info()
	if err != nil {
		return "", cfg, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", cfg, nil
		}
		return "", cfg, err
	}
	content := string(data)
	if utf8.RuneCountInString(content) > cfg.MaxChars {
		runes := []rune(content)
		content = string(runes[:cfg.MaxChars])
	}
	return content, cfg, nil
}

// Read returns the memory content when enabled. A missing file is an empty
// memory, not an error.
func (s *Store) Read() (string, config.MemorySettings, error) {
	cfg, _, err := s.Info()
	if err != nil {
		return "", cfg, err
	}
	if !cfg.Enabled {
		return "", cfg, nil
	}
	return s.ReadRaw()
}

func (s *Store) Write(content string) error {
	cfg, path, err := s.Info()
	if err != nil {
		return err
	}
	if utf8.RuneCountInString(content) > cfg.MaxChars {
		return errors.New("memory content exceeds the configured character limit")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
