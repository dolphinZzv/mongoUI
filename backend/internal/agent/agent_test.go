package agent

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

func TestRunExecutesToolsAndClientCommands(t *testing.T) {
	steps := 0
	chat := func(
		_ context.Context,
		_ config.AISettings,
		_ string,
		history []ai.ChatMessage,
		tools []ai.ToolDefinition,
	) (ai.ChatResponse, error) {
		steps++
		if steps == 1 {
			// Verify tool definitions are exposed.
			if len(tools) != 2 {
				t.Fatalf("tool definitions = %d, want 2 (echo + ui_command)", len(tools))
			}
			return ai.ChatResponse{ToolCalls: []ai.ToolCall{
				{ID: "c1", Name: "echo", Arguments: `{"text":"hi"}`},
				{ID: "c2", Name: clientCommandToolName, Arguments: `{"command":"filter.apply","args":{"filter":{"a":1}}}`},
			}}, nil
		}
		// Last history entries must contain both tool results.
		if len(history) < 4 {
			t.Fatalf("history too short: %#v", history)
		}
		last := history[len(history)-1]
		if last.Role != "tool" || last.ToolCallID != "c2" {
			t.Fatalf("last message = %#v", last)
		}
		return ai.ChatResponse{Content: "done"}, nil
	}
	var events []Event
	reply, history, err := Run(context.Background(), Options{
		Config:  config.AISettings{Provider: "openai"},
		System:  "system",
		History: []ai.ChatMessage{{Role: "user", Content: "do it"}},
		Tools: []Tool{{
			Name:        "echo",
			Description: "echo",
			Parameters:  map[string]any{"type": "object"},
			Run: func(_ context.Context, args map[string]any) (string, error) {
				raw, _ := json.Marshal(args)
				return string(raw), nil
			},
		}},
		ClientCommand: func(_ context.Context, _, command string, args map[string]any) (string, error) {
			if command != "filter.apply" {
				t.Fatalf("command = %q", command)
			}
			return `{"applied":true}`, nil
		},
		Emit: func(event Event) { events = append(events, event) },
		Chat: chat,
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if reply != "done" {
		t.Fatalf("reply = %q", reply)
	}
	if len(history) == 0 || history[len(history)-1].Content != "done" {
		t.Fatalf("history missing final reply: %#v", history)
	}
	var sawToolCall, sawClientCommand, sawAssistant bool
	for _, event := range events {
		switch event.Type {
		case "tool_call":
			sawToolCall = true
		case "client_command":
			sawClientCommand = event.Command == "filter.apply"
		case "assistant":
			sawAssistant = event.Content == "done"
		}
	}
	if !sawToolCall || !sawClientCommand || !sawAssistant {
		t.Fatalf("events missing expected entries: %#v", events)
	}
}

func TestRunHandlesToolErrorsAndProposalEvents(t *testing.T) {
	steps := 0
	chat := func(
		_ context.Context,
		_ config.AISettings,
		_ string,
		_ []ai.ChatMessage,
		_ []ai.ToolDefinition,
	) (ai.ChatResponse, error) {
		steps++
		if steps == 1 {
			return ai.ChatResponse{ToolCalls: []ai.ToolCall{
				{ID: "a", Name: "fail", Arguments: `{}`},
				{ID: "b", Name: "write", Arguments: `{}`},
			}}, nil
		}
		return ai.ChatResponse{Content: "recovered"}, nil
	}
	var events []Event
	reply, _, err := Run(context.Background(), Options{
		Config: config.AISettings{Provider: "openai"},
		Tools: []Tool{
			{Name: "fail", Description: "fail", Parameters: map[string]any{}, Run: func(context.Context, map[string]any) (string, error) {
				return "", errors.New("boom")
			}},
			{Name: "write", Description: "write", Parameters: map[string]any{}, Run: func(context.Context, map[string]any) (string, error) {
				return `{"proposal":{"id":"p1","status":"pending"}}`, nil
			}},
		},
		Emit: func(event Event) { events = append(events, event) },
		Chat: chat,
	})
	if err != nil || reply != "recovered" {
		t.Fatalf("reply=%q err=%v", reply, err)
	}
	var sawError, sawProposal bool
	for _, event := range events {
		if event.Type == "tool_result" && event.IsError && event.Name == "fail" {
			sawError = true
		}
		if event.Type == "proposal" && event.Proposal != nil {
			sawProposal = true
		}
	}
	if !sawError || !sawProposal {
		t.Fatalf("events = %#v", events)
	}
}

func TestRunStopsAfterMaxSteps(t *testing.T) {
	chat := func(
		_ context.Context,
		_ config.AISettings,
		_ string,
		_ []ai.ChatMessage,
		_ []ai.ToolDefinition,
	) (ai.ChatResponse, error) {
		return ai.ChatResponse{ToolCalls: []ai.ToolCall{{ID: "x", Name: "echo", Arguments: `{}`}}}, nil
	}
	_, _, err := Run(context.Background(), Options{
		Config: config.AISettings{Provider: "openai"},
		Tools: []Tool{{Name: "echo", Description: "echo", Parameters: map[string]any{}, Run: func(context.Context, map[string]any) (string, error) {
			return "ok", nil
		}}},
		MaxSteps: 2,
		Chat:     chat,
	})
	if err == nil {
		t.Fatal("expected max steps error")
	}
}

func TestRunClientCommandGuardBlocksBeforeEmit(t *testing.T) {
	steps := 0
	chat := func(
		_ context.Context,
		_ config.AISettings,
		_ string,
		history []ai.ChatMessage,
		_ []ai.ToolDefinition,
	) (ai.ChatResponse, error) {
		steps++
		if steps == 1 {
			return ai.ChatResponse{ToolCalls: []ai.ToolCall{
				{ID: "js1", Name: clientCommandToolName, Arguments: `{"command":"js.eval","args":{"code":"return 1"}}`},
			}}, nil
		}
		last := history[len(history)-1]
		if last.Role != "tool" || last.ToolCallID != "js1" || !strings.Contains(last.Content, "browser JS execution is disabled") {
			t.Fatalf("tool result = %#v", last)
		}
		return ai.ChatResponse{Content: "blocked"}, nil
	}
	var events []Event
	clientCalled := false
	reply, _, err := Run(context.Background(), Options{
		Config: config.AISettings{Provider: "openai"},
		ClientCommand: func(context.Context, string, string, map[string]any) (string, error) {
			clientCalled = true
			return "", nil
		},
		ClientCommandGuard: func(command string, _ map[string]any) error {
			if command == "js.eval" {
				return errors.New("browser JS execution is disabled")
			}
			return nil
		},
		Emit: func(event Event) { events = append(events, event) },
		Chat: chat,
	})
	if err != nil || reply != "blocked" {
		t.Fatalf("reply=%q err=%v", reply, err)
	}
	if clientCalled {
		t.Fatal("client command must not be forwarded when the guard rejects it")
	}
	var sawBlocked, sawClientCommand bool
	for _, event := range events {
		if event.Type == "client_command" {
			sawClientCommand = true
		}
		if event.Type == "client_command_result" && !event.OK && strings.Contains(event.Error, "disabled") {
			sawBlocked = true
		}
	}
	if sawClientCommand || !sawBlocked {
		t.Fatalf("events = %#v", events)
	}
}
