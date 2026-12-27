package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAIProfilesEndpoints(t *testing.T) {
	handler, _ := aiTestAPI(t)

	status, env := doJSON(t, handler, http.MethodPost, "/api/ai/profiles",
		`{"name":"Production","provider":"openai","baseURL":"https://api.openai.com/v1","model":"gpt-4o-mini","apiKey":"sk-secret-123456"}`)
	if status != http.StatusOK {
		t.Fatalf("create profile status = %d body=%#v", status, env)
	}
	created := dataOf(t, env)["profile"].(map[string]any)
	id, _ := created["id"].(string)
	if id == "" {
		t.Fatalf("profile id missing: %#v", created)
	}
	raw, _ := json.Marshal(env)
	if strings.Contains(string(raw), "sk-secret-123456") {
		t.Fatalf("profile response leaked API key: %s", raw)
	}
	if created["apiKeyMasked"] != "sk-****3456" {
		t.Fatalf("unexpected masked key: %#v", created["apiKeyMasked"])
	}

	status, env = doJSON(t, handler, http.MethodGet, "/api/ai/profiles", "")
	if status != http.StatusOK {
		t.Fatalf("list profiles status = %d", status)
	}
	list := dataOf(t, env)
	if len(list["profiles"].([]any)) != 1 {
		t.Fatalf("profiles = %#v", list)
	}

	status, env = doJSON(t, handler, http.MethodPost, "/api/ai/profiles/"+id+"/select", "")
	if status != http.StatusOK {
		t.Fatalf("select profile status = %d body=%#v", status, env)
	}
	selected := dataOf(t, env)
	if selected["activeProfileId"] != id {
		t.Fatalf("activeProfileId = %#v", selected["activeProfileId"])
	}
	settings := selected["settings"].(map[string]any)
	if settings["provider"] != "openai" || settings["hasAPIKey"] != true {
		t.Fatalf("selected settings = %#v", settings)
	}

	status, env = doJSON(t, handler, http.MethodGet, "/api/ai", "")
	if status != http.StatusOK {
		t.Fatalf("get AI settings status = %d", status)
	}
	if dataOf(t, env)["provider"] != "openai" {
		t.Fatalf("active AI settings not updated: %#v", dataOf(t, env))
	}

	status, _ = doJSON(t, handler, http.MethodDelete, "/api/ai/profiles/"+id, "")
	if status != http.StatusOK {
		t.Fatalf("delete profile status = %d", status)
	}
	status, env = doJSON(t, handler, http.MethodGet, "/api/ai/profiles", "")
	if status != http.StatusOK || len(dataOf(t, env)["profiles"].([]any)) != 0 {
		t.Fatalf("profiles after delete = %#v", env)
	}
}

func TestChangelogEndpoint(t *testing.T) {
	handler, _ := aiTestAPI(t)
	status, env := doJSON(t, handler, http.MethodGet, "/api/changelog?limit=2", "")
	if status != http.StatusOK {
		t.Fatalf("changelog status = %d", status)
	}
	data := dataOf(t, env)
	entries, ok := data["entries"].([]any)
	if !ok || len(entries) != 2 {
		t.Fatalf("changelog entries = %#v", data["entries"])
	}
	if data["currentVersion"] == "" {
		t.Fatal("currentVersion is empty")
	}
}
