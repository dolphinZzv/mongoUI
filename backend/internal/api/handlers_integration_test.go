package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

// Integration tests run only when MONGOUI_TEST_MONGO_URI points at a MongoDB
// instance, e.g.
//
//	MONGOUI_TEST_MONGO_URI=mongodb://127.0.0.1:27017 go test ./internal/api/
func integrationAPI(t *testing.T) (http.Handler, string) {
	t.Helper()
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	conn, err := store.Add(config.Connection{Name: "it", URI: uri})
	if err != nil {
		t.Fatalf("add connection: %v", err)
	}
	mgr := mongoclient.NewManager()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := mgr.Connect(ctx, conn.ID, uri, nil); err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(mgr.CloseAll)

	db := fmt.Sprintf("mongoui_it_%d", time.Now().UnixNano())
	api := New(store, mgr, true, "test", nil, nil)
	t.Cleanup(func() {
		client, err := mgr.Get(conn.ID)
		if err != nil {
			return
		}
		_ = client.Database(db).Drop(context.Background())
	})
	return api.Router(nil), db
}

func doJSON(t *testing.T, handler http.Handler, method, path, body string) (int, map[string]any) {
	t.Helper()
	var reader *strings.Reader
	if body == "" {
		reader = strings.NewReader("")
	} else {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	var envelope map[string]any
	if rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatalf("%s %s: decode response %q: %v", method, path, rec.Body.String(), err)
		}
	}
	return rec.Code, envelope
}

func dataOf(t *testing.T, envelope map[string]any) map[string]any {
	t.Helper()
	raw, ok := envelope["data"].(map[string]any)
	if !ok {
		t.Fatalf("response has no data object: %#v", envelope)
	}
	return raw
}

func doDownload(t *testing.T, handler http.Handler, method, path, body string) (int, []byte, http.Header) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes(), rec.Header()
}

func TestIntegrationDataOperations(t *testing.T) {
	handler, db := integrationAPI(t)
	base := "/api/connections"
	status, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	if status != http.StatusOK {
		t.Fatalf("list connections: status %d", status)
	}
	list, ok := env["data"].([]any)
	if !ok || len(list) == 0 {
		t.Fatalf("expected at least one connection, got %#v", env)
	}
	connID := list[0].(map[string]any)["id"].(string)

	collPath := func(col string) string {
		return fmt.Sprintf("%s/%s/databases/%s/collections/%s", base, connID, db, col)
	}

	// Seed documents.
	seed := `{"documents":[
		{"name":"Alice","age":30,"active":true,"tags":["a","b"]},
		{"name":"Bob","age":25,"active":false,"tags":["b"]},
		{"name":"Carol","age":40,"active":true}
	]}`
	status, _ = doJSON(t, handler, http.MethodPost, collPath("people")+"/insert", seed)
	if status != http.StatusOK {
		t.Fatalf("insert: status %d", status)
	}

	// Add a secondary index so the copy can be checked to recreate it.
	status, env = doJSON(t, handler, http.MethodPost, collPath("people")+"/indexes",
		`{"keys":{"name":1},"options":{"name":"name_1"}}`)
	if status != http.StatusOK {
		t.Fatalf("create index: status %d body %#v", status, env)
	}

	// Export JSON is a direct streaming download.
	status, raw, headers := doDownload(t, handler, http.MethodPost, collPath("people")+"/export",
		`{"format":"json","filter":{"active":true}}`)
	if status != http.StatusOK {
		t.Fatalf("export json: status %d body %s", status, raw)
	}
	var exported []map[string]any
	if err := json.Unmarshal(raw, &exported); err != nil {
		t.Fatalf("export json decode %q: %v", raw, err)
	}
	if len(exported) != 2 {
		t.Fatalf("export json count = %d, want 2", len(exported))
	}
	if !strings.Contains(string(raw), "Alice") {
		t.Fatalf("export json missing Alice: %s", raw)
	}
	if disposition := headers.Get("Content-Disposition"); !strings.Contains(disposition, ".json") {
		t.Fatalf("unexpected content disposition: %q", disposition)
	}

	// Export CSV.
	status, raw, headers = doDownload(t, handler, http.MethodPost, collPath("people")+"/export", `{"format":"csv"}`)
	if status != http.StatusOK {
		t.Fatalf("export csv: status %d body %s", status, raw)
	}
	if got := headers.Get("X-Mongoui-Export-Count"); got != "3" {
		t.Fatalf("csv export count header = %q, want 3", got)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if !strings.Contains(lines[0], "name") || !strings.Contains(lines[0], "age") {
		t.Fatalf("unexpected csv header: %q", lines[0])
	}
	if len(lines) != 4 {
		t.Fatalf("expected header + 3 rows, got %d lines: %q", len(lines), raw)
	}

	// Import JSON (array).
	status, env = doJSON(t, handler, http.MethodPost, collPath("imported")+"/import",
		`{"format":"json","content":"[{\"name\":\"Dave\"},{\"name\":\"Erin\"}]"}`)
	if status != http.StatusOK {
		t.Fatalf("import json: status %d body %#v", status, env)
	}
	if got := dataOf(t, env)["insertedCount"].(float64); got != 2 {
		t.Fatalf("import json insertedCount = %v, want 2", got)
	}

	// Import CSV.
	status, env = doJSON(t, handler, http.MethodPost, collPath("imported_csv")+"/import",
		`{"format":"csv","content":"name,age,active\nFrank,33,true\n"}`)
	if status != http.StatusOK {
		t.Fatalf("import csv: status %d body %#v", status, env)
	}
	if got := dataOf(t, env)["insertedCount"].(float64); got != 1 {
		t.Fatalf("import csv insertedCount = %v, want 1", got)
	}

	// Copy the collection (with indexes) into another collection.
	status, env = doJSON(t, handler, http.MethodPost, collPath("people")+"/copy",
		fmt.Sprintf(`{"targetDatabase":%q,"targetCollection":"people_copy","dropTarget":true,"copyIndexes":true}`, db))
	if status != http.StatusOK {
		t.Fatalf("copy: status %d body %#v", status, env)
	}
	copied := dataOf(t, env)
	if copied["copied"].(float64) != 3 {
		t.Fatalf("copied = %v, want 3", copied["copied"])
	}
	if copied["indexesCopied"].(float64) != 1 {
		t.Fatalf("indexesCopied = %v, want 1", copied["indexesCopied"])
	}
	verification, ok := copied["verification"].(map[string]any)
	if !ok || verification["ok"] != true || verification["countMatch"] != true || verification["sampleMatch"] != true {
		t.Fatalf("copy verification = %#v", copied["verification"])
	}
	if verification["sampled"].(float64) != 3 {
		t.Fatalf("verification sample = %v, want 3", verification["sampled"])
	}

	// Explain a find query.
	status, env = doJSON(t, handler, http.MethodPost, collPath("people")+"/explain",
		`{"type":"find","filter":{"age":{"$gt":20}},"verbosity":"executionStats"}`)
	if status != http.StatusOK {
		t.Fatalf("explain: status %d body %#v", status, env)
	}
	plan := dataOf(t, env)
	if _, ok := plan["queryPlanner"]; !ok {
		t.Fatalf("explain result missing queryPlanner: %#v", plan)
	}

	// Explain an aggregation.
	status, env = doJSON(t, handler, http.MethodPost, collPath("people")+"/explain",
		`{"type":"aggregate","pipeline":[{"$match":{"active":true}}],"verbosity":"queryPlanner"}`)
	if status != http.StatusOK {
		t.Fatalf("explain aggregate: status %d body %#v", status, env)
	}

	// Round-trip the copied collection back as an export.
	status, raw, _ = doDownload(t, handler, http.MethodPost, collPath("people_copy")+"/export", `{"format":"json"}`)
	if status != http.StatusOK {
		t.Fatalf("export copy: status %d body %s", status, raw)
	}
	var copiedExport []map[string]any
	if err := json.Unmarshal(raw, &copiedExport); err != nil {
		t.Fatalf("export copy decode: %v", err)
	}
	if len(copiedExport) != 3 {
		t.Fatalf("copied export count = %d, want 3", len(copiedExport))
	}
}

func TestIntegrationReadOnlyImportRejected(t *testing.T) {
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	store, err := config.NewStore(filepath.Join(t.TempDir(), "connections.json"))
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	conn, err := store.Add(config.Connection{Name: "ro", URI: uri, ReadOnly: true})
	if err != nil {
		t.Fatalf("add connection: %v", err)
	}
	mgr := mongoclient.NewManager()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := mgr.Connect(ctx, conn.ID, uri, nil); err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(mgr.CloseAll)
	handler := New(store, mgr, true, "test", nil, nil).Router(nil)

	path := fmt.Sprintf("/api/connections/%s/databases/mongoui_it_ro/collections/c/import", conn.ID)
	status, _ := doJSON(t, handler, http.MethodPost, path, `{"format":"json","content":"[{\"a\":1}]"}`)
	if status != http.StatusForbidden {
		t.Fatalf("import on read-only connection: status %d, want 403", status)
	}
}

func TestIntegrationIndexEditor(t *testing.T) {
	handler, db := integrationAPI(t)
	base := "/api/connections"
	_, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	connID := env["data"].([]any)[0].(map[string]any)["id"].(string)
	idxPath := fmt.Sprintf("%s/%s/databases/%s/collections/idx/indexes", base, connID, db)

	// Create a unique index and a TTL index.
	status, env := doJSON(t, handler, http.MethodPost, idxPath,
		`{"keys":{"email":1},"options":{"name":"email_1","unique":true}}`)
	if status != http.StatusOK {
		t.Fatalf("create unique index: status %d body %#v", status, env)
	}
	status, env = doJSON(t, handler, http.MethodPost, idxPath,
		`{"keys":{"createdAt":1},"options":{"name":"ttl_1","expireAfterSeconds":3600}}`)
	if status != http.StatusOK {
		t.Fatalf("create ttl index: status %d body %#v", status, env)
	}

	find := func() map[string]any {
		t.Helper()
		status, env := doJSON(t, handler, http.MethodGet, idxPath, "")
		if status != http.StatusOK {
			t.Fatalf("list indexes: status %d body %#v", status, env)
		}
		for _, item := range env["data"].([]any) {
			index := item.(map[string]any)
			if index["name"] == "email_1" || index["name"] == "ttl_1" {
				return index
			}
		}
		return nil
	}

	// Hide the unique index in place.
	status, env = doJSON(t, handler, http.MethodPatch, idxPath+"/email_1", `{"hidden":true}`)
	if status != http.StatusOK {
		t.Fatalf("hide index: status %d body %#v", status, env)
	}
	if got := find(); got == nil || got["name"] != "email_1" || got["hidden"] != true {
		t.Fatalf("email_1 not hidden: %#v", got)
	}

	// Update the TTL in place.
	status, env = doJSON(t, handler, http.MethodPatch, idxPath+"/ttl_1", `{"expireAfterSeconds":60}`)
	if status != http.StatusOK {
		t.Fatalf("update ttl: status %d body %#v", status, env)
	}
	// The list is a flat slice; scan again for the TTL index.
	_, env = doJSON(t, handler, http.MethodGet, idxPath, "")
	for _, item := range env["data"].([]any) {
		index := item.(map[string]any)
		if index["name"] == "ttl_1" {
			if index["expireAfterSeconds"].(float64) != 60 {
				t.Fatalf("ttl not updated: %#v", index)
			}
		}
	}

	// An update without any field is rejected.
	status, _ = doJSON(t, handler, http.MethodPatch, idxPath+"/email_1", `{}`)
	if status != http.StatusBadRequest {
		t.Fatalf("empty update: status %d, want 400", status)
	}

	// Drop the unique index.
	status, env = doJSON(t, handler, http.MethodDelete, idxPath+"/email_1", "")
	if status != http.StatusOK {
		t.Fatalf("drop index: status %d body %#v", status, env)
	}
}

func TestIntegrationScript(t *testing.T) {
	handler, db := integrationAPI(t)
	base := "/api/connections"
	status, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	if status != http.StatusOK {
		t.Fatalf("list connections: status %d", status)
	}
	connID := env["data"].([]any)[0].(map[string]any)["id"].(string)
	scriptPath := fmt.Sprintf("%s/%s/databases/%s/script", base, connID, db)

	// Insert then read back through a single script.
	script := fmt.Sprintf(`
db.getCollection("scripts").insertMany([
  { name: "Alice", age: 30, active: true },
  { name: "Bob", age: 25, active: false },
  { name: "Carol", age: 40, active: true }
])
db.getCollection("scripts").find({ active: true }).sort({ age: -1 }).limit(10)
db.getCollection("scripts").countDocuments({ age: { $gte: 30 } })
db.getCollection("scripts").distinct("active")
`)
	body, _ := json.Marshal(map[string]any{"script": script})
	status, env = doJSON(t, handler, http.MethodPost, scriptPath, string(body))
	if status != http.StatusOK {
		t.Fatalf("script: status %d body %#v", status, env)
	}
	data := dataOf(t, env)
	if data["wrote"] != true {
		t.Fatalf("expected wrote=true, got %#v", data["wrote"])
	}
	results, ok := data["results"].([]any)
	if !ok || len(results) != 4 {
		t.Fatalf("expected 4 results, got %#v", data["results"])
	}
	insert := results[0].(map[string]any)
	if insert["ok"] != true || insert["kind"] != "write" {
		t.Fatalf("insert result = %#v", insert)
	}
	find := results[1].(map[string]any)
	if find["kind"] != "documents" || int(find["count"].(float64)) != 2 {
		t.Fatalf("find result = %#v", find)
	}
	docs := find["documents"].([]any)
	first := docs[0].(map[string]any)
	if first["name"] != "Carol" {
		t.Fatalf("expected Carol first (sorted by age desc), got %#v", first)
	}
	count := results[2].(map[string]any)
	if count["kind"] != "value" || int(count["value"].(float64)) != 2 {
		t.Fatalf("count result = %#v", count)
	}
	distinct := results[3].(map[string]any)
	if distinct["kind"] != "value" || len(distinct["value"].([]any)) != 2 {
		t.Fatalf("distinct result = %#v", distinct)
	}

	// A syntax error is a 400.
	status, _ = doJSON(t, handler, http.MethodPost, scriptPath, `{"script":"db.users.find({ status: })"}`)
	if status != http.StatusBadRequest {
		t.Fatalf("bad script: status %d, want 400", status)
	}

	// A read-only script does not set wrote.
	status, env = doJSON(t, handler, http.MethodPost, scriptPath, `{"script":"db.getCollection(\"scripts\").find({})"}`)
	if status != http.StatusOK {
		t.Fatalf("read script: status %d body %#v", status, env)
	}
	if dataOf(t, env)["wrote"] != false {
		t.Fatalf("expected wrote=false for read-only script")
	}
}

func TestIntegrationFindTotalAndCursorPagination(t *testing.T) {
	handler, db := integrationAPI(t)
	base := "/api/connections"
	status, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	if status != http.StatusOK {
		t.Fatalf("list connections: status %d", status)
	}
	connID := env["data"].([]any)[0].(map[string]any)["id"].(string)
	collPath := fmt.Sprintf("%s/%s/databases/%s/collections/paged/find", base, connID, db)

	status, _ = doJSON(t, handler, http.MethodPost,
		fmt.Sprintf("%s/%s/databases/%s/collections/paged/insert", base, connID, db),
		`{"documents":[
			{"_id":1,"name":"a"},
			{"_id":2,"name":"b"},
			{"_id":3,"name":"c"},
			{"_id":4,"name":"d"},
			{"_id":5,"name":"e"}
		]}`)
	if status != http.StatusOK {
		t.Fatalf("insert: status %d", status)
	}

	find := func(body string) map[string]any {
		t.Helper()
		status, env := doJSON(t, handler, http.MethodPost, collPath, body)
		if status != http.StatusOK {
			t.Fatalf("find %s: status %d body %#v", body, status, env)
		}
		return dataOf(t, env)
	}
	ids := func(data map[string]any) []int {
		t.Helper()
		raw, ok := data["documents"].([]any)
		if !ok {
			t.Fatalf("documents is not an array: %#v", data)
		}
		result := make([]int, 0, len(raw))
		for _, item := range raw {
			result = append(result, int(item.(map[string]any)["_id"].(float64)))
		}
		return result
	}

	first := find(`{"sort":{"_id":1},"limit":2,"includeTotal":false}`)
	if got := ids(first); !reflect.DeepEqual(got, []int{1, 2}) {
		t.Fatalf("first page = %v, want [1 2]", got)
	}
	if first["hasMore"] != true {
		t.Fatalf("first page hasMore = %#v, want true", first["hasMore"])
	}
	if _, found := first["total"]; found {
		t.Fatalf("includeTotal=false must omit total: %#v", first)
	}

	next, err := json.Marshal(first["nextCursor"])
	if err != nil {
		t.Fatalf("marshal next cursor: %v", err)
	}
	second := find(fmt.Sprintf(`{"sort":{"_id":1},"limit":2,"includeTotal":false,"after":%s}`, next))
	if got := ids(second); !reflect.DeepEqual(got, []int{3, 4}) {
		t.Fatalf("second page = %v, want [3 4]", got)
	}
	if second["hasMore"] != true {
		t.Fatalf("second page hasMore = %#v, want true", second["hasMore"])
	}

	prev, err := json.Marshal(second["prevCursor"])
	if err != nil {
		t.Fatalf("marshal prev cursor: %v", err)
	}
	back := find(fmt.Sprintf(`{"sort":{"_id":1},"limit":2,"includeTotal":false,"before":%s}`, prev))
	if got := ids(back); !reflect.DeepEqual(got, []int{1, 2}) {
		t.Fatalf("previous page = %v, want [1 2]", got)
	}

	withTotal := find(`{"sort":{"_id":1},"limit":2}`)
	if withTotal["total"] != float64(5) {
		t.Fatalf("total = %#v, want 5", withTotal["total"])
	}
	if withTotal["totalEstimated"] != true {
		t.Fatalf("empty filter should use estimated count: %#v", withTotal)
	}

	filtered := find(`{"filter":{"name":"e"},"sort":{"_id":1},"limit":2}`)
	if filtered["total"] != float64(1) {
		t.Fatalf("filtered total = %#v, want 1", filtered["total"])
	}
	if filtered["totalEstimated"] != false {
		t.Fatalf("filtered count must not be estimated: %#v", filtered)
	}
}

func TestIntegrationListDatabasesSizesOptIn(t *testing.T) {
	handler, db := integrationAPI(t)
	base := "/api/connections"
	status, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	if status != http.StatusOK {
		t.Fatalf("list connections: status %d", status)
	}
	connID := env["data"].([]any)[0].(map[string]any)["id"].(string)

	status, _ = doJSON(t, handler, http.MethodPost,
		fmt.Sprintf("%s/%s/databases/%s/collections/sized/insert", base, connID, db),
		`{"documents":[{"value":"sized"}]}`)
	if status != http.StatusOK {
		t.Fatalf("insert: status %d", status)
	}

	status, env = doJSON(t, handler, http.MethodGet, base+"/"+connID+"/databases", "")
	if status != http.StatusOK {
		t.Fatalf("list databases (names): status %d", status)
	}
	names := dataOf(t, env)
	if names["totalSize"] != float64(0) {
		t.Fatalf("name-only list should omit sizes, totalSize = %#v", names["totalSize"])
	}
	found := false
	for _, item := range names["databases"].([]any) {
		if item.(map[string]any)["name"] == db {
			found = true
		}
	}
	if !found {
		t.Fatalf("database %s missing from name-only list", db)
	}

	status, env = doJSON(t, handler, http.MethodGet, base+"/"+connID+"/databases?sizes=1", "")
	if status != http.StatusOK {
		t.Fatalf("list databases (sizes): status %d", status)
	}
	sized := dataOf(t, env)
	if total, _ := sized["totalSize"].(float64); total <= 0 {
		t.Fatalf("sizes=1 should report totalSize > 0, got %#v", sized["totalSize"])
	}
}
