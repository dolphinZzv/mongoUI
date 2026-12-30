package api

import (
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

func aiTestAPI(t *testing.T) (http.Handler, *config.Settings) {
	t.Helper()
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	settings := config.NewSettings(config.DefaultMCPSettings())
	key := make([]byte, 32)
	cipher, err := config.NewCipher(key)
	if err != nil {
		t.Fatalf("cipher: %v", err)
	}
	settings.SetCipher(cipher)
	return New(store, mongoclient.NewManager(), true, "test", nil, nil, settings).Router(nil), settings
}

func TestAISettingsEndpoints(t *testing.T) {
	handler, settings := aiTestAPI(t)

	status, env := doJSON(t, handler, http.MethodGet, "/api/ai", "")
	if status != http.StatusOK {
		t.Fatalf("GET /api/ai status = %d", status)
	}
	data := dataOf(t, env)
	if data["provider"] != "" || data["hasAPIKey"] != false || data["allowAgentJS"] != false || data["allowAgentScript"] != false {
		t.Fatalf("unexpected initial AI settings: %#v", data)
	}
	if data["handoffMode"] != "auto" || data["handoffMessageThreshold"] != float64(config.DefaultHandoffMessageThreshold) || data["handoffTokenThreshold"] != float64(config.DefaultHandoffTokenThreshold) || data["handoffCharThreshold"] != float64(config.DefaultHandoffCharThreshold) {
		t.Fatalf("unexpected default handoff settings: %#v", data)
	}
	if data["agentMaxSteps"] != float64(config.DefaultAgentMaxSteps) {
		t.Fatalf("unexpected default agentMaxSteps: %#v", data)
	}
	if data["agentTurnTimeoutSeconds"] != float64(config.DefaultAgentTurnTimeoutSeconds) {
		t.Fatalf("unexpected default agentTurnTimeoutSeconds: %#v", data)
	}
	for key, want := range map[string]int{
		"agentCommandWaitSeconds":   config.DefaultAgentCommandWaitSeconds,
		"agentScriptTimeoutSeconds": config.DefaultAgentScriptTimeoutSeconds,
		"agentToolResultMaxChars":   config.DefaultAgentToolResultMaxChars,
		"handoffTimeoutSeconds":     config.DefaultHandoffTimeoutSeconds,
		"handoffTranscriptMaxChars": config.DefaultHandoffTranscriptMaxChars,
		"handoffSummaryMaxChars":    config.DefaultHandoffSummaryMaxChars,
		"aiRequestTimeoutSeconds":   config.DefaultAIRequestTimeoutSeconds,
	} {
		if data[key] != float64(want) {
			t.Fatalf("unexpected default %s: %#v (want %d)", key, data[key], want)
		}
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"https://api.openai.com/v1","model":"gpt-4o-mini","apiKey":"secret-key","systemPrompt":"Always answer in Chinese","chatHistoryMode":"server","allowAgentJS":true,"allowAgentScript":true,"handoffMode":"manual","handoffMessageThreshold":12,"handoffTokenThreshold":9000,"handoffCharThreshold":25000,"handoffPrompt":"Keep pending proposal IDs and next steps","agentMaxSteps":24,"agentTurnTimeoutSeconds":240,"agentCommandWaitSeconds":33,"agentScriptTimeoutSeconds":77,"agentToolResultMaxChars":18000,"handoffTimeoutSeconds":45,"handoffTranscriptMaxChars":70000,"handoffSummaryMaxChars":15000,"aiRequestTimeoutSeconds":120}`)
	if status != http.StatusOK {
		t.Fatalf("PUT /api/ai status = %d body %#v", status, env)
	}
	data = dataOf(t, env)
	if data["hasAPIKey"] != true || data["apiKey"] != nil {
		t.Fatalf("API key must be redacted: %#v", data)
	}
	cfg, err := settings.GetAI(config.LocalAIUser)
	if err != nil {
		t.Fatalf("GetAI: %v", err)
	}
	if cfg.APIKey != "secret-key" {
		t.Fatalf("API key not stored/decrypted")
	}
	if cfg.SystemPrompt != "Always answer in Chinese" || data["systemPrompt"] != "Always answer in Chinese" {
		t.Fatalf("system prompt not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	if cfg.ChatHistoryMode != "server" || data["chatHistoryMode"] != "server" {
		t.Fatalf("chat history mode not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	if !cfg.AllowAgentJS || data["allowAgentJS"] != true {
		t.Fatalf("allowAgentJS not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	if !cfg.AllowAgentScript || data["allowAgentScript"] != true {
		t.Fatalf("allowAgentScript not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	if cfg.HandoffMode != "manual" || cfg.HandoffMessageThreshold != 12 || cfg.HandoffTokenThreshold != 9000 || cfg.HandoffCharThreshold != 25000 {
		t.Fatalf("handoff settings not stored: cfg=%#v", cfg)
	}
	if data["handoffMode"] != "manual" || data["handoffMessageThreshold"] != float64(12) || data["handoffTokenThreshold"] != float64(9000) || data["handoffCharThreshold"] != float64(25000) {
		t.Fatalf("handoff settings not returned: %#v", data)
	}
	if cfg.HandoffPrompt != "Keep pending proposal IDs and next steps" || data["handoffPrompt"] != "Keep pending proposal IDs and next steps" {
		t.Fatalf("handoff prompt not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	if cfg.AgentMaxSteps == nil || *cfg.AgentMaxSteps != 24 || data["agentMaxSteps"] != float64(24) {
		t.Fatalf("agentMaxSteps not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	if cfg.AgentTurnTimeoutSeconds != 240 || data["agentTurnTimeoutSeconds"] != float64(240) {
		t.Fatalf("agentTurnTimeoutSeconds not stored/returned: cfg=%#v data=%#v", cfg, data)
	}
	for key, want := range map[string]int{
		"agentCommandWaitSeconds":   33,
		"agentScriptTimeoutSeconds": 77,
		"agentToolResultMaxChars":   18000,
		"handoffTimeoutSeconds":     45,
		"handoffTranscriptMaxChars": 70000,
		"handoffSummaryMaxChars":    15000,
		"aiRequestTimeoutSeconds":   120,
	} {
		if data[key] != float64(want) {
			t.Fatalf("%s not stored/returned: %#v (want %d)", key, data[key], want)
		}
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"https://api.openai.com/v1","model":"gpt-4o-mini","apiMode":"responses"}`)
	if status != http.StatusOK {
		t.Fatalf("update without key status = %d body %#v", status, env)
	}
	cfg, _ = settings.GetAI(config.LocalAIUser)
	if cfg.APIKey != "secret-key" {
		t.Fatalf("empty apiKey should preserve the existing key")
	}
	if cfg.APIMode != "responses" {
		t.Fatalf("API mode not stored: %#v", cfg)
	}
	if cfg.SystemPrompt != "Always answer in Chinese" {
		t.Fatalf("omitted systemPrompt should preserve the existing prompt: %#v", cfg)
	}
	if cfg.ChatHistoryMode != "server" {
		t.Fatalf("omitted chatHistoryMode should preserve the existing mode: %#v", cfg)
	}
	if !cfg.AllowAgentJS || !cfg.AllowAgentScript {
		t.Fatalf("omitted allow flags should preserve existing values: %#v", cfg)
	}
	if cfg.HandoffMode != "manual" || cfg.HandoffMessageThreshold != 12 || cfg.HandoffTokenThreshold != 9000 || cfg.HandoffCharThreshold != 25000 || cfg.HandoffPrompt != "Keep pending proposal IDs and next steps" || cfg.AgentMaxSteps == nil || *cfg.AgentMaxSteps != 24 || cfg.AgentTurnTimeoutSeconds != 240 || cfg.AgentCommandWaitSeconds != 33 || cfg.AgentScriptTimeoutSeconds != 77 || cfg.AgentToolResultMaxChars != 18000 || cfg.HandoffTimeoutSeconds != 45 || cfg.HandoffTranscriptMaxChars != 70000 || cfg.HandoffSummaryMaxChars != 15000 || cfg.AIRequestTimeoutSeconds != 120 {
		t.Fatalf("omitted handoff settings should preserve existing values: %#v", cfg)
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"https://api.openai.com/v1","model":"gpt-4o-mini","clearAPIKey":true}`)
	if status != http.StatusOK {
		t.Fatalf("clear key status = %d body %#v", status, env)
	}
	data = dataOf(t, env)
	if data["hasAPIKey"] != false {
		t.Fatalf("API key should be cleared: %#v", data)
	}

	// Explicitly disabling the dangerous setting must persist too.
	status, env = doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"https://api.openai.com/v1","model":"gpt-4o-mini","allowAgentJS":false,"allowAgentScript":false}`)
	if status != http.StatusOK {
		t.Fatalf("disable allowAgentJS status = %d body %#v", status, env)
	}
	data = dataOf(t, env)
	if data["allowAgentJS"] != false || data["allowAgentScript"] != false {
		t.Fatalf("allow flags should be disabled: %#v", data)
	}
	cfg, _ = settings.GetAI(config.LocalAIUser)
	if cfg.AllowAgentJS || cfg.AllowAgentScript {
		t.Fatalf("allow flags should be false in store: %#v", cfg)
	}
}

func TestGenerateAIFilterEndpoint(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		body := "{\"choices\":[{\"message\":{\"content\":\"```json\\n{\\\"status\\\":\\\"active\\\",\\\"age\\\":{\\\"$gte\\\":18}}\\n```\"}}]}"
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()

	handler, _ := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"`+server.URL+`","model":"test","apiKey":"secret"}`)
	if status != http.StatusOK {
		t.Fatalf("configure AI status = %d body %#v", status, env)
	}

	status, env = doJSON(t, handler, http.MethodPost, "/api/ai/filter",
		`{"description":"active adults","database":"db","collection":"users","fields":["status","age"],"fieldTypes":{"status":"string","age":"int"}}`)
	if status != http.StatusOK {
		t.Fatalf("POST /api/ai/filter status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	filter, ok := data["filter"].(map[string]any)
	if !ok || filter["status"] != "active" {
		t.Fatalf("unexpected filter: %#v", data)
	}
}

func TestAIFilterRequiresConfiguration(t *testing.T) {
	handler, _ := aiTestAPI(t)
	status, _ := doJSON(t, handler, http.MethodPost, "/api/ai/filter",
		`{"description":"active","database":"db","collection":"users","fields":["status"]}`)
	if status != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", status, http.StatusServiceUnavailable)
	}
}

func TestAITestEndpoint(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{}"}}]}`))
	}))
	defer server.Close()

	handler, _ := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPost, "/api/ai/test",
		`{"provider":"openai","baseURL":"`+server.URL+`","model":"test","apiKey":"secret"}`)
	if status != http.StatusOK {
		t.Fatalf("POST /api/ai/test status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["provider"] != "openai" || data["model"] != "test" {
		t.Fatalf("unexpected test response: %#v", data)
	}
}

func TestAITestEndpointRequiresCredentials(t *testing.T) {
	handler, _ := aiTestAPI(t)
	status, _ := doJSON(t, handler, http.MethodPost, "/api/ai/test",
		`{"provider":"openai","baseURL":"https://api.openai.com/v1"}`)
	if status != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", status, http.StatusServiceUnavailable)
	}
}

func TestFixMQLWithAI(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	var prompt string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if len(body.Messages) > 0 {
			prompt = body.Messages[len(body.Messages)-1].Content
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"status\":\"active\",\"age\":{\"$gte\":18}}"}}]}`))
	}))
	defer server.Close()

	handler, _ := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"`+server.URL+`","model":"test","apiKey":"secret"}`)
	if status != http.StatusOK {
		t.Fatalf("configure AI status = %d body %#v", status, env)
	}
	status, env = doJSON(t, handler, http.MethodPost, "/api/ai/fix-mql",
		`{"query":"{\"status\":\"active\",\"age\":}","error":"line 1, column 24: unexpected token","database":"db","collection":"users","fields":["status","age"],"fieldTypes":{"status":"string","age":"int"}}`)
	if status != http.StatusOK {
		t.Fatalf("fix MQL status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	filter, ok := data["filter"].(map[string]any)
	if !ok || filter["status"] != "active" {
		t.Fatalf("unexpected fixed filter: %#v", data)
	}
	if !strings.Contains(prompt, "Invalid MQL") || !strings.Contains(prompt, "unexpected token") {
		t.Fatalf("prompt did not include repair context: %s", prompt)
	}
}

func TestFixMQLRequiresQuery(t *testing.T) {
	handler, _ := aiTestAPI(t)
	status, _ := doJSON(t, handler, http.MethodPost, "/api/ai/fix-mql", `{"query":"","error":"oops"}`)
	if status != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", status, http.StatusBadRequest)
	}
}

func TestAISettingsHandoffValidation(t *testing.T) {
	handler, _ := aiTestAPI(t)
	base := `{"provider":"openai","baseURL":"https://api.openai.com/v1","model":"gpt-4o-mini","apiKey":"secret"`
	for _, body := range []string{
		base + `,"handoffMode":"bad"}`,
		base + `,"handoffMessageThreshold":1}`,
		base + `,"handoffMessageThreshold":999}`,
		base + `,"handoffTokenThreshold":100}`,
		base + `,"handoffTokenThreshold":9999999}`,
		base + `,"handoffCharThreshold":100}`,
		base + `,"handoffCharThreshold":9999999}`,
		base + `,"handoffPrompt":"` + strings.Repeat("x", 8001) + `"}`,
		base + `,"agentMaxSteps":-1}`,
		base + `,"agentMaxSteps":101}`,
		base + `,"agentTurnTimeoutSeconds":5}`,
		base + `,"agentTurnTimeoutSeconds":3601}`,
		base + `,"agentCommandWaitSeconds":1}`,
		base + `,"agentScriptTimeoutSeconds":1}`,
		base + `,"agentToolResultMaxChars":100}`,
		base + `,"handoffTimeoutSeconds":1}`,
		base + `,"handoffTranscriptMaxChars":100}`,
		base + `,"handoffSummaryMaxChars":100}`,
		base + `,"aiRequestTimeoutSeconds":1}`,
	} {
		status, _ := doJSON(t, handler, http.MethodPut, "/api/ai", body)
		if status != http.StatusBadRequest {
			t.Fatalf("body %s status = %d, want 400", body, status)
		}
	}
	// Zero/omitted values fall back to defaults rather than rejecting.
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai", base+`,"handoffMessageThreshold":0,"handoffTokenThreshold":0,"handoffCharThreshold":0,"agentMaxSteps":0}`)
	if status != http.StatusOK {
		t.Fatalf("zero thresholds status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["handoffMessageThreshold"] != float64(config.DefaultHandoffMessageThreshold) || data["handoffTokenThreshold"] != float64(config.DefaultHandoffTokenThreshold) || data["handoffCharThreshold"] != float64(config.DefaultHandoffCharThreshold) {
		t.Fatalf("zero thresholds should normalize to defaults: %#v", data)
	}
	if data["agentMaxSteps"] != float64(0) {
		t.Fatalf("agentMaxSteps=0 should mean unlimited: %#v", data)
	}
	if data["agentTurnTimeoutSeconds"] != float64(config.DefaultAgentTurnTimeoutSeconds) {
		t.Fatalf("agentTurnTimeoutSeconds=0 should normalize to default: %#v", data)
	}
	for key, want := range map[string]int{
		"agentCommandWaitSeconds":   config.DefaultAgentCommandWaitSeconds,
		"agentScriptTimeoutSeconds": config.DefaultAgentScriptTimeoutSeconds,
		"agentToolResultMaxChars":   config.DefaultAgentToolResultMaxChars,
		"handoffTimeoutSeconds":     config.DefaultHandoffTimeoutSeconds,
		"handoffTranscriptMaxChars": config.DefaultHandoffTranscriptMaxChars,
		"handoffSummaryMaxChars":    config.DefaultHandoffSummaryMaxChars,
		"aiRequestTimeoutSeconds":   config.DefaultAIRequestTimeoutSeconds,
	} {
		if data[key] != float64(want) {
			t.Fatalf("%s=0 should normalize to default: %#v", key, data[key])
		}
	}
}

func TestAISettingsAnthropicDefaults(t *testing.T) {
	handler, settings := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"anthropic","baseURL":"","model":"","apiKey":"anthropic-key"}`)
	if status != http.StatusOK {
		t.Fatalf("PUT /api/ai status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["provider"] != "anthropic" || data["baseURL"] != "https://api.anthropic.com/v1" || data["model"] != "claude-sonnet-4-5" || data["apiMode"] != "" {
		t.Fatalf("unexpected anthropic defaults: %#v", data)
	}
	if data["agentSupported"] != true || data["hasAPIKey"] != true || data["apiKey"] != nil {
		t.Fatalf("unexpected anthropic view: %#v", data)
	}
	cfg, err := settings.GetAI(config.LocalAIUser)
	if err != nil {
		t.Fatalf("GetAI: %v", err)
	}
	if cfg.Provider != "anthropic" || cfg.APIKey != "anthropic-key" {
		t.Fatalf("cfg = %#v", cfg)
	}
}

func TestAIListModelsEndpoint(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/models":
			if r.Header.Get("Authorization") != "Bearer test-key" {
				t.Fatalf("authorization = %q", r.Header.Get("Authorization"))
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"id":"model-b"},{"id":"model-a"}]}`))
		case "/v1/models":
			if r.Header.Get("x-api-key") != "test-key" {
				t.Fatalf("x-api-key = %q", r.Header.Get("x-api-key"))
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"id":"claude-a","display_name":"Claude A"}]}`))
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	handler, _ := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"`+server.URL+`","model":"test","apiKey":"test-key"}`)
	if status != http.StatusOK {
		t.Fatalf("setup openai status = %d body %#v", status, env)
	}
	status, env = doJSON(t, handler, http.MethodPost, "/api/ai/models",
		`{"provider":"openai","baseURL":"`+server.URL+`","model":"test"}`)
	if status != http.StatusOK {
		t.Fatalf("openai models status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	models, _ := data["models"].([]any)
	if len(models) != 2 || models[0].(map[string]any)["id"] != "model-a" {
		t.Fatalf("openai models = %#v", data)
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"anthropic","baseURL":"`+server.URL+`","model":"claude-a","apiKey":"test-key"}`)
	if status != http.StatusOK {
		t.Fatalf("setup anthropic status = %d body %#v", status, env)
	}
	status, env = doJSON(t, handler, http.MethodPost, "/api/ai/models",
		`{"provider":"anthropic","baseURL":"`+server.URL+`","model":"claude-a"}`)
	if status != http.StatusOK {
		t.Fatalf("anthropic models status = %d body %#v", status, env)
	}
	data = dataOf(t, env)
	models, _ = data["models"].([]any)
	if len(models) != 1 || models[0].(map[string]any)["id"] != "claude-a" || models[0].(map[string]any)["name"] != "Claude A" {
		t.Fatalf("anthropic models = %#v", data)
	}
}

func TestAISettingsOpenCodeDefaults(t *testing.T) {
	handler, settings := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"opencode","baseURL":"","model":"","apiKey":"opencode-key","openCodeSessionID":"ses_ui_test"}`)
	if status != http.StatusOK {
		t.Fatalf("PUT /api/ai status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["provider"] != "opencode" || data["baseURL"] != "https://opencode.ai/inference/openai/v1" || data["model"] != "big-pickle" || data["apiMode"] != "chat" {
		t.Fatalf("unexpected opencode defaults: %#v", data)
	}
	if data["openCodeSessionID"] != "ses_ui_test" || data["agentSupported"] != true || data["hasAPIKey"] != true {
		t.Fatalf("unexpected opencode view: %#v", data)
	}
	cfg, err := settings.GetAI(config.LocalAIUser)
	if err != nil {
		t.Fatalf("GetAI: %v", err)
	}
	if cfg.Provider != "opencode" || cfg.OpenCodeSessionID != "ses_ui_test" || cfg.APIKey != "opencode-key" {
		t.Fatalf("cfg = %#v", cfg)
	}
}

func TestGzipMiddlewareCompressesJSON(t *testing.T) {
	handler := gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
	}))
	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("Content-Encoding = %q", rec.Header().Get("Content-Encoding"))
	}
	reader, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("gzip reader: %v", err)
	}
	defer reader.Close()
	body, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	if !strings.Contains(string(body), `"ok":true`) {
		t.Fatalf("body = %s", body)
	}
}

func TestAIModelSwitchEndpoints(t *testing.T) {
	t.Setenv("MONGOUI_ALLOW_PRIVATE_AI", "1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" || r.Header.Get("Authorization") != "Bearer saved-key" {
			t.Fatalf("unexpected models request path=%q auth=%q", r.URL.Path, r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"model-a"},{"id":"model-b"}]}`))
	}))
	defer server.Close()

	handler, settings := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodPut, "/api/ai",
		`{"provider":"openai","baseURL":"`+server.URL+`","model":"model-a","apiKey":"saved-key","systemPrompt":"keep me"}`)
	if status != http.StatusOK {
		t.Fatalf("setup status = %d body %#v", status, env)
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/ai/model", `{"model":"model-b"}`)
	if status != http.StatusOK {
		t.Fatalf("PUT /api/ai/model status = %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["model"] != "model-b" || data["provider"] != "openai" || data["hasAPIKey"] != true || data["apiKey"] != nil {
		t.Fatalf("unexpected switched view: %#v", data)
	}
	cfg, err := settings.GetAI(config.LocalAIUser)
	if err != nil {
		t.Fatalf("GetAI: %v", err)
	}
	if cfg.Model != "model-b" || cfg.APIKey != "saved-key" || cfg.SystemPrompt != "keep me" {
		t.Fatalf("model switch did not preserve settings: %#v", cfg)
	}

	status, _ = doJSON(t, handler, http.MethodPut, "/api/ai/model", `{"model":"  "}`)
	if status != http.StatusBadRequest {
		t.Fatalf("empty model status = %d, want 400", status)
	}

	status, env = doJSON(t, handler, http.MethodGet, "/api/ai/models", "")
	if status != http.StatusOK {
		t.Fatalf("GET /api/ai/models status = %d body %#v", status, env)
	}
	models, _ := dataOf(t, env)["models"].([]any)
	if len(models) != 2 || models[0].(map[string]any)["id"] != "model-a" {
		t.Fatalf("saved models = %#v", dataOf(t, env))
	}
}
