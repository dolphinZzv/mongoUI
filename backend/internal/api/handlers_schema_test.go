package api

import (
	"testing"

	"go.mongodb.org/mongo-driver/bson"
)

func mustRawDocument(t *testing.T, doc any) bson.Raw {
	t.Helper()
	raw, err := bson.Marshal(doc)
	if err != nil {
		t.Fatalf("marshal document: %v", err)
	}
	return bson.Raw(raw)
}

func TestCollectFieldStatsIncludesNestedSubdocuments(t *testing.T) {
	docs := []bson.Raw{
		mustRawDocument(t, bson.D{
			{Key: "profile", Value: bson.D{
				{Key: "city", Value: "Shanghai"},
				{Key: "address", Value: bson.D{{Key: "zip", Value: "200000"}}},
			}},
			{Key: "items", Value: bson.A{
				bson.D{{Key: "name", Value: "a"}},
				bson.D{{Key: "name", Value: "b"}},
			}},
		}),
		mustRawDocument(t, bson.D{
			{Key: "profile", Value: bson.D{
				{Key: "city", Value: "Beijing"},
			}},
		}),
	}

	stats := collectFieldStats(docs)
	expect := map[string]struct {
		count int
		typ   string
	}{
		"profile":             {2, "embedded document"},
		"profile.city":        {2, "string"},
		"profile.address":     {1, "embedded document"},
		"profile.address.zip": {1, "string"},
		"items":               {1, "array"},
		"items.name":          {1, "string"},
	}
	for name, want := range expect {
		st, ok := stats[name]
		if !ok {
			t.Fatalf("missing field stat %q (have %#v)", name, stats)
		}
		if st.Count != want.count {
			t.Errorf("%s count = %d, want %d", name, st.Count, want.count)
		}
		if st.Types[want.typ] == 0 {
			t.Errorf("%s types = %#v, want type %q", name, st.Types, want.typ)
		}
	}
}

func TestCollectFieldStatsBoundsDeepAndWideSchemas(t *testing.T) {
	var doc bson.D
	// Build nested objects deeper than schemaMaxDepth.
	leaf := bson.D{{Key: "value", Value: 1}}
	for i := 0; i < schemaMaxDepth+3; i++ {
		leaf = bson.D{{Key: "n", Value: leaf}}
	}
	doc = append(doc, bson.E{Key: "root", Value: leaf})
	for i := 0; i < schemaMaxFields+20; i++ {
		doc = append(doc, bson.E{Key: "f" + string(rune('a'+i%26)) + string(rune('0'+i/26%10)) + string(rune('0'+i/260)), Value: i})
	}
	stats := collectFieldStats([]bson.Raw{mustRawDocument(t, doc)})
	if len(stats) > schemaMaxFields {
		t.Fatalf("stats grew past cap: %d > %d", len(stats), schemaMaxFields)
	}
}
