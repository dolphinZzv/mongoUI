package mcp

import (
	"errors"
	"strings"
	"unicode/utf8"
)

func toolReadMemory(s *Server, _ map[string]any) (string, error) {
	content, cfg, err := s.memory.Read()
	if err != nil {
		return "", err
	}
	return jsonStd(map[string]any{
		"enabled":  cfg.Enabled,
		"path":     cfg.Path,
		"maxChars": cfg.MaxChars,
		"content":  content,
	})
}

func toolUpdateMemory(s *Server, args map[string]any) (string, error) {
	content, cfg, err := s.memory.Read()
	if err != nil {
		return "", err
	}
	if !cfg.Enabled {
		return "", errors.New("AI memory is disabled")
	}
	rawContent, hasContent := args["content"].(string)
	rawAppend, hasAppend := args["append"].(string)
	if !hasContent && !hasAppend {
		return "", errors.New("mongoui_update_memory requires content or append")
	}
	next := rawContent
	if !hasContent {
		next = content
		if strings.TrimSpace(rawAppend) == "" {
			return "", errors.New("append text must not be empty")
		}
		if next != "" && !strings.HasSuffix(next, "\n") {
			next += "\n"
		}
		next += rawAppend
	}
	next = strings.TrimRight(next, "\n") + "\n"
	if strings.TrimSpace(next) == "" {
		return "", errors.New("memory content must not be empty; use the settings UI to clear the file")
	}
	if utf8.RuneCountInString(next) > cfg.MaxChars {
		return "", errors.New("memory content exceeds the configured character limit")
	}
	stored := cloneMap(args)
	stored["content"] = next
	delete(stored, "append")
	return s.createProposal("mongoui_update_memory", stored)
}
