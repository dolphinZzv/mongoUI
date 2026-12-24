package ai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"

	"github.com/google/uuid"

	"mongoui/internal/config"
)

func doStreamPost(ctx context.Context, endpoint string, headers map[string]string, body any) (*http.Response, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		_ = resp.Body.Close()
		detail := strings.TrimSpace(string(data))
		if len(detail) > 2000 {
			detail = detail[:2000] + "…"
		}
		return nil, fmt.Errorf("AI provider returned HTTP %d: %s", resp.StatusCode, detail)
	}
	return resp, nil
}

func scanSSE(resp *http.Response, handle func(event, data string) error) error {
	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	var event string
	var data []string
	flush := func() error {
		if len(data) == 0 {
			event = ""
			return nil
		}
		payload := strings.Join(data, "\n")
		data = data[:0]
		ev := event
		event = ""
		return handle(ev, payload)
	}
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if err := flush(); err != nil {
				return err
			}
			continue
		}
		if strings.HasPrefix(line, "event:") {
			event = strings.TrimSpace(line[len("event:"):])
		} else if strings.HasPrefix(line, "data:") {
			data = append(data, strings.TrimSpace(line[len("data:"):]))
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	return flush()
}

func emitDelta(onDelta func(string), text string) {
	if text != "" && onDelta != nil {
		onDelta(text)
	}
}

func decodeOpenAIChatResponse(data []byte) (ChatResponse, error) {
	var out struct {
		Choices []struct {
			Message struct {
				Content   string `json:"content"`
				ToolCalls []struct {
					ID       string `json:"id"`
					Function struct {
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return ChatResponse{}, fmt.Errorf("decode AI response: %w", err)
	}
	if len(out.Choices) == 0 {
		return ChatResponse{}, errors.New("OpenAI returned no choices")
	}
	message := out.Choices[0].Message
	resp := ChatResponse{Content: message.Content}
	for _, call := range message.ToolCalls {
		resp.ToolCalls = append(resp.ToolCalls, ToolCall{ID: call.ID, Name: call.Function.Name, Arguments: call.Function.Arguments})
	}
	return resp, nil
}

func streamOpenAIChat(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
	onDelta func(string),
) (ChatResponse, error) {
	base, model := openAIBase(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("OpenAI API key is not configured")
	}
	body := map[string]any{
		"model":       model,
		"temperature": 0,
		"stream":      true,
		"messages":    openAIChatMessages(system, history),
	}
	if defs := openAITools(tools); len(defs) > 0 {
		body["tools"] = defs
		body["tool_choice"] = "auto"
	}
	resp, err := doStreamPost(ctx, base+"/chat/completions", openAIHeaders(cfg), body)
	if err != nil {
		return ChatResponse{}, err
	}
	defer resp.Body.Close()
	if !strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream") {
		data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		if err != nil {
			return ChatResponse{}, err
		}
		parsed, err := decodeOpenAIChatResponse(data)
		if err != nil {
			return ChatResponse{}, err
		}
		emitDelta(onDelta, parsed.Content)
		return parsed, nil
	}
	var text strings.Builder
	type chunkCall struct {
		id, name string
		args     strings.Builder
	}
	calls := map[int]*chunkCall{}
	order := make([]int, 0)
	err = scanSSE(resp, func(_, data string) error {
		if data == "[DONE]" {
			return nil
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content   string `json:"content"`
					ToolCalls []struct {
						Index    int    `json:"index"`
						ID       string `json:"id"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return nil
		}
		if len(chunk.Choices) == 0 {
			return nil
		}
		delta := chunk.Choices[0].Delta
		if delta.Content != "" {
			text.WriteString(delta.Content)
			emitDelta(onDelta, delta.Content)
		}
		for _, tc := range delta.ToolCalls {
			call, ok := calls[tc.Index]
			if !ok {
				call = &chunkCall{}
				calls[tc.Index] = call
				order = append(order, tc.Index)
			}
			if tc.ID != "" {
				call.id = tc.ID
			}
			if tc.Function.Name != "" {
				call.name += tc.Function.Name
			}
			call.args.WriteString(tc.Function.Arguments)
		}
		return nil
	})
	if err != nil {
		return ChatResponse{}, err
	}
	sort.Ints(order)
	out := ChatResponse{Content: strings.TrimSpace(text.String())}
	for _, idx := range order {
		call := calls[idx]
		args := call.args.String()
		if strings.TrimSpace(args) == "" {
			args = "{}"
		}
		out.ToolCalls = append(out.ToolCalls, ToolCall{ID: call.id, Name: call.name, Arguments: args})
	}
	if out.Content == "" && len(out.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("OpenAI returned no text or tool calls")
	}
	return out, nil
}

func decodeAnthropicChatResponse(data []byte) (ChatResponse, error) {
	var out struct {
		Content []struct {
			Type  string          `json:"type"`
			Text  string          `json:"text"`
			ID    string          `json:"id"`
			Name  string          `json:"name"`
			Input json.RawMessage `json:"input"`
		} `json:"content"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return ChatResponse{}, fmt.Errorf("decode AI response: %w", err)
	}
	resp := ChatResponse{}
	var text strings.Builder
	for _, block := range out.Content {
		switch block.Type {
		case "text":
			text.WriteString(block.Text)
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
			resp.ToolCalls = append(resp.ToolCalls, ToolCall{ID: block.ID, Name: block.Name, Arguments: args})
		}
	}
	resp.Content = strings.TrimSpace(text.String())
	if resp.Content == "" && len(resp.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("Anthropic returned no text or tool calls")
	}
	return resp, nil
}

func streamAnthropic(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
	onDelta func(string),
) (ChatResponse, error) {
	base, model := anthropicBaseModel(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("Anthropic API key is not configured")
	}
	body := map[string]any{
		"model":       model,
		"max_tokens":  8192,
		"temperature": 0,
		"stream":      true,
		"messages":    anthropicMessages(history),
	}
	if strings.TrimSpace(system) != "" {
		body["system"] = system
	}
	if defs := anthropicTools(tools); len(defs) > 0 {
		body["tools"] = defs
	}
	resp, err := doStreamPost(ctx, anthropicEndpoint(base), anthropicHeaders(cfg), body)
	if err != nil {
		return ChatResponse{}, err
	}
	defer resp.Body.Close()
	if !strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream") {
		data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		if err != nil {
			return ChatResponse{}, err
		}
		parsed, err := decodeAnthropicChatResponse(data)
		if err != nil {
			return ChatResponse{}, err
		}
		emitDelta(onDelta, parsed.Content)
		return parsed, nil
	}
	type blockState struct {
		kind  string
		text  strings.Builder
		id    string
		name  string
		input strings.Builder
	}
	blocks := map[int]*blockState{}
	order := make([]int, 0)
	err = scanSSE(resp, func(_, data string) error {
		if strings.TrimSpace(data) == "" || data == "[DONE]" {
			return nil
		}
		var event struct {
			Type         string `json:"type"`
			Index        int    `json:"index"`
			ContentBlock struct {
				Type  string          `json:"type"`
				ID    string          `json:"id"`
				Name  string          `json:"name"`
				Input json.RawMessage `json:"input"`
			} `json:"content_block"`
			Delta struct {
				Type        string `json:"type"`
				Text        string `json:"text"`
				PartialJSON string `json:"partial_json"`
			} `json:"delta"`
		}
		if err := json.Unmarshal([]byte(data), &event); err != nil {
			return nil
		}
		switch event.Type {
		case "content_block_start":
			b := &blockState{kind: event.ContentBlock.Type, id: event.ContentBlock.ID, name: event.ContentBlock.Name}
			if event.ContentBlock.Type == "tool_use" && len(event.ContentBlock.Input) > 0 {
				b.input.Write(event.ContentBlock.Input)
			}
			blocks[event.Index] = b
			order = append(order, event.Index)
		case "content_block_delta":
			b, ok := blocks[event.Index]
			if !ok {
				return nil
			}
			textBlock := false
			switch event.Delta.Type {
			case "text_delta":
				b.text.WriteString(event.Delta.Text)
				emitDelta(onDelta, event.Delta.Text)
				textBlock = true
			case "input_json_delta":
				if event.Delta.PartialJSON != "" {
					if b.input.Len() > 0 && strings.TrimSpace(b.input.String()) == "{}" {
						b.input.Reset()
					}
					b.input.WriteString(event.Delta.PartialJSON)
				}
			}
			_ = textBlock
		}
		return nil
	})
	if err != nil {
		return ChatResponse{}, err
	}
	sort.Ints(order)
	out := ChatResponse{}
	var text strings.Builder
	for _, idx := range order {
		b := blocks[idx]
		switch b.kind {
		case "text":
			text.WriteString(b.text.String())
		case "tool_use":
			args := strings.TrimSpace(b.input.String())
			if args == "" {
				args = "{}"
			}
			out.ToolCalls = append(out.ToolCalls, ToolCall{ID: b.id, Name: b.name, Arguments: args})
		}
	}
	out.Content = strings.TrimSpace(text.String())
	if out.Content == "" && len(out.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("Anthropic returned no text or tool calls")
	}
	return out, nil
}

func geminiEndpoint(base, model, key string, stream bool) string {
	if stream {
		return fmt.Sprintf("%s/models/%s:streamGenerateContent?alt=sse&key=%s",
			base, url.PathEscape(model), url.QueryEscape(strings.TrimSpace(key)))
	}
	return fmt.Sprintf("%s/models/%s:generateContent?key=%s",
		base, url.PathEscape(model), url.QueryEscape(strings.TrimSpace(key)))
}

func streamGemini(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
	onDelta func(string),
) (ChatResponse, error) {
	base, model := geminiBaseModel(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("Gemini API key is not configured")
	}
	body := geminiChatBody(system, history, tools)
	resp, err := doStreamPost(ctx, geminiEndpoint(base, model, cfg.APIKey, true), nil, body)
	if err != nil {
		return ChatResponse{}, err
	}
	defer resp.Body.Close()
	if !strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream") {
		data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		if err != nil {
			return ChatResponse{}, err
		}
		parsed, err := decodeGeminiChunk(data)
		if err != nil {
			return ChatResponse{}, err
		}
		emitDelta(onDelta, parsed.Content)
		return parsed, nil
	}
	out := ChatResponse{}
	var text strings.Builder
	err = scanSSE(resp, func(_, data string) error {
		if strings.TrimSpace(data) == "" || data == "[DONE]" {
			return nil
		}
		chunk, err := decodeGeminiChunk([]byte(data))
		if err != nil {
			return nil
		}
		if chunk.Content != "" {
			text.WriteString(chunk.Content)
			emitDelta(onDelta, chunk.Content)
		}
		out.ToolCalls = append(out.ToolCalls, chunk.ToolCalls...)
		return nil
	})
	if err != nil {
		return ChatResponse{}, err
	}
	out.Content = strings.TrimSpace(text.String())
	if out.Content == "" && len(out.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("Gemini returned no text or function calls")
	}
	return out, nil
}

func decodeGeminiChunk(data []byte) (ChatResponse, error) {
	var out struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text         string `json:"text"`
					FunctionCall *struct {
						Name string         `json:"name"`
						Args map[string]any `json:"args"`
					} `json:"functionCall"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return ChatResponse{}, err
	}
	resp := ChatResponse{}
	var text strings.Builder
	for _, candidate := range out.Candidates {
		for _, part := range candidate.Content.Parts {
			if part.Text != "" {
				text.WriteString(part.Text)
			}
			if part.FunctionCall != nil {
				raw, _ := json.Marshal(part.FunctionCall.Args)
				resp.ToolCalls = append(resp.ToolCalls, ToolCall{
					ID:        uuid.NewString(),
					Name:      part.FunctionCall.Name,
					Arguments: string(raw),
				})
			}
		}
	}
	resp.Content = text.String()
	return resp, nil
}

// StreamChatWithTools streams one model step and invokes onDelta for text
// chunks. Providers without a streaming transport fall back to a normal call.
func StreamChatWithTools(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
	onDelta func(string),
) (ChatResponse, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "openai":
		if strings.EqualFold(strings.TrimSpace(cfg.APIMode), "responses") {
			resp, err := chatOpenAIResponses(ctx, cfg, system, history, tools)
			if err == nil {
				emitDelta(onDelta, resp.Content)
			}
			return resp, err
		}
		return streamOpenAIChat(ctx, cfg, system, history, tools, onDelta)
	case "opencode":
		return streamOpenAIChat(ctx, cfg, system, history, tools, onDelta)
	case "gemini":
		return streamGemini(ctx, cfg, system, history, tools, onDelta)
	case "anthropic":
		return streamAnthropic(ctx, cfg, system, history, tools, onDelta)
	case "adk":
		resp, err := chatADK(ctx, cfg, system, history)
		if err == nil {
			emitDelta(onDelta, resp.Content)
		}
		return resp, err
	case "":
		return ChatResponse{}, errors.New("AI provider is not configured")
	default:
		return ChatResponse{}, fmt.Errorf("unsupported AI provider %q", cfg.Provider)
	}
}
