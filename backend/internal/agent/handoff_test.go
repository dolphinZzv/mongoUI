package agent

import (
	"context"
	"errors"
	"strings"
	"testing"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

func TestShouldHandoffByMessageCountAndSize(t *testing.T) {
	if ShouldHandoff(nil, 4, 100, 1000) {
		t.Fatal("empty history should not hand off")
	}
	if ShouldHandoff([]ai.ChatMessage{{Role: "user", Content: "short"}}, 4, 100, 1000) {
		t.Fatal("small history should not hand off")
	}
	many := make([]ai.ChatMessage, 4)
	for i := range many {
		many[i] = ai.ChatMessage{Role: "user", Content: "hi"}
	}
	if !ShouldHandoff(many, 4, 100, 1000) {
		t.Fatal("message threshold should trigger handoff")
	}
	big := []ai.ChatMessage{{Role: "tool", Content: strings.Repeat("x", 1000)}}
	if !ShouldHandoff(big, 4, 100, 1000) {
		t.Fatal("character threshold should trigger handoff")
	}
	if ShouldHandoff(big, 4, 10000, 5000) {
		t.Fatal("larger custom thresholds should not trigger handoff")
	}
	if !ShouldHandoff(big, 4, 10, 5000) {
		t.Fatal("token threshold should trigger handoff")
	}
	if ShouldHandoff(big, 0, 0, 0) {
		t.Fatal("disabled thresholds should not trigger handoff")
	}
}

func TestEstimateTokensHandlesCJKAndLatin(t *testing.T) {
	latin := []ai.ChatMessage{{Role: "user", Content: strings.Repeat("a", 400)}}
	if got := EstimateTokens(latin); got < 90 || got > 110 {
		t.Fatalf("latin estimate = %d, want ~100", got)
	}
	cjk := []ai.ChatMessage{{Role: "user", Content: strings.Repeat("中", 100)}}
	if got := EstimateTokens(cjk); got < 45 || got > 55 {
		t.Fatalf("cjk estimate = %d, want ~50", got)
	}
}

func TestHandoffMessagesAndTranscript(t *testing.T) {
	history := []ai.ChatMessage{
		{Role: "user", Content: "find active users"},
		{Role: "assistant", ToolCalls: []ai.ToolCall{{ID: "1", Name: "mongoui_find", Arguments: `{"limit":5}`}}},
		{Role: "tool", Name: "mongoui_find", ToolCallID: "1", Content: `{"documents":[]}`},
	}
	transcript := buildHandoffTranscript(history, 0)
	for _, want := range []string{"find active users", "mongoui_find", `{"limit":5}`, "documents"} {
		if !strings.Contains(transcript, want) {
			t.Fatalf("transcript missing %q: %s", want, transcript)
		}
	}
	compacted := HandoffMessages("## Goal\nKeep working")
	if len(compacted) != 2 || compacted[0].Role != "user" || compacted[1].Role != "assistant" {
		t.Fatalf("compacted = %#v", compacted)
	}
	if !strings.Contains(compacted[0].Content, "Keep working") || !strings.Contains(compacted[0].Content, "Handoff brief") {
		t.Fatalf("compacted summary = %q", compacted[0].Content)
	}
	empty := HandoffMessages("  ")
	if !strings.Contains(empty[0].Content, "No prior context") {
		t.Fatalf("empty handoff = %q", empty[0].Content)
	}
}

func TestBuildHandoffTranscriptTruncatesHugeHistory(t *testing.T) {
	history := make([]ai.ChatMessage, 0, 20)
	for i := 0; i < 20; i++ {
		history = append(history, ai.ChatMessage{Role: "user", Content: strings.Repeat("a", 5000)})
	}
	transcript := buildHandoffTranscript(history, 0)
	if len(transcript) > config.DefaultHandoffTranscriptMaxChars+100 {
		t.Fatalf("transcript too long: %d", len(transcript))
	}
	if !strings.Contains(transcript, "middle of transcript truncated") {
		t.Fatalf("expected truncation marker: %s", transcript[:120])
	}
}

func TestFallbackHandoffSummaryIncludesRecentItems(t *testing.T) {
	history := []ai.ChatMessage{
		{Role: "user", Content: "show slow orders"},
		{Role: "assistant", Content: "I found 12 slow orders", ToolCalls: []ai.ToolCall{{ID: "1", Name: "mongoui_find"}}},
		{Role: "tool", Name: "mongoui_find", Content: "[]"},
		{Role: "user", Content: "now create an index"},
	}
	summary := FallbackHandoffSummary(history)
	for _, want := range []string{"show slow orders", "now create an index", "I found 12 slow orders", "mongoui_find", "local fallback"} {
		if !strings.Contains(summary, want) {
			t.Fatalf("fallback summary missing %q: %s", want, summary)
		}
	}
}

func TestSummarizeHandoffUsesModelAndFallsBack(t *testing.T) {
	history := []ai.ChatMessage{
		{Role: "user", Content: "find active users"},
		{Role: "assistant", Content: "There are 3 active users."},
	}
	var seenSystem, seenTranscript string
	summary, fallback := SummarizeHandoff(context.Background(), config.AISettings{Provider: "openai", HandoffPrompt: "Always keep proposal IDs and next steps"}, history,
		map[string]any{"collection": "users"}, "Answer in Chinese",
		func(_ context.Context, _ config.AISettings, system string, messages []ai.ChatMessage, _ []ai.ToolDefinition) (ai.ChatResponse, error) {
			seenSystem = system
			if len(messages) > 0 {
				seenTranscript = messages[0].Content
			}
			return ai.ChatResponse{Content: "## Goal\nContinue finding active users"}, nil
		})
	if fallback || !strings.Contains(summary, "active users") {
		t.Fatalf("summary=%q fallback=%v", summary, fallback)
	}
	for _, want := range []string{"handoff brief", "Answer in Chinese", "users", "Always keep proposal IDs and next steps"} {
		if !strings.Contains(seenSystem, want) {
			t.Fatalf("system prompt missing %q: %s", want, seenSystem)
		}
	}
	if !strings.Contains(seenTranscript, "find active users") {
		t.Fatalf("transcript missing history: %s", seenTranscript)
	}

	failing := func(context.Context, config.AISettings, string, []ai.ChatMessage, []ai.ToolDefinition) (ai.ChatResponse, error) {
		return ai.ChatResponse{}, errors.New("provider down")
	}
	summary, fallback = SummarizeHandoff(context.Background(), config.AISettings{Provider: "openai"}, history, nil, "", failing)
	if !fallback || !strings.Contains(summary, "find active users") {
		t.Fatalf("fallback summary=%q fallback=%v", summary, fallback)
	}

	empty := func(context.Context, config.AISettings, string, []ai.ChatMessage, []ai.ToolDefinition) (ai.ChatResponse, error) {
		return ai.ChatResponse{Content: "  "}, nil
	}
	if _, fallback = SummarizeHandoff(context.Background(), config.AISettings{Provider: "openai"}, history, nil, "", empty); !fallback {
		t.Fatal("empty model response should fall back")
	}
}
