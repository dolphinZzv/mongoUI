package mongoscript

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func buildIndexOptions(doc bson.D) (*options.IndexOptions, error) {
	if doc == nil {
		return nil, nil
	}
	opts := options.Index()
	for _, e := range doc {
		switch e.Key {
		case "name":
			if s, ok := e.Value.(string); ok {
				opts.SetName(s)
			}
		case "key":
			// Already stripped by createIndexes; ignore if passed to createIndex.
		case "unique":
			if v, ok := e.Value.(bool); ok {
				opts.SetUnique(v)
			}
		case "sparse":
			if v, ok := e.Value.(bool); ok {
				opts.SetSparse(v)
			}
		case "hidden":
			if v, ok := e.Value.(bool); ok {
				opts.SetHidden(v)
			}
		case "background":
			if v, ok := e.Value.(bool); ok {
				opts.SetBackground(v)
			}
		case "expireAfterSeconds":
			opts.SetExpireAfterSeconds(int32(anyToInt64(e.Value)))
		case "partialFilterExpression":
			if d, ok := asDoc(e.Value); ok {
				opts.SetPartialFilterExpression(d)
			}
		case "collation":
			if d, ok := asDoc(e.Value); ok {
				opts.SetCollation(collationFromDoc(d))
			}
		case "weights":
			if d, ok := asDoc(e.Value); ok {
				opts.SetWeights(d)
			}
		case "default_language":
			if s, ok := e.Value.(string); ok {
				opts.SetDefaultLanguage(s)
			}
		case "language_override":
			if s, ok := e.Value.(string); ok {
				opts.SetLanguageOverride(s)
			}
		case "textIndexVersion", "2dsphereIndexVersion", "bits", "min", "max", "bucketSize":
			// Accepted for compatibility; the driver derives defaults.
		default:
			return nil, fmt.Errorf("unsupported index option %q", e.Key)
		}
	}
	return opts, nil
}

func collationFromDoc(doc bson.D) *options.Collation {
	c := &options.Collation{}
	for _, e := range doc {
		switch e.Key {
		case "locale":
			c.Locale, _ = e.Value.(string)
		case "caseLevel":
			c.CaseLevel, _ = e.Value.(bool)
		case "caseFirst":
			c.CaseFirst, _ = e.Value.(string)
		case "strength":
			c.Strength = int(anyToInt64(e.Value))
		case "numericOrdering":
			c.NumericOrdering, _ = e.Value.(bool)
		case "alternate":
			c.Alternate, _ = e.Value.(string)
		case "maxVariable":
			c.MaxVariable, _ = e.Value.(string)
		case "normalization":
			c.Normalization, _ = e.Value.(bool)
		case "backwards":
			c.Backwards, _ = e.Value.(bool)
		}
	}
	return c
}

func resolveIndexName(ctx context.Context, coll *mongo.Collection, arg any) (string, error) {
	if name, ok := arg.(string); ok && strings.TrimSpace(name) != "" {
		return name, nil
	}
	keys, ok := asDoc(arg)
	if !ok {
		return "", errors.New("dropIndex() expects an index name or key spec")
	}
	cursor, err := coll.Indexes().List(ctx)
	if err != nil {
		return "", err
	}
	indexes, err := readCursor(ctx, cursor)
	if err != nil {
		return "", err
	}
	for _, index := range indexes {
		keyVal, ok := docValue(index, "key")
		if !ok {
			continue
		}
		existing, ok := asDoc(keyVal)
		if !ok {
			continue
		}
		if sameDoc(existing, keys) {
			if name, ok := docOptionalString(index, "name"); ok {
				return name, nil
			}
		}
	}
	return "", errors.New("no index matches the provided key spec")
}

func sameDoc(a, b bson.D) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].Key != b[i].Key || anyToInt64(a[i].Value) != anyToInt64(b[i].Value) {
			return false
		}
	}
	return true
}
