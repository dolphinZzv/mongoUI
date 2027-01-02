package api

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"mongoui/internal/auth"
	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

func newDashboardsTestAPI(t *testing.T) *API {
	t.Helper()
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	return New(store, mongoclient.NewManager(), true, "test", nil, nil)
}

func TestDashboardsRoundTrip(t *testing.T) {
	api := newDashboardsTestAPI(t)
	handler := api.Router(nil)

	status, env := doJSON(t, handler, http.MethodGet, "/api/dashboards", "")
	if status != http.StatusOK {
		t.Fatalf("get dashboards = %d: %#v", status, env)
	}
	data := dataOf(t, env)
	if data["version"].(float64) != 0 {
		t.Fatalf("initial version = %v", data["version"])
	}
	if len(data["dashboards"].([]any)) != 0 {
		t.Fatalf("initial dashboards = %#v", data["dashboards"])
	}

	body := `{"version":0,"dashboards":[{"id":"main","name":"Main","order":["a"],"spans":{"a":2},"rowSpans":{"a":3},"hidden":["b"],"filter":"{}","columns":4,"range":60,"refresh":30}]}`
	status, env = doJSON(t, handler, http.MethodPut, "/api/dashboards", body)
	if status != http.StatusOK {
		t.Fatalf("put dashboards = %d: %#v", status, env)
	}
	data = dataOf(t, env)
	if data["version"].(float64) != 1 {
		t.Fatalf("saved version = %v", data["version"])
	}
	saved := data["dashboards"].([]any)[0].(map[string]any)
	if saved["id"] != "main" || saved["name"] != "Main" || saved["columns"].(float64) != 4 || saved["rowSpans"].(map[string]any)["a"].(float64) != 3 {
		t.Fatalf("saved dashboard = %#v", saved)
	}
	if saved["updatedAt"] == "" {
		t.Fatalf("missing updatedAt: %#v", saved)
	}

	// A stale version is rejected.
	status, _ = doJSON(t, handler, http.MethodPut, "/api/dashboards", body)
	if status != http.StatusConflict {
		t.Fatalf("stale put = %d, want 409", status)
	}
}

func TestDashboardsValidation(t *testing.T) {
	handler := newDashboardsTestAPI(t).Router(nil)
	cases := []string{
		`{"dashboards":[{"id":"a","name":""}]}`,
		`{"dashboards":[{"id":"a","name":"A"},{"id":"a","name":"B"}]}`,
		`{"dashboards":[{"id":"a","name":"A","spans":{"x":7}}]}`,
		`{"dashboards":[{"id":"a","name":"A","rowSpans":{"x":0}}]}`,
		`{"dashboards":[{"id":"a","name":"A","columns":7}]}`,
		`{"dashboards":[{"id":"a","name":"A","refresh":15}]}`,
		`{"dashboards":[{"id":"a","name":"A","range":-1}]}`,
	}
	for _, body := range cases {
		status, env := doJSON(t, handler, http.MethodPut, "/api/dashboards", body)
		if status != http.StatusBadRequest {
			t.Fatalf("body %s = %d %#v, want 400", body, status, env)
		}
	}
}

func TestDashboardsRequireWrite(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	manager, err := auth.New(t.TempDir(), nil, []byte("test-master-key"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.SetupWithPassword("admin", "admin password"); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.CreatePasswordUser("viewer", auth.RoleReadOnly, "viewer password"); err != nil {
		t.Fatal(err)
	}
	handler := New(store, mongoclient.NewManager(), true, "test", nil, manager).Router(nil)
	cookie := loginCookie(t, handler, "viewer", "viewer password")

	// Read-only accounts can read the shared dashboard list.
	req := httptest.NewRequest(http.MethodGet, "/api/dashboards", nil)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("read dashboards = %d: %s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPut, "/api/dashboards",
		strings.NewReader(`{"dashboards":[{"id":"a","name":"A"}]}`))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("read-only write = %d, want 403: %s", rec.Code, rec.Body.String())
	}
}
