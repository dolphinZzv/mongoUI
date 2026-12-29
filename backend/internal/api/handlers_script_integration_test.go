package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
)

func TestIntegrationScriptAdvancedFeatures(t *testing.T) {
	uri := os.Getenv("MONGOUI_TEST_MONGO_URI")
	if uri == "" {
		t.Skip("set MONGOUI_TEST_MONGO_URI to run the MongoDB integration tests")
	}
	handler, db := integrationAPI(t)
	base := "/api/connections"
	status, env := doJSON(t, handler, http.MethodGet, base+"/", "")
	if status != http.StatusOK {
		t.Fatalf("list connections: %d", status)
	}
	connID := env["data"].([]any)[0].(map[string]any)["id"].(string)
	scriptPath := fmt.Sprintf("%s/%s/databases/%s/script", base, connID, db)
	script := `
const coll = db.getCollection("script_advanced")
coll.drop()
coll.insertMany([
  { name: "Alice", age: 30, active: true, email: "a@example.com" },
  { name: "Bob", age: 25, active: false, email: "b@example.com" },
  { name: "Carol", age: 40, active: true, email: "c@example.com" }
])
const active = coll.find({ active: true }).sort({ age: -1 }).limit(10).toArray()
print("active", active.length, active[0].name)
for (const doc of active) { print("doc", doc.name) }
coll.updateOne({ name: "Bob" }, [{ $set: { tag: "updated" } }])
print("tag", coll.findOne({ name: "Bob" }).tag)
const after = coll.findOneAndUpdate({ name: "Bob" }, { $set: { age: 26 } }, { returnDocument: "after" })
print("age", after.age)
coll.createIndexes([{ key: { name: 1 }, name: "name_1" }, { key: { email: 1 }, unique: true }])
print("dropped", coll.dropIndex({ name: 1 }).dropped)
const bulk = coll.bulkWrite([
  { insertOne: { document: { name: "Dave", age: 22, active: true, email: "d@example.com" } } },
  { updateOne: { filter: { name: "Alice" }, update: { $set: { active: false } } } },
  { deleteOne: { filter: { name: "Carol" } } }
])
print("bulk", bulk.insertedCount, bulk.modifiedCount, bulk.deletedCount)
const groups = coll.aggregate([{ $group: { _id: "$active", n: { $sum: 1 } } }]).toArray()
print("groups", groups.length)
print("count", coll.find({ active: true }).count())
const explained = coll.find({ active: true }).explain("executionStats")
print("explain", typeof explained)
const info = db.runCommand({ ping: 1 })
print("ping", info.ok)
`
	body, _ := json.Marshal(map[string]any{"script": script})
	status, env = doJSON(t, handler, http.MethodPost, scriptPath, string(body))
	if status != http.StatusOK {
		t.Fatalf("script status = %d body=%#v", status, env)
	}
	data := dataOf(t, env)
	if data["wrote"] != true {
		t.Fatalf("wrote = %#v", data["wrote"])
	}
	results := data["results"].([]any)
	for i, raw := range results {
		item := raw.(map[string]any)
		if item["ok"] != true {
			t.Fatalf("statement %d failed: %#v", i, item)
		}
	}
	stdout := fmt.Sprint(data["stdout"])
	for _, want := range []string{"active 2 Carol", "doc Carol", "doc Alice", "tag updated", "age 26", "dropped name_1", "bulk 1 1 1", "groups 2", "count 1", "explain object", "ping 1"} {
		if !strings.Contains(stdout, want) {
			t.Fatalf("stdout missing %q: %s", want, stdout)
		}
	}
}
