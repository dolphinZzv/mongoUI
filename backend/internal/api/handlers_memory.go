package api

import (
	"errors"
	"net/http"
	"strings"

	"mongoui/internal/config"
	"mongoui/internal/memory"
)

type memoryInput struct {
	Content  *string `json:"content"`
	Enabled  *bool   `json:"enabled"`
	Path     *string `json:"path"`
	MaxChars *int    `json:"maxChars"`
}

func (a *API) memoryStore() *memory.Store {
	dataDir := ""
	if a.store != nil {
		dataDir = a.store.Dir()
	}
	return memory.New(a.settings, dataDir)
}

func (a *API) memoryPayload(store *memory.Store) (map[string]any, error) {
	content, cfg, err := store.ReadRaw()
	if err != nil {
		return nil, err
	}
	_, path, err := store.Info()
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"content": content,
		"settings": map[string]any{
			"enabled":  cfg.Enabled,
			"path":     cfg.Path,
			"maxChars": cfg.MaxChars,
		},
		"path": path,
	}, nil
}

func (a *API) getMemory(w http.ResponseWriter, _ *http.Request) {
	payload, err := a.memoryPayload(a.memoryStore())
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, payload)
}

func (a *API) updateMemory(w http.ResponseWriter, r *http.Request) {
	if !a.requireAccountWrite(w, r) {
		return
	}
	var in memoryInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	store := a.memoryStore()
	cfg := a.settings.GetMemory()
	if in.Enabled != nil {
		cfg.Enabled = *in.Enabled
	}
	if in.Path != nil {
		path := strings.TrimSpace(*in.Path)
		if path == "" {
			badRequest(w, errors.New("memory path must not be empty"))
			return
		}
		cfg.Path = path
	}
	if in.MaxChars != nil {
		if *in.MaxChars < 500 || *in.MaxChars > config.MaxMemoryChars {
			badRequest(w, errors.New("maxChars must be between 500 and 200000"))
			return
		}
		cfg.MaxChars = *in.MaxChars
	}
	// Validate the resolved path before touching persisted settings or contents.
	if err := validateMemoryPath(store, cfg); err != nil {
		badRequest(w, err)
		return
	}
	if err := a.settings.SetMemory(cfg); err != nil {
		serverError(w, err)
		return
	}
	if in.Content != nil {
		if err := store.Write(*in.Content); err != nil {
			badRequest(w, err)
			return
		}
	}
	payload, err := a.memoryPayload(store)
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, payload)
}

func validateMemoryPath(store *memory.Store, cfg config.MemorySettings) error {
	// Use the store's resolver without writing anything by checking its Info on
	// a temporary settings copy is awkward; delegate to Read which resolves the
	// path safely and does not create files.
	_, _, err := store.InfoFor(cfg)
	return err
}
