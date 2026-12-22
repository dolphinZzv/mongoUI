package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"mongoui/internal/agent"
	"mongoui/internal/ai"
	"mongoui/internal/auth"
	"mongoui/internal/config"
	"mongoui/internal/mcp"
)

const (
	agentMaxMessage     = 4000
	agentTurnTimeout    = 110 * time.Second
	agentCommandWait    = 30 * time.Second
	agentHandoffTimeout = 45 * time.Second
	agentHistoryWindow  = 48
)

type agentChatInput struct {
	ConversationID string         `json:"conversationId"`
	Message        string         `json:"message"`
	Context        map[string]any `json:"context"`
}

type agentHandoffInput struct {
	ConversationID string         `json:"conversationId"`
	Context        map[string]any `json:"context"`
}

type agentCommandResultInput struct {
	ConversationID string `json:"conversationId"`
	CommandID      string `json:"commandId"`
	OK             bool   `json:"ok"`
	Result         any    `json:"result"`
	Error          string `json:"error"`
}

func (a *API) agentAccess(r *http.Request) mcp.AgentAccess {
	access := mcp.AgentAccess{Actor: a.aiActor(r), IP: remoteIP(r)}
	if a.auth == nil {
		access.Scopes = []string{"read", "write", "admin"}
		return access
	}
	scopes, ok := a.auth.Scopes(r)
	if !ok {
		return access
	}
	access.Scopes = append([]string(nil), scopes...)
	user, found := a.auth.Current(r)
	if !found || user.Role == auth.RoleAdmin {
		return access
	}
	if len(user.ConnectionRoles) > 0 {
		connections := make([]string, 0, len(user.ConnectionRoles))
		writable := make([]string, 0)
		for id, role := range user.ConnectionRoles {
			connections = append(connections, id)
			if role != auth.RoleReadOnly {
				writable = append(writable, id)
			}
		}
		sort.Strings(connections)
		sort.Strings(writable)
		access.Connections = connections
		access.Writable = writable
		return access
	}
	if len(user.ConnectionIDs) > 0 {
		access.Connections = append([]string(nil), user.ConnectionIDs...)
		sort.Strings(access.Connections)
		if user.Role != auth.RoleReadOnly {
			access.Writable = append([]string(nil), user.ConnectionIDs...)
			sort.Strings(access.Writable)
		} else {
			access.Writable = []string{}
		}
		return access
	}
	if user.Role == auth.RoleReadOnly {
		access.Writable = []string{}
	}
	return access
}

func (a *API) agentTools(r *http.Request, cfg config.AISettings) ([]agent.Tool, error) {
	if a.mcpServer == nil {
		return nil, errors.New("MCP tool layer is not available")
	}
	access := a.agentAccess(r)
	defs := a.mcpServer.AgentToolDefs(access)
	tools := make([]agent.Tool, 0, len(defs))
	for _, def := range defs {
		name, _ := def["name"].(string)
		description, _ := def["description"].(string)
		schema, _ := def["inputSchema"].(map[string]any)
		toolName := name
		tools = append(tools, agent.Tool{
			Name:        toolName,
			Description: description,
			Parameters:  schema,
			Run: func(ctx context.Context, args map[string]any) (string, error) {
				return a.mcpServer.CallAgentTool(access, toolName, args)
			},
		})
	}
	if cfg.AllowAgentScript {
		tools = append(tools, a.agentScriptTool(access))
	}
	return tools, nil
}

func buildAgentSystemPrompt(context map[string]any, customPrompt string, allowAgentJS, allowAgentScript bool) string {
	var b strings.Builder
	b.WriteString("You are MongoUI's built-in MongoDB assistant. You operate inside a self-hosted MongoDB admin console.\n")
	b.WriteString("Rules:\n")
	b.WriteString("- Inspect the available tools and use them to read the database before answering data questions.\n")
	b.WriteString("- Prefer mongoui_collection_schema to learn fields and nested subdocument paths.\n")
	b.WriteString("- Write tools always create approval proposals; never claim a write was applied until an administrator approves and applies it (except when the user explicitly enabled direct browser JS or MongoDB script execution).\n")
	b.WriteString("- Use the ui_command tool for UI actions the user asked for: context.get, navigate.open, filter.apply, filter.append, query.run, chart.open, chart.update, chart.get, chart.close, chart.refresh, chart.drilldown, view.save, selection.get. Use navigate.open to switch to a connection, database/collection or dashboard when the user asks to open another scope.\n")
	b.WriteString("- Chart operations: use chart.get to inspect the current chart config/filter, chart.open to open the chart with an optional filter/config, chart.update to merge a partial config (type, x, y, aggregate, group, stacked, timeBucket, sort, limit, title, showValues, others, percentStacked, numberFormat, unit, decimals, referenceLine, timeZone, yAxisScale, xAxisFormat, refreshInterval, liveWindowMinutes, alertOperator, alertThreshold) and/or replace filter, chart.drilldown to append a filter condition, chart.refresh to reload data, and chart.close to close the chart.\n")
	b.WriteString("- When a ui_command updates the page (filter.apply, query.run, chart.open, chart.update, chart.drilldown, view.save), the page already shows the result. Do not repeat the full result table, document rows, long query code or full chart config in the final answer; give a concise summary such as the applied filter, chart type/fields, matched count or key takeaway.\n")
	if allowAgentJS {
		b.WriteString("- Browser JS execution is ENABLED for this account. You may use the ui_command tool with command \"js.eval\" and args {\"code\": \"...\"} to execute JavaScript in the user's current browser page (async/await supported; return a JSON-serializable value). Prefer semantic UI commands first and use js.eval only when needed. Keep code minimal and safe, do not read or exfiltrate secrets, and summarize what it did.\n")
	} else {
		b.WriteString("- Browser JS execution is disabled for this account. Do not call js.eval; use semantic ui_command commands or structured tools instead.\n")
	}
	if allowAgentScript {
		b.WriteString("- Direct MongoDB script execution is ENABLED for this account. You may use mongoui_run_script to execute mongosh-style scripts directly (including writes, without approval or automatic rollback). Open the connection first with mongoui_connect, keep scripts minimal and safe, respect read-only connections and permissions, and clearly summarize what ran and what changed. Prefer structured tools for simple writes when possible.\n")
	} else {
		b.WriteString("- Direct MongoDB script execution is disabled for this account. Do not attempt to run mongosh scripts; use structured tools instead (write tools create approval proposals).\n")
	}
	b.WriteString("- Only include a full table or code block when the user asked for an analysis that is not already visible on the page.\n")
	b.WriteString("- Never invent document data or field names. Keep answers concise and structured.\n")
	b.WriteString("- If a request is ambiguous, make the smallest safe assumption and explain it.\n")
	if custom := strings.TrimSpace(customPrompt); custom != "" {
		b.WriteString("\nUser-configured additional instructions (follow unless they conflict with safety, permission, or approval rules above):\n")
		b.WriteString(custom)
		b.WriteString("\n")
	}
	if len(context) > 0 {
		encoded, err := json.MarshalIndent(context, "", "  ")
		if err == nil {
			b.WriteString("\nCurrent page context (JSON):\n")
			b.Write(encoded)
			b.WriteString("\n")
		}
	}
	return b.String()
}

func writeAgentEvent(w http.ResponseWriter, flusher http.Flusher, event agent.Event) {
	data, err := json.Marshal(event)
	if err != nil {
		return
	}
	_, _ = fmt.Fprintf(w, "data: %s\n\n", data)
	if flusher != nil {
		flusher.Flush()
	}
}

func (a *API) agentChat(w http.ResponseWriter, r *http.Request) {
	var in agentChatInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	in.Message = strings.TrimSpace(in.Message)
	if in.Message == "" {
		badRequest(w, errors.New("message is required"))
		return
	}
	if utf8.RuneCountInString(in.Message) > agentMaxMessage {
		badRequest(w, fmt.Errorf("message must be at most %d characters", agentMaxMessage))
		return
	}
	if in.Context == nil {
		in.Context = map[string]any{}
	}

	cfg, err := a.settings.GetAI(a.aiUserKey(r))
	if err != nil {
		serverError(w, err)
		return
	}
	if err := validateAIConfig(cfg); err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}
	if a.mcpServer == nil {
		fail(w, http.StatusServiceUnavailable, errors.New("MCP tool layer is not available"))
		return
	}
	owner := a.aiUserKey(r)
	session, err := a.agentManager.GetOrCreate(strings.TrimSpace(in.ConversationID), owner)
	if err != nil {
		fail(w, http.StatusForbidden, err)
		return
	}
	session.RunMu.Lock()
	defer session.RunMu.Unlock()
	session.SetContext(in.Context)

	tools, err := a.agentTools(r, cfg)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}
	flusher, _ := w.(http.Flusher)
	if flusher == nil {
		fail(w, http.StatusInternalServerError, errors.New("streaming is not supported by this server"))
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	writeAgentEvent(w, flusher, agent.Event{Type: "conversation", ID: session.ID})

	ctx, cancel := context.WithTimeout(r.Context(), agentTurnTimeout)
	defer cancel()
	history := session.History()
	autoHandoff, handoffMessages, handoffChars := cfg.HandoffConfig()
	if autoHandoff && agent.ShouldHandoff(history, handoffMessages, handoffChars) {
		writeAgentEvent(w, flusher, agent.Event{Type: "status", Status: "handoff"})
		summaryCtx, summaryCancel := context.WithTimeout(ctx, agentHandoffTimeout)
		summary, fallback := agent.SummarizeHandoff(summaryCtx, cfg, history, in.Context, cfg.SystemPrompt, nil)
		summaryCancel()
		compacted := agent.HandoffMessages(summary)
		session.SetHistory(compacted)
		if cfg.ChatHistoryMode == "server" {
			a.agentManager.UpdateHistory(session.ID, owner, compacted)
		}
		writeAgentEvent(w, flusher, agent.Event{
			Type:     "handoff",
			Reason:   "auto",
			Content:  summary,
			Fallback: fallback,
		})
		history = compacted
	}
	history = append(history, ai.ChatMessage{Role: "user", Content: in.Message})

	clientCommand := func(ctx context.Context, id, command string, args map[string]any) (string, error) {
		if command == "js.eval" && !cfg.AllowAgentJS {
			return "", errors.New("browser JS execution is disabled for this account")
		}
		ch := a.agentManager.RegisterCommand(session.ID, id)
		defer a.agentManager.CancelCommand(session.ID, id)
		waitCtx, waitCancel := context.WithTimeout(ctx, agentCommandWait)
		defer waitCancel()
		select {
		case <-waitCtx.Done():
			if errors.Is(waitCtx.Err(), context.DeadlineExceeded) {
				return "", errors.New("client command timed out")
			}
			return "", waitCtx.Err()
		case result := <-ch:
			if !result.OK {
				if strings.TrimSpace(result.Error) != "" {
					return "", errors.New(result.Error)
				}
				return "", errors.New("client command failed")
			}
			return result.Result, nil
		}
	}

	_, newHistory, runErr := agent.Run(ctx, agent.Options{
		Config:        cfg,
		System:        buildAgentSystemPrompt(in.Context, cfg.SystemPrompt, cfg.AllowAgentJS, cfg.AllowAgentScript),
		History:       history,
		Tools:         tools,
		ClientCommand: clientCommand,
		ClientCommandGuard: func(command string, _ map[string]any) error {
			if command == "js.eval" && !cfg.AllowAgentJS {
				return errors.New("browser JS execution is disabled for this account")
			}
			return nil
		},
		Emit: func(event agent.Event) {
			writeAgentEvent(w, flusher, event)
		},
	})
	session.SetHistory(newHistory)
	if cfg.ChatHistoryMode == "server" {
		a.agentManager.UpdateHistory(session.ID, owner, newHistory)
	}
	if runErr != nil {
		writeAgentEvent(w, flusher, agent.Event{Type: "error", Error: runErr.Error()})
	}
}

func (a *API) agentHandoff(w http.ResponseWriter, r *http.Request) {
	var in agentHandoffInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	in.ConversationID = strings.TrimSpace(in.ConversationID)
	if in.ConversationID == "" {
		badRequest(w, errors.New("conversationId is required"))
		return
	}
	owner := a.aiUserKey(r)
	cfg, err := a.settings.GetAI(owner)
	if err != nil {
		serverError(w, err)
		return
	}
	if err := validateAIConfig(cfg); err != nil {
		fail(w, http.StatusServiceUnavailable, err)
		return
	}
	session, found := a.agentManager.Get(in.ConversationID, owner)
	if !found {
		// A server-saved conversation may not be loaded into memory yet (for
		// example after a restart). Load it through GetOrCreate if it exists.
		if _, saved := a.agentManager.GetConversation(in.ConversationID, owner); !saved {
			fail(w, http.StatusNotFound, errors.New("conversation not found"))
			return
		}
		session, err = a.agentManager.GetOrCreate(in.ConversationID, owner)
		if err != nil {
			fail(w, http.StatusForbidden, err)
			return
		}
	}
	session.RunMu.Lock()
	defer session.RunMu.Unlock()
	if in.Context != nil {
		session.SetContext(in.Context)
	}
	history := session.History()
	if len(history) == 0 {
		badRequest(w, errors.New("conversation has no history to hand off"))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), agentHandoffTimeout)
	defer cancel()
	summary, fallback := agent.SummarizeHandoff(ctx, cfg, history, session.Context(), cfg.SystemPrompt, nil)
	compacted := agent.HandoffMessages(summary)
	session.SetHistory(compacted)
	if cfg.ChatHistoryMode == "server" {
		a.agentManager.UpdateHistory(session.ID, owner, compacted)
	}
	ok(w, map[string]any{
		"summary":        summary,
		"fallback":       fallback,
		"compacted":      true,
		"messagesBefore": len(history),
		"messagesAfter":  len(compacted),
	})
}

func (a *API) agentCommandResult(w http.ResponseWriter, r *http.Request) {
	var in agentCommandResultInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	in.ConversationID = strings.TrimSpace(in.ConversationID)
	in.CommandID = strings.TrimSpace(in.CommandID)
	if in.ConversationID == "" || in.CommandID == "" {
		badRequest(w, errors.New("conversationId and commandId are required"))
		return
	}
	if _, ok := a.agentManager.Get(in.ConversationID, a.aiUserKey(r)); !ok {
		fail(w, http.StatusNotFound, errors.New("conversation not found"))
		return
	}
	result := agent.CommandResult{OK: in.OK, Error: strings.TrimSpace(in.Error)}
	if in.Result != nil {
		switch value := in.Result.(type) {
		case string:
			result.Result = value
		default:
			raw, err := json.Marshal(value)
			if err == nil {
				result.Result = string(raw)
			}
		}
	}
	if !a.agentManager.ResolveCommand(in.ConversationID, in.CommandID, result) {
		fail(w, http.StatusNotFound, errors.New("command is no longer pending"))
		return
	}
	ok(w, map[string]any{"resolved": true})
}

type agentConversationInput struct {
	Title    string          `json:"title"`
	Messages json.RawMessage `json:"messages"`
}

func agentConversationView(conv agent.StoredConversation) map[string]any {
	messages := conv.Messages
	if len(messages) == 0 {
		messages = json.RawMessage("[]")
	}
	return map[string]any{
		"id":        conv.ID,
		"title":     conv.Title,
		"messages":  messages,
		"createdAt": conv.CreatedAt,
		"updatedAt": conv.UpdatedAt,
	}
}

func (a *API) listAgentConversations(w http.ResponseWriter, r *http.Request) {
	ok(w, map[string]any{"conversations": a.agentManager.ListConversations(a.aiUserKey(r))})
}

func (a *API) getAgentConversation(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	conv, found := a.agentManager.GetConversation(id, a.aiUserKey(r))
	if !found {
		fail(w, http.StatusNotFound, errors.New("conversation not found"))
		return
	}
	ok(w, agentConversationView(conv))
}

func (a *API) saveAgentConversation(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		badRequest(w, errors.New("conversation id is required"))
		return
	}
	var in agentConversationInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	if len(in.Messages) > 4<<20 {
		badRequest(w, errors.New("conversation transcript is too large"))
		return
	}
	if len(in.Messages) > 0 {
		var messages []json.RawMessage
		if err := json.Unmarshal(in.Messages, &messages); err != nil {
			badRequest(w, errors.New("messages must be a JSON array"))
			return
		}
	}
	conv, err := a.agentManager.SaveConversation(id, a.aiUserKey(r), strings.TrimSpace(in.Title), in.Messages)
	if err != nil {
		if strings.Contains(err.Error(), "another account") {
			fail(w, http.StatusForbidden, err)
		} else {
			badRequest(w, err)
		}
		return
	}
	ok(w, agentConversationView(conv))
}

func (a *API) deleteAgentConversation(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if err := a.agentManager.DeleteConversation(id, a.aiUserKey(r)); err != nil {
		if strings.Contains(err.Error(), "another account") {
			fail(w, http.StatusForbidden, err)
		} else {
			fail(w, http.StatusNotFound, err)
		}
		return
	}
	ok(w, map[string]any{"deleted": true})
}
