package mongoscript

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"go.mongodb.org/mongo-driver/bson"
)

func runScript(t *testing.T, script string) ([]Result, []string) {
	t.Helper()
	stmts, err := Parse(script)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	runner := &Runner{DefaultLimit: 10, MaxLimit: 100, MaxSteps: 1000}
	results := runner.Run(context.Background(), stmts)
	return results, runner.Stdout
}

func TestReadOnlyRuntimeRejectsWriteMethods(t *testing.T) {
	rt := &runtime{
		ctx:      context.Background(),
		runner:   &Runner{ReadOnly: true},
		maxSteps: 100,
	}
	if _, err := rt.callMethod(nil, "insertOne", nil); err == nil {
		t.Fatal("expected read-only runtime to reject insertOne")
	}
	if _, err := rt.callMethod(nil, "aggregate", []any{bson.A{bson.D{{Key: "$match", Value: bson.D{{Key: "a", Value: 1}}}}}}); err != nil && strings.Contains(err.Error(), "read-only") {
		t.Fatalf("plain read aggregate was rejected: %v", err)
	}
	if _, err := rt.callMethod(nil, "aggregate", []any{bson.A{bson.D{{Key: "$out", Value: "copy"}}}}); err == nil {
		t.Fatal("expected read-only runtime to reject aggregate $out")
	}
}

func TestInterpreterVariablesControlFlowAndPrint(t *testing.T) {
	results, stdout := runScript(t, `
const a = 2
let b = 3
if (a < b) {
  print("ok", a + b)
} else {
  print("no")
}
for (const x of [1, 2, 3]) {
  if (x === 2) continue
  print("item", x)
}
let total = 0
let i = 0
while (i < 4) {
  i += 1
  if (i === 3) break
  total += i
}
print("total", total)
let sum = 0
for (let i = 0; i < 4; i++) {
  sum += i
}
print("sum", sum)
`)
	for _, res := range results {
		if !res.OK {
			t.Fatalf("statement failed: %+v", res)
		}
	}
	want := []string{"ok 5", "item 1", "item 3", "total 3", "sum 6"}
	if !reflect.DeepEqual(stdout, want) {
		t.Fatalf("stdout = %#v, want %#v", stdout, want)
	}
}

func TestInterpreterExpressionsObjectsArraysAndBuiltins(t *testing.T) {
	_, stdout := runScript(t, `
const doc = { name: "Alice", tags: ["a", "b"], nested: { count: 2 } }
print(doc.name)
print(doc.tags.length)
print(doc.tags[1])
print(doc.nested.count * 3)
print("x" + 1, 10 / 4, 7 % 4)
const parsed = parseInt("42")
const num = Number("3.5")
print(parsed + num)
print(JSON.stringify({ ok: true }))
print(Math.max(1, 5, 3))
print(Math.round(2.6))
const mid = ObjectId("507f1f77bcf86cd799439011")
print(mid)
const when = ISODate("2024-01-02T03:04:05Z")
print(when)
const re = RegExp("^a", "i")
print(re)
`)
	want := []string{
		"Alice", "2", "b", "6", "x1 2.5 3", "45.5",
		`{"ok":true}`, "5", "3", "507f1f77bcf86cd799439011",
		"2024-01-02T03:04:05Z", "/^a/i",
	}
	if len(stdout) != len(want) {
		t.Fatalf("stdout = %#v (len %d), want %d lines", stdout, len(stdout), len(want))
	}
	for i := range want {
		if stdout[i] != want[i] {
			t.Fatalf("stdout[%d] = %q, want %q (all: %#v)", i, stdout[i], want[i], stdout)
		}
	}
}

func TestInterpreterStepLimitAndParseErrors(t *testing.T) {
	stmts, err := Parse(`while (true) { }`)
	if err != nil {
		t.Fatal(err)
	}
	runner := &Runner{MaxSteps: 20}
	results := runner.Run(context.Background(), stmts)
	if len(results) != 1 || results[0].OK || !strings.Contains(results[0].Error, "maximum execution steps") {
		t.Fatalf("step limit results = %#v", results)
	}
	if _, err := Parse("db.users.find({\n  a: 1,\n  b: }"); err == nil || !strings.Contains(err.Error(), "line 3") {
		t.Fatalf("expected line 3 syntax error, got %v", err)
	}
}
