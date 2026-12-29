package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"

	"go.mongodb.org/mongo-driver/mongo"
)

type Settings struct {
	mu        sync.RWMutex
	persistMu sync.Mutex
	path      string
	cipher    *Cipher
	coord     *mongo.Collection
	MCP       MCPSettings    `json:"mcp"`
	Update    UpdateSettings `json:"update"`
	Aliases   AliasSettings  `json:"aliases"`
	// AIByUser holds the active BYOK profile per account ID. Auth-disabled
	// installs use the "local" key.
	AIByUser map[string]AISettings `json:"aiByUser,omitempty"`
	// AIProfiles stores named, encrypted BYOK profiles per account so users can
	// keep multiple keys/endpoints and switch the active one without re-entering.
	AIProfiles map[string][]AIProfile `json:"aiProfiles,omitempty"`
	// AIProfileActive records the selected profile ID per account.
	AIProfileActive map[string]string `json:"aiProfileActive,omitempty"`
	// LegacyAI is the pre-per-user server-wide profile. It is migrated into
	// AIByUser["local"] on load and never written back.
	LegacyAI *AISettings `json:"ai,omitempty"`
	// ChartViews holds shared chart views keyed by connection::database::collection.
	ChartViews map[string][]ChartView `json:"chartViews,omitempty"`
	// ChartViewsVersion increments on every write so clients can detect a
	// concurrent edit instead of silently overwriting each other.
	ChartViewsVersion map[string]int64 `json:"chartViewsVersion,omitempty"`
	// SavedQueries holds team-shared SQL and aggregation snippets keyed by
	// connection::database::collection.
	SavedQueries        map[string][]SavedQuery `json:"savedQueries,omitempty"`
	SavedQueriesVersion map[string]int64        `json:"savedQueriesVersion,omitempty"`
	// Dashboards holds named, team-shared dashboard layouts over the pinned
	// chart views. DashboardsVersion protects concurrent edits.
	Dashboards        []DashboardConfig `json:"dashboards,omitempty"`
	DashboardsVersion int64             `json:"dashboardsVersion,omitempty"`
	// Alerts and Runbooks power the server-side automation scheduler.
	Alerts   map[string]AlertRule  `json:"alerts,omitempty"`
	Runbooks map[string]Runbook    `json:"runbooks,omitempty"`
	Reports  map[string]ReportRule `json:"reports,omitempty"`
	SMTP     SMTPSettings          `json:"smtp,omitempty"`
	// ErrorTracking controls Catch reporting for both the API and the SPA.
	ErrorTracking bool `json:"errorTracking"`
	// Memory configures the persistent AI memory.md file.
	Memory MemorySettings `json:"memory"`
}

// NewSettings returns an in-memory settings holder. Updates are not persisted
// when no path has been configured.
func NewSettings(mcp MCPSettings) *Settings {
	return &Settings{
		ErrorTracking:       false,
		MCP:                 mcp,
		Update:              DefaultUpdateSettings(),
		Aliases:             emptyAliases(),
		AIByUser:            map[string]AISettings{},
		AIProfiles:          map[string][]AIProfile{},
		AIProfileActive:     map[string]string{},
		ChartViews:          map[string][]ChartView{},
		ChartViewsVersion:   map[string]int64{},
		SavedQueries:        map[string][]SavedQuery{},
		SavedQueriesVersion: map[string]int64{},
		Alerts:              map[string]AlertRule{},
		Runbooks:            map[string]Runbook{},
		Reports:             map[string]ReportRule{},
		Memory:              DefaultMemorySettings(),
	}
}

// ensureMapsLocked initializes map fields so callers never write to a nil map.
// Callers must hold s.mu, or invoke it before the settings are shared.
func (s *Settings) ensureMapsLocked() {
	if s.Aliases.Databases == nil {
		s.Aliases.Databases = map[string]string{}
	}
	if s.Aliases.Collections == nil {
		s.Aliases.Collections = map[string]string{}
	}
	if s.AIByUser == nil {
		s.AIByUser = map[string]AISettings{}
	}
	if s.AIProfiles == nil {
		s.AIProfiles = map[string][]AIProfile{}
	}
	if s.AIProfileActive == nil {
		s.AIProfileActive = map[string]string{}
	}
	if s.ChartViews == nil {
		s.ChartViews = map[string][]ChartView{}
	}
	if s.ChartViewsVersion == nil {
		s.ChartViewsVersion = map[string]int64{}
	}
	if s.SavedQueries == nil {
		s.SavedQueries = map[string][]SavedQuery{}
	}
	if s.SavedQueriesVersion == nil {
		s.SavedQueriesVersion = map[string]int64{}
	}
	if s.Alerts == nil {
		s.Alerts = map[string]AlertRule{}
	}
	if s.Runbooks == nil {
		s.Runbooks = map[string]Runbook{}
	}
	if s.Reports == nil {
		s.Reports = map[string]ReportRule{}
	}
}

// LoadSettings loads settings from path, falling back to def when the file does
// not exist yet. The file is created lazily on the first update.
func LoadSettings(path string, def MCPSettings) (*Settings, error) {
	s := NewSettings(def)
	s.path = path

	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return s, nil
		}
		return nil, err
	}
	if len(data) == 0 {
		return s, nil
	}
	if err := json.Unmarshal(data, s); err != nil {
		return nil, err
	}
	s.ensureMapsLocked()
	// Older builds stored a single server-wide AI profile. Move it to the
	// local (auth-disabled) slot; authenticated installs start per user, so a
	// previously shared key is never silently handed to another account.
	if s.LegacyAI != nil {
		if _, exists := s.AIByUser[LocalAIUser]; !exists {
			s.AIByUser[LocalAIUser] = *s.LegacyAI
		}
		s.LegacyAI = nil
	}
	if s.Memory.Path == "" && s.Memory.MaxChars == 0 && !s.Memory.Enabled {
		s.Memory = DefaultMemorySettings()
	}
	return s, nil
}

// SetCipher attaches the master-key cipher used to encrypt AI credentials.
func (s *Settings) SetCipher(cipher *Cipher) {
	s.mu.Lock()
	s.cipher = cipher
	s.mu.Unlock()
}

// EncryptSecret encrypts a value with the master key (no-op without a cipher).
func (s *Settings) EncryptSecret(value string) (string, error) {
	s.mu.RLock()
	cipher := s.cipher
	s.mu.RUnlock()
	if cipher == nil || value == "" {
		return value, nil
	}
	return cipher.Encrypt(value)
}

// DecryptSecret decrypts a value encrypted by EncryptSecret.
func (s *Settings) DecryptSecret(value string) (string, error) {
	s.mu.RLock()
	cipher := s.cipher
	s.mu.RUnlock()
	if cipher == nil || value == "" {
		return value, nil
	}
	return cipher.Decrypt(value)
}

func (s *Settings) persist() error {
	// Serialize file writes: two concurrent settings updates must not write the
	// same .tmp path and race each other's rename.
	s.persistMu.Lock()
	defer s.persistMu.Unlock()
	s.mu.RLock()
	defer s.mu.RUnlock()

	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}
