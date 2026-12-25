package mcp

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

const (
	feedbackMaxTitle = 160
	feedbackMaxBody  = 8000
)

// FeedbackIssueFunc posts a feedback GitHub issue after an admin applies a
// pending proposal. The API layer provides this so MCP stays provider-agnostic.
type FeedbackIssueFunc func(ctx context.Context, title, body, requestedBy string) (string, error)

func toolSubmitFeedback(s *Server, args map[string]any) (string, error) {
	title := strings.TrimSpace(argStrDefault(args, "title", ""))
	body := strings.TrimSpace(argStrDefault(args, "body", ""))
	if title == "" {
		return "", errors.New("feedback title is required")
	}
	if len([]rune(title)) > feedbackMaxTitle {
		return "", fmt.Errorf("feedback title must be at most %d characters", feedbackMaxTitle)
	}
	if body == "" {
		return "", errors.New("feedback details are required")
	}
	if len([]rune(body)) > feedbackMaxBody {
		return "", fmt.Errorf("feedback details must be at most %d characters", feedbackMaxBody)
	}
	return s.createProposal("mongoui_submit_feedback", args)
}
