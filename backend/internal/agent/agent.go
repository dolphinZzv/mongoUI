// Package agent implements MongoUI's built-in tool-calling agent loop. It is
// provider-agnostic (through internal/ai) and delegates permissions and write
// approvals to the shared MCP tool layer.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

// Tool is one server-side operation exposed to the model.
type Tool struct {
	Name        string
	Description string
	Parameters  map[string]any
	Run         func(ctx context.Context, args map[string]any) (string, error)
}

// Event is streamed to the browser as an SSE data frame.
type Event struct {
	Type     string         `json:"type"`
	ID       string         `json:"id,omitempty"`
	Name     string         `json:"name,omitempty"`
	Command  string         `json:"command,omitempty"`
	Args     map[string]any `json:"args,omitempty"`
	Result   string         `json:"result,omitempty"`
	IsError  bool           `json:"isError,omitempty"`
	OK       bool           `json:"ok,omitempty"`
	Error    string         `json:"error,omitempty"`
	Content  string         `json:"content,omitempty"`
	Status   string         `json:"status,omitempty"`
	Reason   string         `json:"reason,omitempty"`
	Fallback bool           `json:"fallback,omitempty"`
	Proposal any            `json:"proposal,omitempty"`
}

// ClientCommandFunc forwards a semantic UI action to the browser and waits for
// its result. The browser only executes registered allowlisted commands.
type ClientCommandFunc func(ctx context.Context, id, command string, args map[string]any) (string, error)

// ChatFunc performs one model step; injectable for tests.
type ChatFunc func(ctx context.Context, cfg config.AISettings, system string, history []ai.ChatMessage, tools []ai.ToolDefinition) (ai.ChatResponse, error)

// StreamChatFunc performs one model step and reports text deltas as they arrive.
type StreamChatFunc func(ctx context.Context, cfg config.AISettings, system string, history []ai.ChatMessage, tools []ai.ToolDefinition, onDelta func(string)) (ai.ChatResponse, error)

// Options configures one agent turn.
type Options struct {
	Config        config.AISettings
	System        string
	History       []ai.ChatMessage
	Tools         []Tool
	ClientCommand ClientCommandFunc
	// ClientCommandGuard optionally rejects a client command before it is
	// forwarded to the browser (used for dangerous opt-in commands like js.eval).
	ClientCommandGuard func(command string, args map[string]any) error
	// MidTurnHandoff optionally compacts history between tool steps when it
	// grows too large. It returns compacted history, summary, fallback and ok.
	MidTurnHandoff     func(ctx context.Context, history []ai.ChatMessage) ([]ai.ChatMessage, string, bool, bool)
	Emit               func(Event)
	Chat               ChatFunc
	StreamChat         StreamChatFunc
	MaxSteps           int
	UnlimitedSteps     bool
	MaxToolResultChars int
}

const (
	clientCommandToolName = "ui_command"
	maxToolResultChars    = 24_000
	defaultMaxSteps       = 12
)

func emit(opts Options, event Event) {
	if opts.Emit != nil {
		opts.Emit(event)
	}
}

func truncateText(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	return text[:limit] + "\n…(truncated)"
}

func parseArguments(raw string) (map[string]any, error) {
	text := strings.TrimSpace(raw)
	if text == "" {
		return map[string]any{}, nil
	}
	var args map[string]any
	if err := json.Unmarshal([]byte(text), &args); err != nil {
		return nil, err
	}
	if args == nil {
		args = map[string]any{}
	}
	return args, nil
}

func argString(args map[string]any, key string) string {
	value, _ := args[key].(string)
	return strings.TrimSpace(value)
}

func argMap(args map[string]any, key string) map[string]any {
	switch value := args[key].(type) {
	case map[string]any:
		return value
	case string:
		var parsed map[string]any
		if json.Unmarshal([]byte(value), &parsed) == nil && parsed != nil {
			return parsed
		}
	}
	return map[string]any{}
}

func trimHistory(history []ai.ChatMessage) []ai.ChatMessage {
	const maxMessages = 48
	if len(history) <= maxMessages {
		return history
	}
	trimmed := history[len(history)-maxMessages:]
	for len(trimmed) > 0 && trimmed[0].Role != "user" {
		trimmed = trimmed[1:]
	}
	if len(trimmed) == 0 {
		return history[len(history)-maxMessages:]
	}
	return trimmed
}

func clientCommandDefinition() ai.ToolDefinition {
	return ai.ToolDefinition{
		Name:        clientCommandToolName,
		Description: "Execute a semantic UI action in the user's browser and wait for its result. Commands: context.get, navigate.open, filter.apply, filter.append, query.run, chart.open, chart.update, chart.get, chart.close, chart.refresh, chart.drilldown, chart.pin, chart.unpin, dashboard.list, dashboard.get, dashboard.charts, dashboard.reorder, dashboard.resize, session.list, session.new, session.switch, session.rename, session.delete, session.export, changelog.list, changelog.latest, byok.list, byok.add, byok.remove, byok.select, view.save, selection.get, js.eval (only when the account enables browser JS execution; args: {\"code\": \"javascript\"}). navigate.open accepts connectionId/database/collection or {dashboard: \"<id or name>\"} / {page: \"dashboard\"}. chart.pin and chart.unpin operate on the current chart and return {ok, pinned, action, dashboard, chartId}. dashboard.get/charts accept {dashboard: \"<id or name>\"}. dashboard.reorder accepts {source, target} or {order: [chart ids]}; dashboard.resize accepts {chart: id/key/name, span: 1|2|3}. session.switch/rename/delete/export manage saved AI conversations by id or title; session.new starts a fresh conversation; session.list lists saved conversations; changelog.list/changelog.latest return release notes; byok.list/add/remove/select manage named encrypted AI credential profiles (never return plaintext keys). Chart config fields: type (bar|hbar|line|area|pie|scatter|combo), x, y (string[]), aggregate (count|sum|avg|min|max|none), group, stacked, timeBucket (none|auto|day|week|month|quarter|year), sort (none|asc|desc), limit, title, showValues, others, percentStacked, numberFormat (auto|plain|percent|currency), unit, decimals, referenceLine, timeZone (utc|local), yAxisScale (none|k|m|b|bytes), xAxisFormat (auto|number|compact|percent|date|datetime|year|month), refreshInterval, liveWindowMinutes, alertOperator (off|above|below), alertThreshold. chart.update accepts a partial config object and merges it with the current chart.",
		Parameters: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"command": map[string]any{
					"type":        "string",
					"description": "Client command name: context.get, navigate.open, filter.apply, filter.append, query.run, chart.open, chart.update, chart.get, chart.close, chart.refresh, chart.drilldown, chart.pin, chart.unpin, dashboard.list, dashboard.get, dashboard.charts, dashboard.reorder, dashboard.resize, session.list, session.new, session.switch, session.rename, session.delete, session.export, changelog.list, changelog.latest, byok.list, byok.add, byok.remove, byok.select, view.save, selection.get, js.eval",
				},
				"args": map[string]any{
					"type":        "object",
					"description": "Arguments for the client command, e.g. {\"filter\": {...}} or {\"code\": \"return document.title\"} for js.eval",
				},
			},
			"required": []string{"command"},
		},
	}
}

// Run executes one user turn through the model/tool loop and returns the final
// assistant text plus the updated conversation history.
func Run(ctx context.Context, opts Options) (string, []ai.ChatMessage, error) {
	chat := opts.Chat
	if chat == nil {
		chat = ai.ChatWithTools
	}
	maxSteps := opts.MaxSteps
	if maxSteps <= 0 && !opts.UnlimitedSteps {
		maxSteps = defaultMaxSteps
	}
	resultLimit := opts.MaxToolResultChars
	if resultLimit <= 0 {
		resultLimit = maxToolResultChars
	}
	history := append([]ai.ChatMessage(nil), opts.History...)
	toolDefs := make([]ai.ToolDefinition, 0, len(opts.Tools)+1)
	toolByName := make(map[string]Tool, len(opts.Tools))
	for _, tool := range opts.Tools {
		toolByName[tool.Name] = tool
		toolDefs = append(toolDefs, ai.ToolDefinition{
			Name:        tool.Name,
			Description: tool.Description,
			Parameters:  tool.Parameters,
		})
	}
	if opts.ClientCommand != nil {
		toolDefs = append(toolDefs, clientCommandDefinition())
	}

	for step := 0; opts.UnlimitedSteps || step < maxSteps; step++ {
		emit(opts, Event{Type: "status", Status: "thinking"})
		var response ai.ChatResponse
		var err error
		if opts.StreamChat != nil {
			response, err = opts.StreamChat(ctx, opts.Config, opts.System, history, toolDefs, func(delta string) {
				if delta == "" {
					return
				}
				emit(opts, Event{Type: "assistant_delta", Content: delta})
			})
		} else {
			response, err = chat(ctx, opts.Config, opts.System, history, toolDefs)
		}
		if err != nil {
			return "", history, err
		}
		assistant := ai.ChatMessage{
			Role:      "assistant",
			Content:   response.Content,
			ToolCalls: response.ToolCalls,
		}
		history = append(history, assistant)
		if len(response.ToolCalls) == 0 {
			emit(opts, Event{Type: "assistant", Content: response.Content})
			return response.Content, trimHistory(history), nil
		}

		for _, call := range response.ToolCalls {
			args, parseErr := parseArguments(call.Arguments)
			if parseErr != nil {
				args = map[string]any{}
			}
			var resultText string
			var toolErr error

			if call.Name == clientCommandToolName {
				command := argString(args, "command")
				commandArgs := argMap(args, "args")
				if parseErr != nil {
					toolErr = fmt.Errorf("invalid ui_command arguments: %w", parseErr)
				} else if command == "" {
					toolErr = errors.New("ui_command requires a command")
				} else if opts.ClientCommand == nil {
					toolErr = errors.New("client commands are not available")
				} else {
					if opts.ClientCommandGuard != nil {
						toolErr = opts.ClientCommandGuard(command, commandArgs)
					}
					if toolErr != nil {
						emit(opts, Event{
							Type:  "client_command_result",
							ID:    call.ID,
							OK:    false,
							Error: toolErr.Error(),
						})
					} else {
						emit(opts, Event{
							Type:    "client_command",
							ID:      call.ID,
							Command: command,
							Args:    commandArgs,
						})
						resultText, toolErr = opts.ClientCommand(ctx, call.ID, command, commandArgs)
						if toolErr != nil {
							emit(opts, Event{
								Type:  "client_command_result",
								ID:    call.ID,
								OK:    false,
								Error: toolErr.Error(),
							})
						} else {
							emit(opts, Event{
								Type:   "client_command_result",
								ID:     call.ID,
								OK:     true,
								Result: truncateText(resultText, resultLimit),
							})
						}
					}
				}
			} else {
				emit(opts, Event{Type: "tool_call", ID: call.ID, Name: call.Name, Args: args})
				tool, ok := toolByName[call.Name]
				if !ok {
					toolErr = fmt.Errorf("unknown tool %q", call.Name)
				} else if parseErr != nil {
					toolErr = fmt.Errorf("invalid tool arguments: %w", parseErr)
				} else {
					resultText, toolErr = tool.Run(ctx, args)
				}
				if toolErr != nil {
					emit(opts, Event{Type: "tool_result", ID: call.ID, Name: call.Name, IsError: true, Result: toolErr.Error()})
				} else {
					emit(opts, Event{Type: "tool_result", ID: call.ID, Name: call.Name, Result: truncateText(resultText, resultLimit)})
					if proposal := extractProposal(resultText); proposal != nil {
						emit(opts, Event{Type: "proposal", ID: call.ID, Proposal: proposal})
					}
				}
			}

			content := resultText
			if toolErr != nil {
				raw, _ := json.Marshal(map[string]any{"ok": false, "error": toolErr.Error()})
				content = string(raw)
			}
			history = append(history, ai.ChatMessage{
				Role:       "tool",
				ToolCallID: call.ID,
				Name:       call.Name,
				Content:    truncateText(content, resultLimit),
			})
		}
		if opts.MidTurnHandoff != nil {
			if compacted, summary, fallback, ok := opts.MidTurnHandoff(ctx, history); ok {
				emit(opts, Event{Type: "status", Status: "handoff"})
				history = compacted
				emit(opts, Event{
					Type:     "handoff",
					Reason:   "auto-midturn",
					Content:  summary,
					Fallback: fallback,
				})
			}
		}
	}
	// Keep partial work and give the user an explicit way to continue instead
	// of discarding the turn with a hard error.
	final := fmt.Sprintf("已达到单轮工具调用上限（%d 步）。已完成当前能做的部分，请回复“继续”让我接着完成。", maxSteps)
	history = append(history, ai.ChatMessage{Role: "assistant", Content: final})
	emit(opts, Event{Type: "assistant", Content: final})
	return final, trimHistory(history), nil
}

func extractProposal(result string) any {
	var parsed map[string]any
	if json.Unmarshal([]byte(result), &parsed) != nil {
		return nil
	}
	proposal, ok := parsed["proposal"]
	if !ok {
		return nil
	}
	return proposal
}
