package mcp

import (
	"testing"

	"go.mongodb.org/mongo-driver/bson"
)

func TestCopyTransformDocument(t *testing.T) {
	doc := bson.D{{Key: "a", Value: 1}, {Key: "b", Value: 2}, {Key: "c", Value: 3}}
	got := copyTransformDocument(doc, map[string]string{"a": "x"}, map[string]bool{"b": true})
	if len(got) != 2 || got[0].Key != "x" || got[1].Key != "c" {
		t.Fatalf("transformed = %#v", got)
	}
}

func TestSearchMatchExprModes(t *testing.T) {
	if got := searchMatchExpr("value", "abc"); got == nil {
		t.Fatal("value search expr is nil")
	}
	if got := searchMatchExpr("field", "abc"); got == nil {
		t.Fatal("field search expr is nil")
	}
}
