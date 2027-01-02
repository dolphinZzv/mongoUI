package mongoscript

import (
	"strings"
	"testing"
)

func parseOne(t *testing.T, src string) Statement {
	t.Helper()
	stmts, err := Parse(src)
	if err != nil {
		t.Fatalf("parse %q: %v", src, err)
	}
	if len(stmts) != 1 {
		t.Fatalf("parse %q: got %d statements", src, len(stmts))
	}
	return stmts[0]
}

func TestParseLegacyChainShape(t *testing.T) {
	stmt := parseOne(t, `db.users.find({ status: "active", age: { $gte: 18 } }).sort({ age: -1 }).limit(20)`)
	exprStmt, ok := stmt.(*ExprStatement)
	if !ok {
		t.Fatalf("statement = %T", stmt)
	}
	// Walk the call chain: limit(sort(find(db.users, ...), ...), 20)
	limitCall, ok := exprStmt.Expr.(*CallExpr)
	if !ok {
		t.Fatalf("expr = %T", exprStmt.Expr)
	}
	sortCall, ok := limitCall.Callee.(*MemberExpr)
	if !ok || sortCall.Property != "limit" {
		t.Fatalf("expected limit call, got %#v", limitCall.Callee)
	}
	inner := sortCall.Object.(*CallExpr)
	innerMember := inner.Callee.(*MemberExpr)
	if innerMember.Property != "sort" {
		t.Fatalf("expected sort call, got %q", innerMember.Property)
	}
	findCall := innerMember.Object.(*CallExpr)
	findMember := findCall.Callee.(*MemberExpr)
	if findMember.Property != "find" {
		t.Fatalf("expected find call, got %q", findMember.Property)
	}
	if _, ok := findMember.Object.(*MemberExpr); !ok {
		t.Fatalf("expected db.users member chain, got %T", findMember.Object)
	}
}

func TestParseValuesAndConstructors(t *testing.T) {
	stmt := parseOne(t, `db.users.insertOne({ _id: ObjectId("507f1f77bcf86cd799439011"), at: ISODate("2024-01-02T03:04:05Z"), n: NumberLong("9007199254740993"), p: NumberDecimal("1.50"), tags: ["a", "b"], ok: true, missing: null })`)
	call := stmt.(*ExprStatement).Expr.(*CallExpr)
	if len(call.Args) != 1 {
		t.Fatalf("args = %d", len(call.Args))
	}
	obj, ok := call.Args[0].(*ObjectExpr)
	if !ok || len(obj.Entries) != 7 {
		t.Fatalf("object = %#v", call.Args[0])
	}
}

func TestParseControlFlowAndVariables(t *testing.T) {
	src := `
const active = true
let count = 0
if (active) {
  count = count + 1
} else {
  count = 0
}
for (const doc of db.users.find({})) {
  print(doc.name)
  break
}
let i = 0
while (i < 3) {
  i += 1
}
`
	stmts, err := Parse(src)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(stmts) != 6 {
		t.Fatalf("statements = %d, want 6", len(stmts))
	}
	if _, ok := stmts[0].(*VarStatement); !ok {
		t.Fatalf("stmt0 = %T", stmts[0])
	}
	if _, ok := stmts[2].(*IfStatement); !ok {
		t.Fatalf("stmt2 = %T", stmts[2])
	}
	if _, ok := stmts[3].(*ForOfStatement); !ok {
		t.Fatalf("stmt3 = %T", stmts[3])
	}
}

func TestParseErrorsHaveLineColumn(t *testing.T) {
	cases := []string{
		"const x = 1\nlet y =",
		"db.users.find({ status: foo + })",
		"db.users.find({",
		"function x() {}",
	}
	for _, input := range cases {
		_, err := Parse(input)
		if err == nil {
			t.Fatalf("expected error for %q", input)
		}
		if !strings.Contains(err.Error(), "line") || !strings.Contains(err.Error(), "column") && !strings.Contains(err.Error(), "script syntax error") {
			t.Fatalf("error for %q lacks location: %v", input, err)
		}
	}
}

func TestIsWriteWalksControlFlow(t *testing.T) {
	writes := []string{
		`db.users.insertOne({ a: 1 })`,
		`const write = db.users.insertOne; write({ a: 1 })`,
		`let write = db.users.deleteMany; write({})`,
		`db.users.deleteMany({})`,
		`db.users.updateOne({ a: 1 }, { $set: { b: 2 } })`,
		`db.users.aggregate([{ $match: {} }, { $out: "copy" }])`,
		`db.users.createIndex({ email: 1 })`,
		`db.dropDatabase()`,
		`if (true) { db.users.insertMany([{ a: 1 }]) }`,
		`for (const x of [1, 2]) { db.users.deleteOne({ value: x }) }`,
		`db.runCommand({ ping: 1 })`,
	}
	for _, input := range writes {
		stmts, err := Parse(input)
		if err != nil {
			t.Fatalf("parse %q: %v", input, err)
		}
		if !IsWrite(stmts) {
			t.Errorf("expected %q to be a write", input)
		}
	}
	reads := []string{
		`db.users.find({})`,
		`db.users.aggregate([{ $match: {} }])`,
		`db.users.countDocuments({})`,
		`db.getCollectionNames()`,
		`const docs = db.users.find({})`,
		`for (const doc of db.users.find({})) { print(doc) }`,
	}
	for _, input := range reads {
		stmts, err := Parse(input)
		if err != nil {
			t.Fatalf("parse %q: %v", input, err)
		}
		if IsWrite(stmts) {
			t.Errorf("expected %q to be read-only", input)
		}
	}
}
