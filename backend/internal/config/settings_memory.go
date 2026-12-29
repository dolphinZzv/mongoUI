package config

import "strings"

const (
	DefaultMemoryPath     = "memory.md"
	DefaultMemoryMaxChars = 24_000
	MaxMemoryChars        = 200_000
)

// MemorySettings configures the persistent AI memory file. The path is
// resolved relative to the server data directory and may not escape it.
type MemorySettings struct {
	Enabled  bool   `json:"enabled"`
	Path     string `json:"path"`
	MaxChars int    `json:"maxChars"`
}

func DefaultMemorySettings() MemorySettings {
	return MemorySettings{Enabled: true, Path: DefaultMemoryPath, MaxChars: DefaultMemoryMaxChars}
}

// Normalized returns a safe copy with defaults applied.
func (m MemorySettings) Normalized() MemorySettings {
	m.Path = strings.TrimSpace(m.Path)
	if m.Path == "" {
		m.Path = DefaultMemoryPath
	}
	if m.MaxChars <= 0 {
		m.MaxChars = DefaultMemoryMaxChars
	}
	if m.MaxChars > MaxMemoryChars {
		m.MaxChars = MaxMemoryChars
	}
	return m
}

func (s *Settings) GetMemory() MemorySettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.Memory.Normalized()
}

func (s *Settings) SetMemory(memory MemorySettings) error {
	memory = memory.Normalized()
	s.mu.Lock()
	s.Memory = memory
	s.mu.Unlock()
	if s.path == "" {
		return nil
	}
	return s.persist()
}
