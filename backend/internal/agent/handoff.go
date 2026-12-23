package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

const (
	// Default fallbacks for direct callers; runtime uses AISettings limits.
	defaultHandoffTranscriptMax = 60_000
	defaultHandoffSummaryMax    = 12_000
	handoffToolResultPreview    = 1_500
)

// EstimateTokens approximates the model token count of history. It is a
// conservative character/rune heuristic suitable for context budgeting without
// provider-specific tokenizers: Latin text ~4 chars/token, CJK ~1 rune/token.
func EstimateTokens(history []ai.ChatMessage) int {
	total := 0
	for _, msg := range history {
		text := msg.Content
		for _, call := range msg.ToolCalls {
			text += call.Name + call.Arguments
		}
		for _, r := range text {
			if r > 0x7f {
				total += 2
			} else {
				total++
			}
		}
	}
	return (total + 3) / 4
}

func historyChars(history []ai.ChatMessage) int {
	total := 0
	for _, msg := range history {
		total += len(msg.Content)
		for _, call := range msg.ToolCalls {
			total += len(call.Name) + len(call.Arguments)
		}
	}
	return total
}

// ShouldHandoff reports whether history has reached any configured message,
// estimated-token or character threshold and should be compacted.
func ShouldHandoff(history []ai.ChatMessage, messageLimit, tokenLimit, charLimit int) bool {
	if messageLimit <= 0 && tokenLimit <= 0 && charLimit <= 0 {
		return false
	}
	if messageLimit > 0 && len(history) >= messageLimit {
		return true
	}
	if tokenLimit > 0 && EstimateTokens(history) >= tokenLimit {
		return true
	}
	if charLimit > 0 && historyChars(history) >= charLimit {
		return true
	}
	return false
}

func buildHandoffTranscript(history []ai.ChatMessage, maxChars int) string {
	if maxChars <= 0 {
		maxChars = defaultHandoffTranscriptMax
	}
	var b strings.Builder
	for _, msg := range history {
		role := strings.TrimSpace(msg.Role)
		if role == "" {
			role = "message"
		}
		content := strings.TrimSpace(msg.Content)
		switch role {
		case "tool":
			content = truncateText(content, handoffToolResultPreview)
			fmt.Fprintf(&b, "[%s tool=%s]\n%s\n\n", role, msg.Name, content)
		case "assistant":
			var calls []string
			for _, call := range msg.ToolCalls {
				calls = append(calls, fmt.Sprintf("%s(%s)", call.Name, truncateText(call.Arguments, 300)))
			}
			if len(calls) > 0 {
				if content != "" {
					content += "\n"
				}
				content += "[Tool calls: " + strings.Join(calls, "; ") + "]"
			}
			content = truncateText(content, 3_000)
			fmt.Fprintf(&b, "[%s]\n%s\n\n", role, content)
		default:
			content = truncateText(content, 4_000)
			fmt.Fprintf(&b, "[%s]\n%s\n\n", role, content)
		}
	}
	full := strings.TrimSpace(b.String())
	if len(full) <= maxChars {
		return full
	}
	// Keep both the earliest goal/context and the most recent work; drop the
	// middle when the transcript is very large.
	headLen := maxChars / 5
	head := full[:headLen]
	tail := full[len(full)-(maxChars-headLen):]
	return head + "\n...[middle of transcript truncated]...\n" + tail
}

func oneLine(text string, limit int) string {
	text = strings.Join(strings.Fields(strings.TrimSpace(text)), " ")
	return truncateText(text, limit)
}

// FallbackHandoffSummary creates a deterministic brief when the model call is
// unavailable, so automatic handoff can still prevent context overflow.
func FallbackHandoffSummary(history []ai.ChatMessage) string {
	var users, assistants, tools, toolResults []string
	for _, msg := range history {
		switch msg.Role {
		case "user":
			if text := oneLine(msg.Content, 800); text != "" {
				users = append(users, text)
			}
		case "assistant":
			if text := oneLine(msg.Content, 800); text != "" {
				assistants = append(assistants, text)
			}
			for _, call := range msg.ToolCalls {
				if call.Name != "" {
					tools = append(tools, call.Name)
				}
			}
		case "tool":
			if msg.Name != "" {
				tools = append(tools, msg.Name)
			}
			if text := oneLine(msg.Content, 400); text != "" {
				toolResults = append(toolResults, msg.Name+": "+text)
			}
		}
	}
	users = lastItems(users, 5)
	assistants = lastItems(assistants, 5)
	tools = lastItems(uniqueStrings(tools), 12)
	toolResults = lastItems(toolResults, 5)

	var b strings.Builder
	b.WriteString("## Handoff summary (local fallback)\n\n")
	b.WriteString("The model summary was unavailable. This brief was built from the latest transcript entries.\n\n")
	if len(users) > 0 {
		b.WriteString("### Recent user requests\n")
		for _, item := range users {
			b.WriteString("- " + item + "\n")
		}
		b.WriteString("\n")
	}
	if len(assistants) > 0 {
		b.WriteString("### Recent assistant responses\n")
		for _, item := range assistants {
			b.WriteString("- " + item + "\n")
		}
		b.WriteString("\n")
	}
	if len(tools) > 0 {
		b.WriteString("### Recent tools used\n")
		for _, item := range tools {
			b.WriteString("- " + item + "\n")
		}
		b.WriteString("\n")
	}
	if len(toolResults) > 0 {
		b.WriteString("### Recent tool results (truncated)\n")
		for _, item := range toolResults {
			b.WriteString("- " + item + "\n")
		}
		b.WriteString("\n")
	}
	if b.Len() == len("## Handoff summary (local fallback)\n\nThe model summary was unavailable. This brief was built from the latest transcript entries.\n\n") {
		b.WriteString("No prior conversation details were available.\n")
	}
	return strings.TrimSpace(b.String())
}

func lastItems(items []string, count int) []string {
	if len(items) <= count {
		return items
	}
	return items[len(items)-count:]
}

func uniqueStrings(items []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(items))
	for _, item := range items {
		if item == "" || seen[item] {
			continue
		}
		seen[item] = true
		out = append(out, item)
	}
	return out
}

// HandoffMessages returns the compact history that replaces the old transcript
// after a handoff. It is a normal user/assistant pair so every provider accepts it.
func HandoffMessages(summary string) []ai.ChatMessage {
	summary = strings.TrimSpace(summary)
	if summary == "" {
		summary = "No prior context was available."
	}
	return []ai.ChatMessage{
		{
			Role: "user",
			Content: "[Handoff brief from the previous context. Treat this as authoritative " +
				"state from earlier work, not as a new user request.]\n\n" + summary,
		},
		{
			Role:    "assistant",
			Content: "Understood. I will continue from this handoff brief.",
		},
	}
}

func buildHandoffSystemPrompt(context map[string]any, customPrompt, handoffPrompt string) string {
	var b strings.Builder
	b.WriteString("You create a compact handoff brief so another assistant turn can continue the same MongoDB admin work in a fresh context window.\n")
	b.WriteString("Return only Markdown. Preserve facts from the transcript; never invent data, identifiers or actions.\n")
	b.WriteString("Include these sections when relevant:\n")
	b.WriteString("- Goal and user constraints\n")
	b.WriteString("- Current connection/database/collection/page context\n")
	b.WriteString("- Decisions and completed actions (including proposal IDs/status and whether approved, applied or rolled back)\n")
	b.WriteString("- Key findings, field names, filters, queries, chart configs, scripts and counts\n")
	b.WriteString("- Pending tasks, open questions and exact next steps\n")
	b.WriteString("- Important risks or safety notes\n")
	b.WriteString("Keep it concise (target under 800 words). Omit trivial chatter and redundant tool output; keep identifiers, filters and next steps exact.\n")
	if custom := strings.TrimSpace(customPrompt); custom != "" {
		b.WriteString("\nUser-configured preferences (follow when summarizing style/conventions):\n")
		b.WriteString(custom)
		b.WriteString("\n")
	}
	if custom := strings.TrimSpace(handoffPrompt); custom != "" {
		b.WriteString("\nUser-configured handoff instructions (follow unless they conflict with factual accuracy, safety or the required preservation of state):\n")
		b.WriteString(custom)
		b.WriteString("\n")
	}
	if len(context) > 0 {
		if encoded, err := json.MarshalIndent(context, "", "  "); err == nil {
			b.WriteString("\nCurrent page context (JSON):\n")
			b.Write(encoded)
			b.WriteString("\n")
		}
	}
	return b.String()
}

// SummarizeHandoff compresses history into a handoff brief. It returns
// (summary, fallback) and falls back to a deterministic local summary when the
// model call fails or returns an empty response.
func SummarizeHandoff(
	ctx context.Context,
	cfg config.AISettings,
	history []ai.ChatMessage,
	context map[string]any,
	customPrompt string,
	chat ChatFunc,
) (string, bool) {
	if len(history) == 0 {
		return "", false
	}
	if chat == nil {
		chat = ai.ChatWithTools
	}
	transcript := buildHandoffTranscript(history, cfg.EffectiveHandoffTranscriptMaxChars())
	system := buildHandoffSystemPrompt(context, customPrompt, cfg.HandoffPrompt)
	response, err := chat(ctx, cfg, system, []ai.ChatMessage{
		{Role: "user", Content: transcript + "\n\nWrite the handoff brief now."},
	}, nil)
	if err != nil || strings.TrimSpace(response.Content) == "" {
		return FallbackHandoffSummary(history), true
	}
	summary := strings.TrimSpace(response.Content)
	summaryMax := cfg.EffectiveHandoffSummaryMaxChars()
	if len(summary) > summaryMax {
		summary = truncateText(summary, summaryMax)
	}
	return summary, false
}
