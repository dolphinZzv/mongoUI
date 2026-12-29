package mongoscript

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// constructValue implements the BSON constructors accepted by the script
// interpreter (ObjectId, ISODate, NumberLong, ...). It is shared by plain calls
// such as ObjectId("...") and `new` expressions.
func constructValue(name string, args []any) (any, error) {
	switch name {
	case "ObjectId", "ObjectID", "ObjectIDHex":
		if len(args) == 0 {
			return primitive.NewObjectID(), nil
		}
		if s, ok := args[0].(string); ok {
			if strings.TrimSpace(s) == "" {
				return primitive.NewObjectID(), nil
			}
			oid, err := primitive.ObjectIDFromHex(s)
			if err != nil {
				return nil, fmt.Errorf("invalid ObjectId %q: %w", s, err)
			}
			return oid, nil
		}
		return nil, fmt.Errorf("%s() expects a hex string or no arguments", name)
	case "ISODate", "Date":
		if len(args) == 0 {
			return time.Now().UTC(), nil
		}
		switch v := args[0].(type) {
		case string:
			return parseDate(v)
		case int64:
			return time.UnixMilli(v).UTC(), nil
		case int32:
			return time.UnixMilli(int64(v)).UTC(), nil
		case float64:
			return time.UnixMilli(int64(v)).UTC(), nil
		}
		return nil, fmt.Errorf("%s() expects a date string or timestamp", name)
	case "NumberLong":
		n, err := intFromArgs(args, name)
		if err != nil {
			return nil, err
		}
		return n, nil
	case "NumberInt":
		n, err := intFromArgs(args, name)
		if err != nil {
			return nil, err
		}
		return int32(n), nil
	case "NumberDecimal":
		s, ok := firstStringArg(args)
		if !ok {
			return nil, fmt.Errorf("NumberDecimal() expects a string")
		}
		dec, err := primitive.ParseDecimal128(s)
		if err != nil {
			return nil, fmt.Errorf("invalid NumberDecimal %q: %w", s, err)
		}
		return dec, nil
	case "Timestamp":
		sec := toInt64(args, 0)
		inc := toInt64(args, 1)
		return primitive.Timestamp{T: uint32(sec), I: uint32(inc)}, nil
	case "UUID":
		s, ok := firstStringArg(args)
		if !ok {
			return nil, fmt.Errorf("UUID() expects a string")
		}
		data, err := parseUUID(s)
		if err != nil {
			return nil, err
		}
		return primitive.Binary{Subtype: 0x04, Data: data}, nil
	case "BinData":
		sub := byte(toInt64(args, 0))
		s, ok := firstStringArg(args[1:])
		if !ok {
			return nil, fmt.Errorf("BinData() expects (subtype, base64)")
		}
		data, err := decodeBase64(s)
		if err != nil {
			return nil, err
		}
		return primitive.Binary{Subtype: sub, Data: data}, nil
	case "MinKey":
		return primitive.MinKey{}, nil
	case "MaxKey":
		return primitive.MaxKey{}, nil
	case "RegExp":
		pattern, ok := firstStringArg(args)
		if !ok {
			return nil, fmt.Errorf("RegExp() expects a pattern")
		}
		options := ""
		if len(args) > 1 {
			options, _ = args[1].(string)
		}
		return primitive.Regex{Pattern: pattern, Options: options}, nil
	case "Object":
		if len(args) == 0 {
			return bson.D{}, nil
		}
		if d, ok := asDoc(args[0]); ok {
			return d, nil
		}
		return nil, fmt.Errorf("Object() expects an object")
	case "Array":
		if len(args) == 0 {
			return []any{}, nil
		}
		if arr, ok := asArray(args[0]); ok {
			return arr, nil
		}
		return nil, fmt.Errorf("Array() expects an array")
	}
	return nil, fmt.Errorf("unsupported constructor %s()", name)
}

func firstStringArg(args []any) (string, bool) {
	if len(args) == 0 {
		return "", false
	}
	s, ok := args[0].(string)
	return s, ok
}

func intFromArgs(args []any, name string) (int64, error) {
	if len(args) == 0 {
		return 0, nil
	}
	switch v := args[0].(type) {
	case int64:
		return v, nil
	case int32:
		return int64(v), nil
	case float64:
		return int64(v), nil
	case string:
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return 0, fmt.Errorf("%s: invalid number %q", name, v)
		}
		return n, nil
	default:
		return 0, fmt.Errorf("%s: expects a number", name)
	}
}

func toInt64(args []any, i int) int64 {
	if i >= len(args) {
		return 0
	}
	return anyToInt64(args[i])
}

func anyToInt64(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case int32:
		return int64(n)
	case int:
		return int64(n)
	case float64:
		return int64(n)
	case string:
		parsed, _ := strconv.ParseInt(strings.TrimSpace(n), 10, 64)
		return parsed
	default:
		return 0
	}
}

func anyToFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case int64:
		return float64(n), true
	case int32:
		return float64(n), true
	case int:
		return float64(n), true
	case float64:
		return n, true
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		if err == nil {
			return parsed, true
		}
	default:
		if v == nil {
			return 0, true
		}
	}
	return 0, false
}

func isNumeric(v any) bool {
	switch v.(type) {
	case int64, int32, int, float64:
		return true
	}
	return false
}

var dateLayouts = []string{
	time.RFC3339Nano,
	time.RFC3339,
	"2006-01-02T15:04:05.999",
	"2006-01-02T15:04:05",
	"2006-01-02 15:04:05",
	"2006-01-02",
}

func parseDate(s string) (time.Time, error) {
	for _, layout := range dateLayouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid date %q", s)
}

func parseUUID(s string) ([]byte, error) {
	clean := strings.ReplaceAll(s, "-", "")
	data, err := hex.DecodeString(clean)
	if err != nil || len(data) != 16 {
		return nil, fmt.Errorf("invalid UUID %q", s)
	}
	return data, nil
}

func decodeBase64(s string) ([]byte, error) {
	data, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, fmt.Errorf("invalid base64 %q", s)
	}
	return data, nil
}

// --- runtime value helpers --------------------------------------------------

func asDoc(v any) (bson.D, bool) {
	switch doc := v.(type) {
	case bson.D:
		return doc, true
	case bson.M:
		out := make(bson.D, 0, len(doc))
		for k, val := range doc {
			out = append(out, bson.E{Key: k, Value: val})
		}
		return out, true
	case map[string]any:
		out := make(bson.D, 0, len(doc))
		for k, val := range doc {
			out = append(out, bson.E{Key: k, Value: val})
		}
		return out, true
	}
	return nil, false
}

func asArray(v any) ([]any, bool) {
	switch list := v.(type) {
	case []any:
		return list, true
	case []bson.D:
		out := make([]any, len(list))
		for i, item := range list {
			out[i] = item
		}
		return out, true
	case []string:
		out := make([]any, len(list))
		for i, item := range list {
			out[i] = item
		}
		return out, true
	case []int:
		out := make([]any, len(list))
		for i, item := range list {
			out[i] = int64(item)
		}
		return out, true
	}
	return nil, false
}

func docValue(doc bson.D, key string) (any, bool) {
	for _, e := range doc {
		if e.Key == key {
			return e.Value, true
		}
	}
	return nil, false
}

func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case int64:
		return x != 0
	case int32:
		return x != 0
	case int:
		return x != 0
	case float64:
		return x != 0 && !math.IsNaN(x)
	}
	return true
}

func formatPrintValue(v any) string {
	switch x := v.(type) {
	case nil:
		return "null"
	case string:
		return x
	case bool:
		if x {
			return "true"
		}
		return "false"
	case int64:
		return strconv.FormatInt(x, 10)
	case int32:
		return strconv.FormatInt(int64(x), 10)
	case int:
		return strconv.Itoa(x)
	case float64:
		return strconv.FormatFloat(x, 'g', -1, 64)
	case primitive.ObjectID:
		return x.Hex()
	case time.Time:
		return x.UTC().Format(time.RFC3339Nano)
	case primitive.Regex:
		return "/" + x.Pattern + "/" + x.Options
	case valueResult:
		return formatPrintValue(x.Value)
	case writeResult:
		return formatPrintValue(x.Value)
	case ackResult:
		return formatPrintValue(x.Value)
	case documentsResult:
		if len(x.Documents) == 1 {
			return formatPrintValue(x.Documents[0])
		}
		return formatPrintValue(x.Documents)
	}
	raw, err := extendedJSON(v, false)
	if err != nil {
		return fmt.Sprintf("%v", v)
	}
	return raw
}

func unwrapRuntimeValue(v any) any {
	switch x := v.(type) {
	case valueResult:
		return unwrapRuntimeValue(x.Value)
	case writeResult:
		return unwrapRuntimeValue(x.Value)
	case ackResult:
		return unwrapRuntimeValue(x.Value)
	case documentsResult:
		if len(x.Documents) == 1 {
			return x.Documents[0]
		}
		return x.Documents
	}
	return v
}

func extendedJSON(v any, pretty bool) (string, error) {
	raw, err := bson.MarshalExtJSON(unwrapRuntimeValue(v), false, false)
	if err != nil {
		return "", err
	}
	if !pretty {
		return string(raw), nil
	}
	var indented bytes.Buffer
	if err := json.Indent(&indented, raw, "", "  "); err != nil {
		return string(raw), nil
	}
	return indented.String(), nil
}

func valuesEqual(a, b any, strict bool) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	if isNumeric(a) && isNumeric(b) {
		if strict && numericKind(a) != numericKind(b) {
			// JS === still treats number types identically; our int64/float64
			// distinction is an implementation detail, so compare numerically.
		}
		af, _ := anyToFloat(a)
		bf, _ := anyToFloat(b)
		return af == bf
	}
	if strict {
		if _, ok := a.(string); ok {
			bs, ok2 := b.(string)
			return ok2 && a.(string) == bs
		}
		if _, ok := a.(bool); ok {
			bb, ok2 := b.(bool)
			return ok2 && a.(bool) == bb
		}
	}
	switch av := a.(type) {
	case string:
		bv, ok := b.(string)
		return ok && av == bv
	case bool:
		bv, ok := b.(bool)
		return ok && av == bv
	case primitive.ObjectID:
		bv, ok := b.(primitive.ObjectID)
		return ok && av == bv
	}
	return fmt.Sprintf("%v", a) == fmt.Sprintf("%v", b)
}

func numericKind(v any) string {
	switch v.(type) {
	case int64, int32, int:
		return "int"
	case float64:
		return "float"
	}
	return ""
}

var _ = utf8.RuneCountInString
