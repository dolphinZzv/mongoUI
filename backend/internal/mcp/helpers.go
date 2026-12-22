package mcp

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"

	"mongoui/internal/config"
)

// --- argument helpers -------------------------------------------------------

func argStr(args map[string]any, key string) (string, error) {
	v, ok := args[key]
	if !ok || v == nil {
		return "", fmt.Errorf("missing required argument: %s", key)
	}
	if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
		return s, nil
	}
	return "", fmt.Errorf("%s must be a non-empty string", key)
}

func argInt(args map[string]any, key string, def int64) int64 {
	switch v := args[key].(type) {
	case float64:
		return int64(v)
	case int:
		return int64(v)
	case int64:
		return v
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return n
		}
	}
	return def
}

func argBool(args map[string]any, key string, def bool) bool {
	if b, ok := args[key].(bool); ok {
		return b
	}
	return def
}

func argObject(args map[string]any, key string) (any, bool) {
	v, ok := args[key]
	if !ok || v == nil {
		return nil, false
	}
	return v, true
}

func argStrDefault(args map[string]any, key, def string) string {
	if v, ok := args[key]; ok {
		if s, ok := v.(string); ok {
			return s
		}
	}
	return def
}

// --- BSON / JSON helpers ----------------------------------------------------

func toBSON(raw any) (bson.D, error) {
	b, err := json.Marshal(raw)
	if err != nil {
		return nil, err
	}
	var d bson.D
	if err := bson.UnmarshalExtJSON(b, false, &d); err != nil {
		return nil, fmt.Errorf("invalid Extended JSON document: %w", err)
	}
	if d == nil {
		d = bson.D{}
	}
	return d, nil
}

func toBSONDocs(raw any) ([]bson.D, error) {
	arr, ok := raw.([]any)
	if !ok {
		return nil, fmt.Errorf("expected an array of documents")
	}
	docs := make([]bson.D, 0, len(arr))
	for i, item := range arr {
		d, err := toBSON(item)
		if err != nil {
			return nil, fmt.Errorf("documents[%d]: %w", i, err)
		}
		docs = append(docs, d)
	}
	return docs, nil
}

func toJSON(v any) (json.RawMessage, error) {
	if v == nil {
		return json.RawMessage("null"), nil
	}
	rv := reflect.ValueOf(v)
	if rv.Kind() == reflect.Slice || rv.Kind() == reflect.Array {
		wrapped, err := bson.MarshalExtJSON(bson.D{{Key: "v", Value: v}}, false, false)
		if err != nil {
			return nil, err
		}
		var m map[string]json.RawMessage
		if err := json.Unmarshal(wrapped, &m); err != nil {
			return nil, err
		}
		if raw, ok := m["v"]; ok {
			return raw, nil
		}
		return json.RawMessage("[]"), nil
	}
	return bson.MarshalExtJSON(v, false, false)
}

func jsonText(v any) (string, error) {
	raw, err := toJSON(v)
	if err != nil {
		return "", err
	}
	var buf bytes.Buffer
	if err := json.Indent(&buf, raw, "", "  "); err != nil {
		return string(raw), nil
	}
	return buf.String(), nil
}

func randomToken() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

// --- server helpers ---------------------------------------------------------

func (s *Server) connection(id string) (config.Connection, error) {
	c, ok := s.store.Get(id)
	if !ok {
		return config.Connection{}, fmt.Errorf("unknown connection %q (use mongoui_list_connections)", id)
	}
	return c, nil
}

func (s *Server) writeConnection(id string) (config.Connection, error) {
	c, err := s.connection(id)
	if err != nil {
		return c, err
	}
	if c.ReadOnly {
		return c, fmt.Errorf("connection %q is marked read-only; writes are disabled", c.Name)
	}
	return c, nil
}

func (s *Server) client(id string) (*mongo.Client, error) {
	return s.mgr.Get(id)
}

func opCtx() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 60*time.Second)
}

func clampLimit(n, def, max int64) int64 {
	if n <= 0 {
		n = def
	}
	if n > max {
		n = max
	}
	return n
}
