package api

import (
	"fmt"
	"net/http"
	"testing"
	"time"
)

func TestIntegrationDatabaseUsers(t *testing.T) {
	handler, db := integrationAPI(t)
	base := "/api/connections"
	_, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	connID := env["data"].([]any)[0].(map[string]any)["id"].(string)
	usersPath := fmt.Sprintf("%s/%s/database-users", base, connID)
	user := fmt.Sprintf("mongoui_user_%d", time.Now().UnixNano())

	deleteUser := func() {
		doJSON(t, handler, http.MethodDelete,
			fmt.Sprintf("%s/%s?db=%s", usersPath, user, db), "")
	}
	t.Cleanup(deleteUser)

	create := fmt.Sprintf(`{"user":%q,"password":"initial-password","database":%q,"roles":[{"role":"readWrite","db":%q}]}`, user, db, db)
	status, env := doJSON(t, handler, http.MethodPost, usersPath, create)
	if status != http.StatusOK {
		t.Fatalf("create user: status %d body %#v", status, env)
	}

	// Scoped listing finds the new user.
	status, env = doJSON(t, handler, http.MethodGet, usersPath+"?db="+db, "")
	if status != http.StatusOK {
		t.Fatalf("list scoped users: status %d body %#v", status, env)
	}
	users := dataOf(t, env)["users"].([]any)
	if !containsDatabaseUser(users, user, db) {
		t.Fatalf("scoped list is missing %s: %#v", user, users)
	}

	// Unscoped listing exercises usersInfo.forAllDBs.
	status, env = doJSON(t, handler, http.MethodGet, usersPath, "")
	if status != http.StatusOK {
		t.Fatalf("list all users: status %d body %#v", status, env)
	}
	users = dataOf(t, env)["users"].([]any)
	if !containsDatabaseUser(users, user, db) {
		t.Fatalf("global list is missing %s: %#v", user, users)
	}

	update := fmt.Sprintf(`{"database":%q,"roles":[{"role":"read","db":%q}],"password":"updated-password"}`, db, db)
	status, env = doJSON(t, handler, http.MethodPatch, usersPath+"/"+user, update)
	if status != http.StatusOK {
		t.Fatalf("update user: status %d body %#v", status, env)
	}

	status, env = doJSON(t, handler, http.MethodDelete, usersPath+"/"+user+"?db="+db, "")
	if status != http.StatusOK {
		t.Fatalf("drop user: status %d body %#v", status, env)
	}

	status, env = doJSON(t, handler, http.MethodGet, usersPath+"?db="+db, "")
	if status != http.StatusOK {
		t.Fatalf("list after drop: status %d body %#v", status, env)
	}
	users = dataOf(t, env)["users"].([]any)
	if containsDatabaseUser(users, user, db) {
		t.Fatalf("dropped user %s is still listed: %#v", user, users)
	}
}

func containsDatabaseUser(users []any, name, database string) bool {
	for _, raw := range users {
		entry, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		if entry["user"] == name && entry["db"] == database {
			return true
		}
	}
	return false
}
