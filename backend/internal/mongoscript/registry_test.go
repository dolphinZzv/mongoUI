package mongoscript

import (
	"strings"
	"testing"
)

func TestMethodRegistryDrivesDispatchAndDocs(t *testing.T) {
	docs := MethodDocs()
	if len(docs) == 0 {
		t.Fatal("method registry is empty")
	}
	help := Help()
	agentHelp := AgentHelp()
	for _, doc := range docs {
		if doc.Receiver == "" || doc.Name == "" || doc.Summary == "" {
			t.Fatalf("incomplete method doc: %+v", doc)
		}
		if !strings.Contains(help, "`"+doc.Name+"`") {
			t.Errorf("Help() missing method %q", doc.Name)
		}
		if !strings.Contains(agentHelp, doc.Name) {
			t.Errorf("AgentHelp() missing method %q", doc.Name)
		}
		receiver := ReceiverKind(doc.Receiver)
		spec := lookupMethod(receiver, doc.Name)
		if spec == nil || spec.Name != doc.Name || spec.Receiver != receiver {
			t.Errorf("lookupMethod(%s, %s) = %#v", receiver, doc.Name, spec)
			continue
		}
		switch receiver {
		case ReceiverDatabase:
			if spec.dbHandler == nil {
				t.Errorf("%s has no database handler", doc.Name)
			}
		case ReceiverCollection:
			if spec.collHandler == nil {
				t.Errorf("%s has no collection handler", doc.Name)
			}
		case ReceiverCursor:
			if spec.cursorHandler == nil {
				t.Errorf("%s has no cursor handler", doc.Name)
			}
		}
		for _, alias := range doc.Aliases {
			aliasSpec := lookupMethod(receiver, alias)
			if aliasSpec == nil || aliasSpec.Name != doc.Name {
				t.Errorf("alias %q for %s resolves to %#v", alias, doc.Name, aliasSpec)
			}
		}
	}
	if !strings.Contains(help, "Options:") {
		t.Fatal("Help() should include options metadata")
	}
	if !strings.Contains(help, "`aggregate`") || !strings.Contains(help, "[write]") {
		t.Fatal("Help() should mark write-capable methods")
	}
}

func TestMethodRegistryDrivesWriteClassification(t *testing.T) {
	writeScripts := []string{
		`db.users.insertOne({ a: 1 })`,
		`db.users.bulkWrite([{ insertOne: { document: { a: 1 } } }])`,
		`db.users.createIndexes([{ key: { a: 1 } }])`,
		`db.users.updateMany({}, { $set: { a: 1 } })`,
		`db.adminCommand({ ping: 1 })`,
		`db.users.aggregate([{ $match: {} }, { $merge: { into: "copy" } }])`,
		`const pipeline = [{ $match: {} }]; db.users.aggregate(pipeline)`,
	}
	for _, script := range writeScripts {
		stmts, err := Parse(script)
		if err != nil {
			t.Fatalf("parse %q: %v", script, err)
		}
		if !IsWrite(stmts) {
			t.Errorf("registry should classify %q as write", script)
		}
		if summary := Summary(stmts); !strings.Contains(summary, "[write]") {
			t.Errorf("Summary(%q) = %q, want write annotation", script, summary)
		}
	}
	readScripts := []string{
		`db.users.find({})`,
		`db.users.aggregate([{ $match: {} }])`,
		`db.users.countDocuments({})`,
		`db.users.indexes()`,
		`db.getCollectionNames()`,
	}
	for _, script := range readScripts {
		stmts, err := Parse(script)
		if err != nil {
			t.Fatalf("parse %q: %v", script, err)
		}
		if IsWrite(stmts) {
			t.Errorf("registry should classify %q as read-only", script)
		}
		if summary := Summary(stmts); strings.Contains(summary, "[write]") {
			t.Errorf("Summary(%q) = %q, unexpected write annotation", script, summary)
		}
	}
}

func TestMethodDocsReturnsDefensiveCopies(t *testing.T) {
	first := MethodDocs()
	for i := range first {
		if len(first[i].Options) > 0 {
			first[i].Options[0].Name = "mutated"
		}
		if len(first[i].Aliases) > 0 {
			first[i].Aliases[0] = "mutated"
		}
	}
	second := MethodDocs()
	for i := range second {
		for _, opt := range second[i].Options {
			if opt.Name == "mutated" {
				t.Fatal("MethodDocs leaked mutable option metadata")
			}
		}
		for _, alias := range second[i].Aliases {
			if alias == "mutated" {
				t.Fatal("MethodDocs leaked mutable alias metadata")
			}
		}
	}
}

func TestMetadataOptionsMatchRuntimeSupport(t *testing.T) {
	cases := map[ReceiverKind]map[string][]string{
		ReceiverCollection: {
			"findOneAndUpdate": {"projection", "sort", "upsert", "returnDocument", "returnNewDocument", "collation", "hint", "arrayFilters"},
			"createIndex":      {"name", "unique", "sparse", "hidden", "background", "expireAfterSeconds", "partialFilterExpression", "collation", "weights", "default_language", "language_override"},
			"insertMany":       {"ordered"},
			"bulkWrite":        {"ordered", "insertOne", "updateOne", "updateMany", "replaceOne", "deleteOne", "deleteMany"},
		},
		ReceiverDatabase: {
			"createCollection": {"capped", "size", "max", "collation", "validator"},
		},
	}
	for receiver, methods := range cases {
		for name, options := range methods {
			spec := lookupMethod(receiver, name)
			if spec == nil {
				t.Fatalf("missing method %s.%s", receiver, name)
			}
			registered := map[string]bool{}
			for _, opt := range spec.Options {
				registered[opt.Name] = true
			}
			for _, want := range options {
				if !registered[want] {
					t.Errorf("%s.%s metadata missing option %q", receiver, name, want)
				}
			}
		}
	}
}
