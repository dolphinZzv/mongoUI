package api

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"mongoui/internal/ai"
	"mongoui/internal/config"
	"mongoui/internal/mcp"
	"mongoui/internal/mongoclient"
)

func TestAgentChatStreamsAssistantReply(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Fatalf("unexpected AI path: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"hello from agent"}}]}`))
	}))
	defer fakeAI.Close()

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider: "openai",
		BaseURL:  fakeAI.URL,
		Model:    "test-model",
		APIKey:   "test-key",
		APIMode:  "chat",
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	server := mcp.New(store, mgr, "test", settings)
	handler := New(store, mgr, true, "test", nil, nil, settings)
	handler.SetMCP(server)

	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat",
		strings.NewReader(`{"message":"say hello","context":{"page":"welcome"}}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.Router(nil).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	if !strings.Contains(body, `"type":"conversation"`) {
		t.Fatalf("missing conversation event: %s", body)
	}
	if !strings.Contains(body, `"type":"assistant"`) || !strings.Contains(body, "hello from agent") {
		t.Fatalf("missing assistant event: %s", body)
	}
	if !strings.Contains(body, `"type":"done"`) {
		t.Fatalf("missing terminal done event: %s", body)
	}
}

func TestAgentAccessScopesReadOnlyAccount(t *testing.T) {
	// Auth-disabled installs have full access.
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	api := New(store, mongoclient.NewManager(), true, "test", nil, nil, settings)
	req := httptest.NewRequest(http.MethodGet, "/api/ai", nil)
	access := api.agentAccess(req)
	if len(access.Scopes) != 3 {
		t.Fatalf("scopes = %#v", access.Scopes)
	}
}

func TestAgentCommandResultRejectsUnknownConversation(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	api := New(store, mongoclient.NewManager(), true, "test", nil, nil, settings)
	body, _ := json.Marshal(map[string]any{
		"conversationId": "missing",
		"commandId":      "cmd",
		"ok":             true,
	})
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/command-result", strings.NewReader(string(body)))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	api.Router(nil).ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
}

func TestAgentChatBridgesClientCommandResult(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	aiCalls := 0
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		aiCalls++
		w.Header().Set("Content-Type", "application/json")
		if aiCalls == 1 {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":null,"tool_calls":[{"id":"call_1","type":"function","function":{"name":"ui_command","arguments":"{\"command\":\"context.get\",\"args\":{}}"}}]}}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"final answer"}}]}`))
	}))
	defer fakeAI.Close()

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider: "openai",
		BaseURL:  fakeAI.URL,
		Model:    "test-model",
		APIKey:   "test-key",
		APIMode:  "chat",
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	server := mcp.New(store, mgr, "test", settings)
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(server)
	ts := httptest.NewServer(api.Router(nil))
	defer ts.Close()

	req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/ai/agent/chat",
		strings.NewReader(`{"message":"use the page","context":{"page":"collection"}}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", res.StatusCode)
	}
	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	conversationID := ""
	gotFinal := false
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		var event map[string]any
		if err := json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "data:"))), &event); err != nil {
			t.Fatalf("decode event %q: %v", line, err)
		}
		switch event["type"] {
		case "conversation":
			conversationID, _ = event["id"].(string)
		case "client_command":
			if conversationID == "" {
				t.Fatal("client command arrived before conversation id")
			}
			commandID, _ := event["id"].(string)
			payload, _ := json.Marshal(map[string]any{
				"conversationId": conversationID,
				"commandId":      commandID,
				"ok":             true,
				"result":         map[string]any{"page": "collection"},
			})
			postRes, err := http.Post(ts.URL+"/api/ai/agent/command-result", "application/json", bytes.NewReader(payload))
			if err != nil {
				t.Fatalf("post command result: %v", err)
			}
			_ = postRes.Body.Close()
			if postRes.StatusCode != http.StatusOK {
				t.Fatalf("command-result status = %d", postRes.StatusCode)
			}
		case "assistant":
			if event["content"] == "final answer" {
				gotFinal = true
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if !gotFinal {
		t.Fatalf("did not receive final assistant answer (aiCalls=%d)", aiCalls)
	}
	if aiCalls < 2 {
		t.Fatalf("expected a second model call after client result, got %d", aiCalls)
	}
}

func TestBuildAgentSystemPromptIncludesCustomPromptAfterSafetyRules(t *testing.T) {
	prompt := buildAgentSystemPrompt(map[string]any{"page": "collection"}, "Always answer in Chinese", false, false)
	if !strings.Contains(prompt, "Write tools always create approval proposals") {
		t.Fatalf("default safety rules missing: %s", prompt)
	}
	if !strings.Contains(prompt, "Always answer in Chinese") {
		t.Fatalf("custom prompt missing: %s", prompt)
	}
	if strings.Index(prompt, "Write tools always create approval proposals") > strings.Index(prompt, "Always answer in Chinese") {
		t.Fatalf("custom prompt must come after default safety rules: %s", prompt)
	}
}

func TestAgentConversationEndpoints(t *testing.T) {
	handler, _ := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai/agent/conversations/c1",
		`{"title":"My chat","messages":[{"id":"m1","role":"user","content":"hello"}]}`)
	if status != http.StatusOK {
		t.Fatalf("save conversation status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["id"] != "c1" || data["title"] != "My chat" {
		t.Fatalf("saved conversation = %#v", data)
	}
	status, env = doJSON(t, handler, http.MethodGet, "/api/ai/agent/conversations", "")
	if status != http.StatusOK {
		t.Fatalf("list status = %d body %#v", status, env)
	}
	list, ok := dataOf(t, env)["conversations"].([]any)
	if !ok || len(list) != 1 {
		t.Fatalf("list = %#v", env)
	}
	status, env = doJSON(t, handler, http.MethodGet, "/api/ai/agent/conversations/c1", "")
	if status != http.StatusOK || dataOf(t, env)["title"] != "My chat" {
		t.Fatalf("get status = %d body %#v", status, env)
	}
	if dataOf(t, env)["revision"] != float64(1) {
		t.Fatalf("revision = %#v, want 1", dataOf(t, env)["revision"])
	}
	// A stale revision must be rejected instead of overwriting another tab.
	status, _ = doJSON(t, handler, http.MethodPut, "/api/ai/agent/conversations/c1",
		`{"title":"Stale","messages":[],"revision":0}`)
	if status != http.StatusConflict {
		t.Fatalf("stale revision status = %d, want 409", status)
	}
	status, env = doJSON(t, handler, http.MethodPut, "/api/ai/agent/conversations/c1",
		`{"title":"My chat","messages":[],"revision":1}`)
	if status != http.StatusOK || dataOf(t, env)["revision"] != float64(2) {
		t.Fatalf("updated revision status = %d body %#v", status, env)
	}
	status, _ = doJSON(t, handler, http.MethodPut, "/api/ai/agent/conversations/c2",
		`{"title":"bad","messages":{"not":"array"}}`)
	if status != http.StatusBadRequest {
		t.Fatalf("invalid messages status = %d", status)
	}
	status, _ = doJSON(t, handler, http.MethodDelete, "/api/ai/agent/conversations/c1", "")
	if status != http.StatusOK {
		t.Fatalf("delete status = %d", status)
	}
	status, _ = doJSON(t, handler, http.MethodGet, "/api/ai/agent/conversations/c1", "")
	if status != http.StatusNotFound {
		t.Fatalf("get deleted status = %d", status)
	}
}

func TestBuildAgentSystemPromptIncludesChartOperations(t *testing.T) {
	prompt := buildAgentSystemPrompt(nil, "", false, false)
	for _, want := range []string{"chart.open", "chart.update", "chart.get", "chart.close", "chart.refresh", "chart.drilldown", "timeBucket"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("prompt missing %q", want)
		}
	}
}

func TestBuildAgentSystemPromptIncludesBrowserJSMode(t *testing.T) {
	enabled := buildAgentSystemPrompt(nil, "", true, false)
	if !strings.Contains(enabled, "js.eval") || !strings.Contains(enabled, "Browser JS execution is ENABLED") {
		t.Fatalf("enabled prompt missing browser JS guidance: %s", enabled)
	}
	disabled := buildAgentSystemPrompt(nil, "", false, false)
	if !strings.Contains(disabled, "Browser JS execution is disabled") {
		t.Fatalf("disabled prompt missing guard: %s", disabled)
	}
}

func TestAgentChatBlocksJSEvalWhenDisabled(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	aiCalls := 0
	var toolResult string
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		aiCalls++
		var body struct {
			Messages []struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		if aiCalls == 1 {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":null,"tool_calls":[{"id":"js1","type":"function","function":{"name":"ui_command","arguments":"{\"command\":\"js.eval\",\"args\":{\"code\":\"return 1\"}}"}}]}}]}`))
			return
		}
		for i := len(body.Messages) - 1; i >= 0; i-- {
			if body.Messages[i].Role == "tool" {
				toolResult = body.Messages[i].Content
				break
			}
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"final"}}]}`))
	}))
	defer fakeAI.Close()

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider: "openai",
		BaseURL:  fakeAI.URL,
		Model:    "test-model",
		APIKey:   "test-key",
		APIMode:  "chat",
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	server := mcp.New(store, mgr, "test", settings)
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(server)
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat",
		strings.NewReader(`{"message":"run js","context":{"page":"collection"}}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	api.Router(nil).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	if strings.Contains(body, `"type":"client_command"`) {
		t.Fatalf("disabled js.eval must not be forwarded to the browser: %s", body)
	}
	if !strings.Contains(body, "browser JS execution is disabled") {
		t.Fatalf("missing blocked event: %s", body)
	}
	if !strings.Contains(toolResult, "browser JS execution is disabled") {
		t.Fatalf("model did not receive blocked tool result: %q", toolResult)
	}
	audited := false
	for _, entry := range api.audit.list("", 10) {
		if entry.Operation == "js_eval" && strings.Contains(entry.Error, "disabled") {
			audited = true
		}
	}
	if !audited {
		t.Fatal("blocked js.eval attempt was not audited")
	}
}

func TestAgentChatAllowsJSEvalWhenEnabled(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	aiCalls := 0
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		aiCalls++
		w.Header().Set("Content-Type", "application/json")
		if aiCalls == 1 {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":null,"tool_calls":[{"id":"js1","type":"function","function":{"name":"ui_command","arguments":"{\"command\":\"js.eval\",\"args\":{\"code\":\"return 1+1\"}}"}}]}}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"js done"}}]}`))
	}))
	defer fakeAI.Close()

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider:     "openai",
		BaseURL:      fakeAI.URL,
		Model:        "test-model",
		APIKey:       "test-key",
		APIMode:      "chat",
		AllowAgentJS: true,
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	server := mcp.New(store, mgr, "test", settings)
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(server)
	ts := httptest.NewServer(api.Router(nil))
	defer ts.Close()

	req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/ai/agent/chat",
		strings.NewReader(`{"message":"run browser js","context":{"page":"collection"}}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	conversationID := ""
	sawJSEval := false
	gotFinal := false
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		var event map[string]any
		if err := json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "data:"))), &event); err != nil {
			t.Fatalf("decode event %q: %v", line, err)
		}
		switch event["type"] {
		case "conversation":
			conversationID, _ = event["id"].(string)
		case "client_command":
			if event["command"] == "js.eval" {
				sawJSEval = true
				commandID, _ := event["id"].(string)
				payload, _ := json.Marshal(map[string]any{
					"conversationId": conversationID,
					"commandId":      commandID,
					"ok":             true,
					"result":         map[string]any{"type": "number", "value": 2},
				})
				postRes, err := http.Post(ts.URL+"/api/ai/agent/command-result", "application/json", bytes.NewReader(payload))
				if err != nil {
					t.Fatalf("post command result: %v", err)
				}
				_ = postRes.Body.Close()
				if postRes.StatusCode != http.StatusOK {
					t.Fatalf("command-result status = %d", postRes.StatusCode)
				}
			}
		case "assistant":
			if event["content"] == "js done" {
				gotFinal = true
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if !sawJSEval || !gotFinal || aiCalls < 2 {
		t.Fatalf("sawJSEval=%v gotFinal=%v aiCalls=%d", sawJSEval, gotFinal, aiCalls)
	}
	audited := false
	for _, entry := range api.audit.list("", 10) {
		if entry.Operation == "js_eval" && entry.Status == http.StatusOK {
			audited = true
		}
	}
	if !audited {
		t.Fatal("successful js.eval was not audited")
	}
}

func TestAgentToolsExposeScriptOnlyWhenAllowed(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	server := mcp.New(store, mgr, "test", settings)
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(server)
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat", nil)

	tools, err := api.agentTools(req, config.AISettings{})
	if err != nil {
		t.Fatal(err)
	}
	for _, tool := range tools {
		if tool.Name == "mongoui_run_script" {
			t.Fatal("script tool exposed without allowAgentScript")
		}
	}
	tools, err = api.agentTools(req, config.AISettings{AllowAgentScript: true})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, tool := range tools {
		if tool.Name == "mongoui_run_script" {
			found = true
			if _, err := tool.Run(req.Context(), map[string]any{"connectionId": "missing", "database": "db", "script": "db.x.find({})"}); err == nil {
				t.Fatal("expected unknown connection error")
			}
		}
	}
	if !found {
		t.Fatal("script tool not exposed when allowAgentScript is enabled")
	}
}

func TestAgentScriptToolRejectsReadOnlyWrite(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Add(config.Connection{Name: "ro", URI: "mongodb://localhost:27017", ReadOnly: true}); err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	api := New(store, mongoclient.NewManager(), true, "test", nil, nil, settings)
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat", nil)
	access := api.agentAccess(req)
	conns := store.List()
	if len(conns) != 1 {
		t.Fatalf("connections = %d", len(conns))
	}
	tool := api.agentScriptTool(access, 0)
	_, err = tool.Run(req.Context(), map[string]any{
		"connectionId": conns[0].ID,
		"database":     "db",
		"script":       `db.users.insertOne({name: "x"})`,
	})
	if err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("expected read-only error, got %v", err)
	}
}

func TestAgentManualHandoffEndpoint(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"## Goal\nContinue finding active users"}}]}`))
	}))
	defer fakeAI.Close()

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider: "openai",
		BaseURL:  fakeAI.URL,
		Model:    "test-model",
		APIKey:   "test-key",
		APIMode:  "chat",
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	api := New(store, mgr, true, "test", nil, nil, settings)
	session, err := api.agentManager.GetOrCreate("c1", config.LocalAIUser)
	if err != nil {
		t.Fatal(err)
	}
	session.SetHistory([]ai.ChatMessage{
		{Role: "user", Content: "find active users"},
		{Role: "assistant", Content: "found 3 active users"},
	})
	status, env := doJSON(t, api.Router(nil), http.MethodPost, "/api/ai/agent/handoff",
		`{"conversationId":"c1","context":{"collection":"users"}}`)
	if status != http.StatusOK {
		t.Fatalf("handoff status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["fallback"] != false || !strings.Contains(data["summary"].(string), "active users") {
		t.Fatalf("unexpected handoff response: %#v", data)
	}
	if data["messagesBefore"] != float64(2) || data["messagesAfter"] != float64(2) {
		t.Fatalf("unexpected handoff counts: %#v", data)
	}
	compacted := session.History()
	if len(compacted) != 2 || !strings.Contains(compacted[0].Content, "active users") {
		t.Fatalf("session history not compacted: %#v", compacted)
	}

	empty, err := api.agentManager.GetOrCreate("empty", config.LocalAIUser)
	if err != nil {
		t.Fatal(err)
	}
	_ = empty
	status, _ = doJSON(t, api.Router(nil), http.MethodPost, "/api/ai/agent/handoff",
		`{"conversationId":"empty"}`)
	if status != http.StatusBadRequest {
		t.Fatalf("empty handoff status = %d, want 400", status)
	}
	status, _ = doJSON(t, api.Router(nil), http.MethodPost, "/api/ai/agent/handoff", `{"conversationId":"missing"}`)
	if status != http.StatusNotFound {
		t.Fatalf("missing handoff status = %d, want 404", status)
	}

	// Server-saved conversations must be handoff-able after a restart even when
	// they are not present in the in-memory session map yet.
	api.agentManager.UpdateHistory("saved", config.LocalAIUser, []ai.ChatMessage{
		{Role: "user", Content: "saved request"},
		{Role: "assistant", Content: "saved response"},
	})
	status, env = doJSON(t, api.Router(nil), http.MethodPost, "/api/ai/agent/handoff",
		`{"conversationId":"saved"}`)
	if status != http.StatusOK {
		t.Fatalf("saved handoff status = %d body %#v", status, env)
	}
}

func TestAgentAutoHandoffUsesConfiguredThreshold(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	aiCalls := 0
	sawHandoffPrompt := false
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		aiCalls++
		var body struct {
			Messages []struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		if len(body.Messages) > 0 && strings.Contains(body.Messages[0].Content, "handoff brief") {
			sawHandoffPrompt = true
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"## Goal\nResume the migration"}}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"continued after handoff"}}]}`))
	}))
	defer fakeAI.Close()

	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider:                "openai",
		BaseURL:                 fakeAI.URL,
		Model:                   "test-model",
		APIKey:                  "test-key",
		APIMode:                 "chat",
		HandoffMode:             "auto",
		HandoffMessageThreshold: 4,
		HandoffCharThreshold:    100000,
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	server := mcp.New(store, mgr, "test", settings)
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(server)
	session, err := api.agentManager.GetOrCreate("auto", config.LocalAIUser)
	if err != nil {
		t.Fatal(err)
	}
	session.SetHistory([]ai.ChatMessage{
		{Role: "user", Content: "start migration"},
		{Role: "assistant", Content: "step 1"},
		{Role: "user", Content: "continue"},
		{Role: "assistant", Content: "step 2"},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat",
		strings.NewReader(`{"conversationId":"auto","message":"finish it","context":{"page":"collection"}}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	api.Router(nil).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	if !sawHandoffPrompt {
		t.Fatal("auto handoff did not call the summarizer")
	}
	if !strings.Contains(body, `"type":"handoff"`) || !strings.Contains(body, `"reason":"auto"`) || !strings.Contains(body, "Resume the migration") {
		t.Fatalf("missing handoff event: %s", body)
	}
	if !strings.Contains(body, "continued after handoff") {
		t.Fatalf("missing final assistant reply: %s", body)
	}
	if aiCalls < 2 {
		t.Fatalf("aiCalls = %d, want >= 2", aiCalls)
	}
	compacted := session.History()
	if len(compacted) > 4 || !strings.Contains(compacted[0].Content, "Resume the migration") {
		t.Fatalf("session history not compacted after auto handoff: %#v", compacted)
	}
}

func TestAgentManualHandoffModeSkipsAutoHandoff(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	fakeAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if len(body.Messages) > 0 && strings.Contains(body.Messages[0].Content, "handoff brief") {
			t.Error("manual mode must not call the summarizer automatically")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}]}`))
	}))
	defer fakeAI.Close()
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider:                "openai",
		BaseURL:                 fakeAI.URL,
		Model:                   "test-model",
		APIKey:                  "test-key",
		APIMode:                 "chat",
		HandoffMode:             "manual",
		HandoffMessageThreshold: 4,
		HandoffCharThreshold:    100000,
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(mcp.New(store, mgr, "test", settings))
	session, err := api.agentManager.GetOrCreate("manual", config.LocalAIUser)
	if err != nil {
		t.Fatal(err)
	}
	session.SetHistory(make([]ai.ChatMessage, 4))
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat",
		strings.NewReader(`{"conversationId":"manual","message":"hello"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	api.Router(nil).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), `"type":"handoff"`) {
		t.Fatalf("manual mode emitted auto handoff: %s", rec.Body.String())
	}
}

func TestAgentChatRejectsADKProvider(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	if err := settings.SetAI(config.LocalAIUser, config.AISettings{
		Provider:    "adk",
		ADKEndpoint: "http://127.0.0.1:8000",
	}); err != nil {
		t.Fatal(err)
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()
	api := New(store, mgr, true, "test", nil, nil, settings)
	api.SetMCP(mcp.New(store, mgr, "test", settings))
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat",
		strings.NewReader(`{"message":"hello"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	api.Router(nil).ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "does not support tool calling") {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
}

func TestBuildAgentSystemPromptUsesReportedPageCommands(t *testing.T) {
	prompt := buildAgentSystemPrompt(map[string]any{
		"page":     "welcome",
		"commands": []any{"context.get", "navigate.open"},
	}, "", false, false)
	if !strings.Contains(prompt, "Commands currently available on this page: context.get, navigate.open.") {
		t.Fatalf("prompt did not use reported commands: %s", prompt)
	}
	if !strings.Contains(prompt, "untrusted data") {
		t.Fatalf("prompt missing prompt-injection guard: %s", prompt)
	}
	collection := buildAgentSystemPrompt(map[string]any{
		"page":     "collection",
		"commands": []any{"context.get", "filter.apply"},
	}, "", false, false)
	if !strings.Contains(collection, "context.get, filter.apply") {
		t.Fatalf("collection prompt missing commands: %s", collection)
	}
}

func TestAgentScriptToolAuditsFailedReadScripts(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "it", URI: "mongodb://localhost:27017"})
	if err != nil {
		t.Fatal(err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	api := New(store, mongoclient.NewManager(), true, "test", nil, nil, settings)
	req := httptest.NewRequest(http.MethodPost, "/api/ai/agent/chat", nil)
	access := api.agentAccess(req)
	tool := api.agentScriptTool(access, 0)
	if _, err := tool.Run(req.Context(), map[string]any{
		"connectionId": conn.ID,
		"database":     "db",
		"script":       `db.users.find({})`,
	}); err == nil {
		t.Fatal("expected connection not active error")
	}
	entries := api.audit.list("", 10)
	found := false
	for _, entry := range entries {
		if entry.Operation == "run_script" && entry.ConnectionID == conn.ID && entry.Status == http.StatusInternalServerError {
			found = true
		}
	}
	if !found {
		t.Fatalf("audit entries missing failed read script: %#v", entries)
	}
}
