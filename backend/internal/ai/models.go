package ai

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"

	"mongoui/internal/config"
)

// ModelInfo is a selectable model returned by a provider's models endpoint.
type ModelInfo struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

func sortModels(models []ModelInfo) []ModelInfo {
	seen := map[string]struct{}{}
	out := make([]ModelInfo, 0, len(models))
	for _, model := range models {
		id := strings.TrimSpace(model.ID)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		if strings.TrimSpace(model.Name) == "" {
			model.Name = id
		}
		model.ID = id
		out = append(out, model)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].ID) < strings.ToLower(out[j].ID) })
	return out
}

// ListModels queries the configured provider's models endpoint.
func ListModels(ctx context.Context, cfg config.AISettings) ([]ModelInfo, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "openai":
		return listOpenAIModels(ctx, cfg)
	case "gemini":
		return listGeminiModels(ctx, cfg)
	case "anthropic":
		return listAnthropicModels(ctx, cfg)
	case "adk":
		return nil, errors.New("Google ADK does not expose a model list; configure the model in your ADK server")
	case "":
		return nil, errors.New("AI provider is not configured")
	default:
		return nil, fmt.Errorf("unsupported AI provider %q", cfg.Provider)
	}
}

func listOpenAIModels(ctx context.Context, cfg config.AISettings) ([]ModelInfo, error) {
	base, _ := openAIBase(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return nil, errors.New("OpenAI API key is not configured")
	}
	var out struct {
		Data []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"data"`
	}
	if err := getJSON(ctx, base+"/models", map[string]string{
		"Authorization": "Bearer " + strings.TrimSpace(cfg.APIKey),
	}, &out); err != nil {
		return nil, err
	}
	models := make([]ModelInfo, 0, len(out.Data))
	for _, item := range out.Data {
		name := item.Name
		if name == "" {
			name = item.ID
		}
		models = append(models, ModelInfo{ID: item.ID, Name: name})
	}
	if len(models) == 0 {
		return nil, errors.New("OpenAI returned no models")
	}
	return sortModels(models), nil
}

func listAnthropicModels(ctx context.Context, cfg config.AISettings) ([]ModelInfo, error) {
	base, _ := anthropicBaseModel(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return nil, errors.New("Anthropic API key is not configured")
	}
	var out struct {
		Data []struct {
			ID          string `json:"id"`
			DisplayName string `json:"display_name"`
		} `json:"data"`
	}
	if err := getJSON(ctx, base+"/models?limit=1000", anthropicHeaders(cfg), &out); err != nil {
		return nil, err
	}
	models := make([]ModelInfo, 0, len(out.Data))
	for _, item := range out.Data {
		name := item.DisplayName
		if name == "" {
			name = item.ID
		}
		models = append(models, ModelInfo{ID: item.ID, Name: name})
	}
	if len(models) == 0 {
		return nil, errors.New("Anthropic returned no models")
	}
	return sortModels(models), nil
}

func listGeminiModels(ctx context.Context, cfg config.AISettings) ([]ModelInfo, error) {
	base := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if base == "" {
		base = defaultGeminiBaseURL
	}
	if strings.TrimSpace(cfg.APIKey) == "" {
		return nil, errors.New("Gemini API key is not configured")
	}
	endpoint := fmt.Sprintf("%s/models?key=%s&pageSize=1000",
		base, url.QueryEscape(strings.TrimSpace(cfg.APIKey)))
	var out struct {
		Models []struct {
			Name        string `json:"name"`
			DisplayName string `json:"displayName"`
		} `json:"models"`
	}
	if err := getJSON(ctx, endpoint, nil, &out); err != nil {
		return nil, err
	}
	models := make([]ModelInfo, 0, len(out.Models))
	for _, item := range out.Models {
		id := strings.TrimPrefix(item.Name, "models/")
		if id == "" {
			continue
		}
		name := item.DisplayName
		if name == "" {
			name = id
		}
		models = append(models, ModelInfo{ID: id, Name: name})
	}
	if len(models) == 0 {
		return nil, errors.New("Gemini returned no models")
	}
	return sortModels(models), nil
}
