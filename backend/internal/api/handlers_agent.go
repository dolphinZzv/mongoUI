package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"mongoui/internal/agent"
	"mongoui/internal/auth"
	"mongoui/internal/config"
	"mongoui/internal/mcp"
	"mongoui/internal/service"

	"github.com/go-chi/chi/v5"
)

func jsonMarshal(v any) ([]byte, error) {
	data, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return []byte("data: " + string(data) + "\n\n"), nil
}

func chiURLParam(r *http.Request, key string) string { return chi.URLParam(r, key) }

type agentChatInput = service.AgentChatInput
type agentHandoffInput = service.AgentHandoffInput
type agentCommandResultInput = service.AgentCommandResultInput
type agentConversationInput = service.AgentConversationInput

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

func (a *API) agentService() *service.AgentService {
	if a.agentSvc == nil {
		svc := service.NewAgent(a.settings, a.mcpServer, a.agentManager, a.memoryStore())
		svc.SetScriptTools(func(access mcp.AgentAccess, cfg config.AISettings) []agent.Tool {
			if !cfg.AllowAgentScript {
				return nil
			}
			return []agent.Tool{
				a.agentScriptTool(access, time.Duration(cfg.EffectiveAgentScriptTimeoutSeconds())*time.Second),
			}
		})
		svc.SetClientCommandAudit(a.recordAgentClientCommandAudit)
		a.agentSvc = svc
	}
	return a.agentSvc
}

func (a *API) agentTools(r *http.Request, cfg config.AISettings) ([]agent.Tool, error) {
	return a.agentService().Tools(a.agentAccess(r), cfg)
}

func (a *API) recordAgentClientCommandAudit(access mcp.AgentAccess, command string, context map[string]any, err error) {
	if a.audit == nil {
		return
	}
	connectionID, database, collection := "", "", ""
	if context != nil {
		connectionID, _ = context["connectionId"].(string)
		database, _ = context["database"].(string)
		collection, _ = context["collection"].(string)
	}
	status := http.StatusOK
	errText := ""
	if err != nil {
		status = http.StatusInternalServerError
		errText = err.Error()
	}
	operation := strings.ReplaceAll(command, ".", "_")
	a.audit.add(auditEntry{
		Actor:        access.Actor,
		TokenID:      access.TokenID,
		IP:           access.IP,
		ConnectionID: connectionID,
		Database:     database,
		Collection:   collection,
		Method:       "AI",
		Operation:    operation,
		Path:         "/api/ai/agent/chat",
		Status:       status,
		Error:        errText,
	})
}

// Compatibility wrapper for package-local tests; implementation lives in
// internal/service.
func buildAgentSystemPrompt(context map[string]any, customPrompt string, allowAgentJS, allowAgentScript bool) string {
	return service.BuildAgentSystemPrompt(context, customPrompt, allowAgentJS, allowAgentScript)
}

func validateAgentProvider(cfg config.AISettings) error { return service.ValidateAgentProvider(cfg) }

type agentStream struct {
	mu      sync.Mutex
	w       http.ResponseWriter
	flusher http.Flusher
}

func (s *agentStream) send(event agent.Event) {
	data, err := jsonMarshal(event)
	if err != nil {
		return
	}
	s.mu.Lock()
	_, _ = s.w.Write(data)
	if s.flusher != nil {
		s.flusher.Flush()
	}
	s.mu.Unlock()
}

func (s *agentStream) ping() {
	s.mu.Lock()
	_, _ = s.w.Write([]byte(": ping\n\n"))
	if s.flusher != nil {
		s.flusher.Flush()
	}
	s.mu.Unlock()
}

func writeAgentError(w http.ResponseWriter, err error) {
	var validation *service.ValidationError
	if errors.As(err, &validation) {
		badRequest(w, validation.Err)
		return
	}
	var missing *service.NotFoundError
	if errors.As(err, &missing) {
		fail(w, http.StatusNotFound, missing.Err)
		return
	}
	var forbidden *service.ForbiddenError
	if errors.As(err, &forbidden) {
		fail(w, http.StatusForbidden, forbidden.Err)
		return
	}
	var configErr *service.ConfigError
	if errors.As(err, &configErr) {
		fail(w, http.StatusServiceUnavailable, configErr.Err)
		return
	}
	var conflict *service.ConflictError
	if errors.As(err, &conflict) {
		fail(w, http.StatusConflict, conflict.Err)
		return
	}
	serverError(w, err)
}

func (a *API) agentChat(w http.ResponseWriter, r *http.Request) {
	var in service.AgentChatInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		fail(w, http.StatusInternalServerError, errors.New("streaming is not supported by this server"))
		return
	}
	var stream *agentStream
	var stopPing chan struct{}
	var pingDone chan struct{}
	hooks := service.AgentChatHooks{
		OnConversation: func(sessionID string) {
			w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("Connection", "keep-alive")
			w.Header().Set("X-Accel-Buffering", "no")
			_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
			w.WriteHeader(http.StatusOK)
			stream = &agentStream{w: w, flusher: flusher}
			stream.send(agent.Event{Type: "conversation", ID: sessionID})
			stopPing = make(chan struct{})
			pingDone = make(chan struct{})
			go func() {
				defer close(pingDone)
				ticker := time.NewTicker(15 * time.Second)
				defer ticker.Stop()
				for {
					select {
					case <-stopPing:
						return
					case <-ticker.C:
						stream.ping()
					}
				}
			}()
		},
		Emit: func(event agent.Event) {
			if stream != nil {
				stream.send(event)
			}
		},
	}
	err := a.agentService().Chat(r.Context(), a.aiUserKey(r), in, a.agentAccess(r), hooks)
	if stream != nil {
		stream.send(agent.Event{Type: "done"})
		close(stopPing)
		<-pingDone
	}
	if err != nil {
		writeAgentError(w, err)
	}
}

func (a *API) agentHandoff(w http.ResponseWriter, r *http.Request) {
	var in service.AgentHandoffInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	result, err := a.agentService().Handoff(r.Context(), a.aiUserKey(r), in)
	if err != nil {
		writeAgentError(w, err)
		return
	}
	ok(w, result)
}

func (a *API) agentCommandResult(w http.ResponseWriter, r *http.Request) {
	var in service.AgentCommandResultInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	if err := a.agentService().CommandResult(a.aiUserKey(r), in); err != nil {
		writeAgentError(w, err)
		return
	}
	ok(w, map[string]any{"resolved": true})
}

func (a *API) listAgentConversations(w http.ResponseWriter, r *http.Request) {
	ok(w, map[string]any{"conversations": a.agentService().ListConversations(a.aiUserKey(r))})
}

func (a *API) getAgentConversation(w http.ResponseWriter, r *http.Request) {
	view, err := a.agentService().GetConversation(a.aiUserKey(r), chiURLParam(r, "id"))
	if err != nil {
		writeAgentError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) saveAgentConversation(w http.ResponseWriter, r *http.Request) {
	var in service.AgentConversationInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	view, err := a.agentService().SaveConversation(a.aiUserKey(r), chiURLParam(r, "id"), in)
	if err != nil {
		writeAgentError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) deleteAgentConversation(w http.ResponseWriter, r *http.Request) {
	if err := a.agentService().DeleteConversation(a.aiUserKey(r), chiURLParam(r, "id")); err != nil {
		writeAgentError(w, err)
		return
	}
	ok(w, map[string]any{"deleted": true})
}
