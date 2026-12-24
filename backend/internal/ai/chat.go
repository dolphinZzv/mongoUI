package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"mongoui/internal/config"
)

// ToolDefinition describes a callable tool for function/tool-calling models.
type ToolDefinition struct {
	Name        string
	Description string
	Parameters  map[string]any
}

// ToolCall is one function call requested by a model.
type ToolCall struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// ChatMessage is one turn in an agent conversation, including tool calls and
// tool results so providers can reconstruct the full context.
type ChatMessage struct {
	Role       string     `json:"role"`
	Content    string     `json:"content,omitempty"`
	ToolCalls  []ToolCall `json:"toolCalls,omitempty"`
	ToolCallID string     `json:"toolCallId,omitempty"`
	Name       string     `json:"name,omitempty"`
}

// ChatResponse is the model output for one agent step.
type ChatResponse struct {
	Content   string
	ToolCalls []ToolCall
}

// ChatWithTools performs one model step using the configured BYOK provider.
// OpenAI-compatible, Gemini and Anthropic providers use native tool calling;
// ADK falls back to its configured agent endpoint text response.
func ChatWithTools(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
) (ChatResponse, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "openai":
		if strings.EqualFold(strings.TrimSpace(cfg.APIMode), "responses") {
			return chatOpenAIResponses(ctx, cfg, system, history, tools)
		}
		return chatOpenAIChat(ctx, cfg, system, history, tools)
	case "gemini":
		return chatGemini(ctx, cfg, system, history, tools)
	case "anthropic":
		return chatAnthropic(ctx, cfg, system, history, tools)
	case "opencode":
		return chatOpenAIChat(ctx, cfg, system, history, tools)
	case "adk":
		return chatADK(ctx, cfg, system, history)
	case "":
		return ChatResponse{}, errors.New("AI provider is not configured")
	default:
		return ChatResponse{}, fmt.Errorf("unsupported AI provider %q", cfg.Provider)
	}
}

func openAIBase(cfg config.AISettings) (string, string) {
	base := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	model := strings.TrimSpace(cfg.Model)
	defaultBase, defaultModel := defaultOpenAIBaseURL, defaultOpenAIModel
	if strings.EqualFold(strings.TrimSpace(cfg.Provider), "opencode") {
		defaultBase, defaultModel = defaultOpenCodeBaseURL, defaultOpenCodeModel
	}
	if base == "" {
		base = defaultBase
	}
	if model == "" {
		model = defaultModel
	}
	return base, model
}

func openAIChatMessages(system string, history []ChatMessage) []map[string]any {
	messages := make([]map[string]any, 0, len(history)+1)
	messages = append(messages, map[string]any{"role": "system", "content": system})
	for _, msg := range history {
		switch msg.Role {
		case "user":
			messages = append(messages, map[string]any{"role": "user", "content": msg.Content})
		case "assistant":
			item := map[string]any{"role": "assistant"}
			if msg.Content != "" {
				item["content"] = msg.Content
			} else {
				item["content"] = nil
			}
			if len(msg.ToolCalls) > 0 {
				calls := make([]map[string]any, 0, len(msg.ToolCalls))
				for _, call := range msg.ToolCalls {
					calls = append(calls, map[string]any{
						"id":   call.ID,
						"type": "function",
						"function": map[string]any{
							"name":      call.Name,
							"arguments": call.Arguments,
						},
					})
				}
				item["tool_calls"] = calls
			}
			messages = append(messages, item)
		case "tool":
			messages = append(messages, map[string]any{
				"role":         "tool",
				"tool_call_id": msg.ToolCallID,
				"content":      msg.Content,
			})
		}
	}
	return messages
}

func openAITools(tools []ToolDefinition) []map[string]any {
	if len(tools) == 0 {
		return nil
	}
	out := make([]map[string]any, 0, len(tools))
	for _, tool := range tools {
		out = append(out, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        tool.Name,
				"description": tool.Description,
				"parameters":  tool.Parameters,
			},
		})
	}
	return out
}

func chatOpenAIChat(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
) (ChatResponse, error) {
	base, model := openAIBase(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("OpenAI API key is not configured")
	}
	body := map[string]any{
		"model":       model,
		"temperature": 0,
		"messages":    openAIChatMessages(system, history),
	}
	if defs := openAITools(tools); len(defs) > 0 {
		body["tools"] = defs
		body["tool_choice"] = "auto"
	}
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
	if err := postJSON(ctx, base+"/chat/completions", openAIHeaders(cfg), body, &out); err != nil {
		return ChatResponse{}, err
	}
	if len(out.Choices) == 0 {
		return ChatResponse{}, errors.New("OpenAI returned no choices")
	}
	message := out.Choices[0].Message
	resp := ChatResponse{Content: message.Content}
	for _, call := range message.ToolCalls {
		resp.ToolCalls = append(resp.ToolCalls, ToolCall{
			ID:        call.ID,
			Name:      call.Function.Name,
			Arguments: call.Function.Arguments,
		})
	}
	return resp, nil
}

func chatOpenAIResponses(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
) (ChatResponse, error) {
	base, model := openAIBase(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("OpenAI API key is not configured")
	}
	input := make([]map[string]any, 0, len(history))
	for _, msg := range history {
		switch msg.Role {
		case "user":
			input = append(input, map[string]any{"role": "user", "content": msg.Content})
		case "assistant":
			if msg.Content != "" {
				input = append(input, map[string]any{"role": "assistant", "content": msg.Content})
			}
			for _, call := range msg.ToolCalls {
				input = append(input, map[string]any{
					"type":      "function_call",
					"call_id":   call.ID,
					"name":      call.Name,
					"arguments": call.Arguments,
				})
			}
		case "tool":
			input = append(input, map[string]any{
				"type":    "function_call_output",
				"call_id": msg.ToolCallID,
				"output":  msg.Content,
			})
		}
	}
	body := map[string]any{
		"model":        model,
		"instructions": system,
		"input":        input,
		"store":        false,
	}
	if len(tools) > 0 {
		defs := make([]map[string]any, 0, len(tools))
		for _, tool := range tools {
			defs = append(defs, map[string]any{
				"type":        "function",
				"name":        tool.Name,
				"description": tool.Description,
				"parameters":  tool.Parameters,
			})
		}
		body["tools"] = defs
	}
	var out struct {
		OutputText string `json:"output_text"`
		Output     []struct {
			Type      string `json:"type"`
			CallID    string `json:"call_id"`
			Name      string `json:"name"`
			Arguments string `json:"arguments"`
			Content   []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
	}
	if err := postJSON(ctx, base+"/responses", openAIHeaders(cfg), body, &out); err != nil {
		return ChatResponse{}, err
	}
	resp := ChatResponse{}
	var text strings.Builder
	for _, item := range out.Output {
		switch item.Type {
		case "function_call":
			resp.ToolCalls = append(resp.ToolCalls, ToolCall{
				ID:        item.CallID,
				Name:      item.Name,
				Arguments: item.Arguments,
			})
		default:
			for _, part := range item.Content {
				if part.Text != "" {
					text.WriteString(part.Text)
				}
			}
		}
	}
	resp.Content = strings.TrimSpace(text.String())
	if resp.Content == "" {
		resp.Content = strings.TrimSpace(out.OutputText)
	}
	if resp.Content == "" && len(resp.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("OpenAI Responses API returned no text or tool calls")
	}
	return resp, nil
}

func geminiSchema(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		out := map[string]any{}
		for key, child := range typed {
			switch key {
			case "additionalProperties", "$schema", "default":
				continue
			case "type":
				if s, ok := child.(string); ok {
					out[key] = strings.ToUpper(s)
				}
			case "properties":
				if props, ok := child.(map[string]any); ok {
					next := map[string]any{}
					for name, prop := range props {
						next[name] = geminiSchema(prop)
					}
					out[key] = next
				}
			case "items":
				out[key] = geminiSchema(child)
			default:
				out[key] = child
			}
		}
		return out
	case []any:
		out := make([]any, len(typed))
		for i, item := range typed {
			out[i] = geminiSchema(item)
		}
		return out
	default:
		return value
	}
}

func geminiBaseModel(cfg config.AISettings) (string, string) {
	base := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if base == "" {
		base = defaultGeminiBaseURL
	}
	model := strings.TrimSpace(cfg.Model)
	if model == "" {
		model = defaultGeminiModel
	}
	return base, strings.TrimPrefix(model, "models/")
}

func geminiChatBody(system string, history []ChatMessage, tools []ToolDefinition) map[string]any {
	contents := make([]map[string]any, 0, len(history))
	for _, msg := range history {
		switch msg.Role {
		case "user":
			contents = append(contents, map[string]any{
				"role":  "user",
				"parts": []map[string]any{{"text": msg.Content}},
			})
		case "assistant":
			parts := make([]map[string]any, 0, len(msg.ToolCalls)+1)
			if msg.Content != "" {
				parts = append(parts, map[string]any{"text": msg.Content})
			}
			for _, call := range msg.ToolCalls {
				var args map[string]any
				_ = json.Unmarshal([]byte(call.Arguments), &args)
				if args == nil {
					args = map[string]any{}
				}
				parts = append(parts, map[string]any{
					"functionCall": map[string]any{"name": call.Name, "args": args},
				})
			}
			if len(parts) > 0 {
				contents = append(contents, map[string]any{"role": "model", "parts": parts})
			}
		case "tool":
			contents = append(contents, map[string]any{
				"role": "user",
				"parts": []map[string]any{{
					"functionResponse": map[string]any{
						"name":     msg.Name,
						"response": map[string]any{"result": msg.Content},
					},
				}},
			})
		}
	}
	body := map[string]any{
		"systemInstruction": map[string]any{
			"parts": []map[string]any{{"text": system}},
		},
		"contents": contents,
		"generationConfig": map[string]any{
			"temperature": 0,
		},
	}
	if len(tools) > 0 {
		decls := make([]map[string]any, 0, len(tools))
		for _, tool := range tools {
			decls = append(decls, map[string]any{
				"name":        tool.Name,
				"description": tool.Description,
				"parameters":  geminiSchema(tool.Parameters),
			})
		}
		body["tools"] = []map[string]any{{"functionDeclarations": decls}}
	}

	return body
}

func chatGemini(
	ctx context.Context,
	cfg config.AISettings,
	system string,
	history []ChatMessage,
	tools []ToolDefinition,
) (ChatResponse, error) {
	base, model := geminiBaseModel(cfg)
	if strings.TrimSpace(cfg.APIKey) == "" {
		return ChatResponse{}, errors.New("Gemini API key is not configured")
	}
	body := geminiChatBody(system, history, tools)
	endpoint := geminiEndpoint(base, model, cfg.APIKey, false)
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
	if err := postJSON(ctx, endpoint, nil, body, &out); err != nil {
		return ChatResponse{}, err
	}
	if len(out.Candidates) == 0 {
		return ChatResponse{}, errors.New("Gemini returned no candidates")
	}
	resp := ChatResponse{}
	var text strings.Builder
	for _, part := range out.Candidates[0].Content.Parts {
		if part.Text != "" {
			text.WriteString(part.Text)
		}
		if part.FunctionCall != nil {
			rawArgs, _ := json.Marshal(part.FunctionCall.Args)
			resp.ToolCalls = append(resp.ToolCalls, ToolCall{
				ID:        uuid.NewString(),
				Name:      part.FunctionCall.Name,
				Arguments: string(rawArgs),
			})
		}
	}
	resp.Content = strings.TrimSpace(text.String())
	if resp.Content == "" && len(resp.ToolCalls) == 0 {
		return ChatResponse{}, errors.New("Gemini returned no text or function calls")
	}
	return resp, nil
}

// chatADK uses the configured ADK API Server for a text response. ADK agents
// that need MongoDB tools should configure MongoUI's MCP endpoint themselves.
func chatADK(ctx context.Context, cfg config.AISettings, system string, history []ChatMessage) (ChatResponse, error) {
	var prompt strings.Builder
	prompt.WriteString(system)
	prompt.WriteString("\n\nConversation:\n")
	for _, msg := range history {
		if msg.Role == "user" {
			prompt.WriteString("User: ")
			prompt.WriteString(msg.Content)
			prompt.WriteString("\n")
		} else if msg.Role == "assistant" && msg.Content != "" {
			prompt.WriteString("Assistant: ")
			prompt.WriteString(msg.Content)
			prompt.WriteString("\n")
		}
	}
	prompt.WriteString("Assistant:")
	text, err := generateADK(ctx, cfg, prompt.String())
	if err != nil {
		return ChatResponse{}, err
	}
	return ChatResponse{Content: text}, nil
}
