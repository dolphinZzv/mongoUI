package mongoscript

import (
	"strings"
	"testing"
)

// FuzzParse verifies that arbitrary input either fails cleanly or produces a
// statement tree that can be summarized and write-classified without panics.
func FuzzParse(f *testing.F) {
	seeds := []string{
		`db.users.find({ a: 1 }).sort({ a: -1 }).limit(10)`,
		`const x = 1; if (x) { db.users.insertOne({ a: x }) }`,
		`for (const doc of db.users.find({})) { print(doc.name) }`,
		`db.users.aggregate([{ $match: { a: 1 } }, { $out: "copy" }])`,
		`db.users.findOneAndUpdate({ _id: 1 }, { $set: { n: 2 } }, { returnDocument: "after" })`,
		`function nope() {}`,
		`while (i < 3) { i += 1 }`,
		`db.users.find({`,
		`'use strict'\nlet a = [1, 2, {"x": /re/i}]`,
	}
	for _, seed := range seeds {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, input string) {
		stmts, err := Parse(input)
		if err != nil {
			return
		}
		// Parsed trees must be safe to summarize and classify repeatedly.
		firstSummary := Summary(stmts)
		if Summary(stmts) != firstSummary {
			t.Fatalf("Summary is not deterministic for %q", input)
		}
		firstWrite := IsWrite(stmts)
		if IsWrite(stmts) != firstWrite {
			t.Fatalf("IsWrite is not deterministic for %q", input)
		}
	})
}

// FuzzMethodRegistry ensures registry lookups and generated docs never panic
// for arbitrary method names.
func FuzzMethodRegistry(f *testing.F) {
	for _, seed := range []string{"find", "insertOne", "aggregate", "mapReduce", "", "a.b", "dropDatabase"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, name string) {
		_ = lookupMethod(ReceiverDatabase, name)
		_ = lookupMethod(ReceiverCollection, name)
		_ = lookupMethod(ReceiverCursor, name)
		_ = methodWritesByMetadata(name)
		if strings.ContainsRune(name, '\n') {
			t.Skip()
		}
	})
}
