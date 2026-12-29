package api

import (
	"net/http"
	"testing"
)

func TestMemoryEndpoints(t *testing.T) {
	handler, _ := aiTestAPI(t)

	status, env := doJSON(t, handler, http.MethodGet, "/api/memory", "")
	if status != http.StatusOK {
		t.Fatalf("get memory status = %d", status)
	}
	data := dataOf(t, env)
	settings := data["settings"].(map[string]any)
	if settings["enabled"] != true || settings["path"] != "memory.md" {
		t.Fatalf("unexpected memory settings: %#v", settings)
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/memory",
		`{"content":"# Notes\n- prefer UTC","path":"notes/ai-memory.md","maxChars":4000}`)
	if status != http.StatusOK {
		t.Fatalf("update memory status = %d body=%#v", status, env)
	}
	data = dataOf(t, env)
	if data["content"] != "# Notes\n- prefer UTC" {
		t.Fatalf("content = %#v", data["content"])
	}
	settings = data["settings"].(map[string]any)
	if settings["path"] != "notes/ai-memory.md" || settings["maxChars"] != float64(4000) {
		t.Fatalf("updated settings = %#v", settings)
	}

	status, _ = doJSON(t, handler, http.MethodPut, "/api/memory", `{"path":"../outside.md"}`)
	if status != http.StatusBadRequest {
		t.Fatalf("path traversal status = %d, want 400", status)
	}

	status, env = doJSON(t, handler, http.MethodPut, "/api/memory", `{"enabled":false}`)
	if status != http.StatusOK {
		t.Fatalf("disable memory status = %d", status)
	}
	data = dataOf(t, env)
	if data["settings"].(map[string]any)["enabled"] != false {
		t.Fatalf("enabled not false: %#v", data)
	}
	if data["content"] != "# Notes\n- prefer UTC" {
		t.Fatalf("settings UI should still see saved content: %#v", data["content"])
	}
}
