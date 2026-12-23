package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"mongoui/internal/config"
)

const (
	defaultAnthropicBaseURL = "https://api.anthropic.com/v1"
	defaultAnthropicModel   = "claude-sonnet-4-5"
	anthropicVersion        = "2023-06-01"
)

func anthropicBaseModel(cfg config.AISettings) (string, string) {
	base := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if base == "" {
		base = defaultAnthropicBaseURL
	} else if parsed, err := url.Parse(base); err == nil {
		// Accept host roots and gateways with a custom prefix (for example
		// LongCat's /anthropic) as well as an explicit .../v1 base.
		path := strings.TrimRight(parsed.Path, "/")
		if !strings.HasSuffix(path, "/v1") && !strings.HasSuffix(path, "/messages") {
			parsed.Path = path + "/v1"
			parsed.RawPath = ""
			base = strings.TrimRight(parsed.String(), "/")
		}
	}
	model := strings.TrimSpace(cfg.Model)
	if model == "" {
		model = defaultAnthropicModel
	}
	return base, model
}

func anthropicEndpoint(base string) string {
	if strings.HasSuffix(base, "/messages") {
		return base
	}
	return base + "/messages"
}

func anthropicHeaders(cfg config.AISettings) map[string]string {
	return withOpenCodeHeaders(cfg, map[string]string{
		"x-api-key":         strings.TrimSpace(cfg.APIKey),
		"anthropic-version": anthropicVersion,
	})
}

func anthropicToolInput(raw string) map[string]any {
	input := map[string]any{}
	if strings.TrimSpace(raw) == "" {
		return input
	}
	if err := json.Unmarshal([]byte(raw), &input); err != nil || input == nil {
		return map[string]any{}
	}
	return input
}

func anthropicMessages(history []ChatMessage) []map[string]any {
	messages := make([]map[string]any, 0, len(history))
	appendBlocks := func(role string, blocks []any) {
		if len(blocks) == 0 {
			return
		}
		if n := len(messages); n > 0 && messages[n-1]["role"] == role {
			existing, _ := messages[n-1]["content"].([]any)
			messages[n-1]["content"] = append(existing, blocks...)
			return
		}
		messages = append(messages, map[string]any{"role": role, "content": blocks})
	}
	for _, msg := range history {
		switch msg.Role {
		case "user":
			if msg.Content != "" {
				appendBlocks("user", []any{map[string]any{"type": "text", "text": msg.Content}})
			}
		case "assistant":
			blocks := make([]any, 0, len(msg.ToolCalls)+1)
			if msg.Content != "" {
				blocks = append(blocks, map[string]any{"type": "text", "text": msg.Content})
			}
			for _, call := range msg.ToolCalls {
				blocks = append(blocks, map[string]any{
					"type":  "tool_use",
					"id":    call.ID,
					"name":  call.Name,
					"input": anthropicToolInput(call.Arguments),
				})
			}
			appendBlocks("assistant", blocks)
		case "tool":
			appendBlocks("user", []any{map[string]any{
				"type":        "tool_result",
				"tool_use_id": msg.ToolCallID,
				"content":     msg.Content,
			}})
		}
	}
	return messages
}

func anthropicTools(tools []ToolDefinition) []map[string]any {
	if len(tools) == 0 {
		return nil
	}
	out := make([]map[string]any, 0, len(tools))
	for _, tool := range tools {
		schema := tool.Parameters
		if schema == nil {
			schema = map[string]any{"type": "object", "properties": map[string]any{}}
		}
		out = append(out, map[string]any{
			"name":         tool.Name,
			"description":  tool.Description,
			"input_schema": schema,
		})
	}
	return out
}

func chatAnthropic(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
) (ChatResponse, error) {
	base, model := anthropicBaseModel(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("Anthropic API key is not configured")
	}
	body := map[string]any{
		"model":       model,
		"max_tokens":  8192,
		"temperature": 0,
		"messages":    anthropicMessages(history),
	}
	if strings.TrimSpace(system) != "" {
		body["system"] = system
	}
	if defs := anthropicTools(tools); len(defs) > 0 {
		body["tools"] = defs
	}
	var out struct {
		Content []struct {
			Type  string          `json:"type"`
			Text  string          `json:"text"`
			ID    string          `json:"id"`
			Name  string          `json:"name"`
			Input json.RawMessage `json:"input"`
		} `json:"content"`
	}
	if err := postJSON(ctx, anthropicEndpoint(base), anthropicHeaders(cfg), body, &out); err != nil {
		return ChatResponse{}, err
	}
	resp := ChatResponse{}
	var text strings.Builder
	for _, block := range out.Content {
		switch block.Type {
		case "text":
			if block.Text != "" {
				text.WriteString(block.Text)
			}
		case "tool_use":
			args := "{}"
			if len(block.Input) > 0 {
				var input any
				if err := json.Unmarshal(block.Input, &input); err == nil && input != nil {
					if raw, err := json.Marshal(input); err == nil {
						args = string(raw)
					}
				}
			}
			resp.ToolCalls = append(resp.ToolCalls, ToolCall{
				ID:        block.ID,
				Name:      block.Name,
				Arguments: args,
			})
		}
	}
	resp.Content = strings.TrimSpace(text.String())
	if resp.Content == "" && len(resp.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("Anthropic returned no text or tool calls")
	}
	return resp, nil
}

func generateAnthropic(ctx context.Context, cfg config.AISettings, prompt string) (string, error) {
	base, model := anthropicBaseModel(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return "", errors.New("Anthropic API key is not configured")
	}
	body := map[string]any{
		"model":       model,
		"max_tokens":  1024,
		"temperature": 0,
		"system":      "You convert natural-language requests into MongoDB JSON filters. Return only the JSON object, with no markdown fences or prose.",
		"messages": []map[string]any{{
			"role":    "user",
			"content": prompt,
		}},
	}
	var out struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := postJSON(ctx, anthropicEndpoint(base), anthropicHeaders(cfg), body, &out); err != nil {
		return "", err
	}
	var text strings.Builder
	for _, block := range out.Content {
		if block.Type == "text" {
			text.WriteString(block.Text)
		}
	}
	if strings.TrimSpace(text.String()) == "" {
		return "", fmt.Errorf("Anthropic returned no text response")
	}
	return text.String(), nil
}
