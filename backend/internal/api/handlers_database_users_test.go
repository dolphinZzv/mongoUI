package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"go.mongodb.org/mongo-driver/bson"

	"mongoui/internal/auth"
	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

func TestNormalizeUserDatabase(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", "admin"},
		{"   ", "admin"},
		{"demo", "demo"},
		{"  reporting  ", "reporting"},
	}
	for _, tc := range cases {
		got, err := normalizeUserDatabase(tc.in)
		if err != nil {
			t.Fatalf("normalizeUserDatabase(%q): %v", tc.in, err)
		}
		if got != tc.want {
			t.Fatalf("normalizeUserDatabase(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
	if _, err := normalizeUserDatabase("bad\x00name"); err == nil {
		t.Fatal("expected an error for a null byte")
	}
}

func TestNormalizeUserRoles(t *testing.T) {
	roles, err := normalizeUserRoles([]databaseUserRole{
		{Role: "readWrite"},
		{Role: " read ", DB: " reporting "},
		{Role: "readWrite"},
		{Role: "readAnyDatabase"},
	}, "demo")
	if err != nil {
		t.Fatal(err)
	}
	want := []bson.D{
		{{Key: "role", Value: "readWrite"}, {Key: "db", Value: "demo"}},
		{{Key: "role", Value: "read"}, {Key: "db", Value: "reporting"}},
		{{Key: "role", Value: "readAnyDatabase"}, {Key: "db", Value: "admin"}},
	}
	if len(roles) != len(want) {
		t.Fatalf("got %d roles, want %d: %#v", len(roles), len(want), roles)
	}
	for i := range want {
		if len(roles[i]) != len(want[i]) {
			t.Fatalf("role %d = %#v, want %#v", i, roles[i], want[i])
		}
		for j := range want[i] {
			if roles[i][j] != want[i][j] {
				t.Fatalf("role %d = %#v, want %#v", i, roles[i], want[i])
			}
		}
	}

	if _, err := normalizeUserRoles([]databaseUserRole{{Role: "  "}}, "demo"); err == nil {
		t.Fatal("expected an error for an empty role")
	}
}

func TestDatabaseUserManagementRequiresAdmin(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "prod", URI: "mongodb://127.0.0.1:27017"})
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
	if _, err := manager.CreatePasswordUser("alice", auth.RoleReadWrite, "alice password"); err != nil {
		t.Fatal(err)
	}
	handler := New(store, mongoclient.NewManager(), true, "test", nil, manager).Router(nil)
	cookie := loginCookie(t, handler, "alice", "alice password")

	path := fmt.Sprintf("/api/connections/%s/database-users", conn.ID)
	for _, tc := range []struct {
		method string
		body   string
	}{
		{http.MethodGet, ""},
		{http.MethodPost, `{"user":"x","password":"y","database":"admin","roles":[]}`},
	} {
		req := httptest.NewRequest(tc.method, path, strings.NewReader(tc.body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s %s = %d, want 403: %s", tc.method, path, rec.Code, rec.Body.String())
		}
	}
}

func TestDatabaseUserManagementRejectsReadOnlyConnection(t *testing.T) {
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := store.Add(config.Connection{Name: "ro", URI: "mongodb://127.0.0.1:27017", ReadOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	handler := New(store, mongoclient.NewManager(), true, "test", nil, nil).Router(nil)

	path := fmt.Sprintf("/api/connections/%s/database-users", conn.ID)
	req := httptest.NewRequest(http.MethodPost, path,
		strings.NewReader(`{"user":"x","password":"y","database":"admin","roles":[]}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("create on read-only connection = %d, want 403: %s", rec.Code, rec.Body.String())
	}
}
