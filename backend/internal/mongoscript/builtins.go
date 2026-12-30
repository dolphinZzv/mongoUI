package mongoscript

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func (rt *runtime) callBuiltin(name string, args []any) (any, error) {
	switch name {
	case "print", "printjson":
		parts := make([]string, 0, len(args))
		for _, arg := range args {
			if name == "printjson" {
				if text, err := extendedJSON(arg, true); err == nil {
					parts = append(parts, text)
					continue
				}
			}
			parts = append(parts, formatPrintValue(arg))
		}
		line := strings.Join(parts, " ")
		rt.stdout = append(rt.stdout, line)
		return noResult, nil
	case "parseInt":
		if len(args) == 0 {
			return nil, fmt.Errorf("parseInt() expects a value")
		}
		base := 10
		if len(args) > 1 {
			base = int(anyToInt64(args[1]))
			if base < 2 || base > 36 {
				base = 10
			}
		}
		s := strings.TrimSpace(formatPrintValue(args[0]))
		n, err := strconv.ParseInt(s, base, 64)
		if err != nil {
			return math.NaN(), nil
		}
		return n, nil
	case "parseFloat":
		if len(args) == 0 {
			return nil, fmt.Errorf("parseFloat() expects a value")
		}
		f, err := strconv.ParseFloat(strings.TrimSpace(formatPrintValue(args[0])), 64)
		if err != nil {
			return math.NaN(), nil
		}
		return f, nil
	case "Number":
		if len(args) == 0 {
			return int64(0), nil
		}
		if isNumeric(args[0]) {
			return args[0], nil
		}
		f, err := strconv.ParseFloat(strings.TrimSpace(formatPrintValue(args[0])), 64)
		if err != nil {
			return math.NaN(), nil
		}
		return f, nil
	case "String":
		if len(args) == 0 {
			return "", nil
		}
		return formatPrintValue(args[0]), nil
	case "Boolean":
		if len(args) == 0 {
			return false, nil
		}
		return truthy(args[0]), nil
	case "isNaN":
		if len(args) == 0 {
			return true, nil
		}
		f, ok := anyToFloat(args[0])
		return !ok || math.IsNaN(f), nil
	}
	if isBuiltinName(name) {
		return constructValue(name, args)
	}
	return nil, fmt.Errorf("unknown function %s()", name)
}

func (rt *runtime) callBuiltinMethod(object, method string, args []any) (any, error) {
	switch object {
	case "Date":
		switch method {
		case "now":
			return timeNowMillis(), nil
		case "parse":
			if len(args) == 0 {
				return math.NaN(), nil
			}
			t, err := parseDate(formatPrintValue(args[0]))
			if err != nil {
				return math.NaN(), nil
			}
			return t.UnixMilli(), nil
		}
	case "JSON":
		switch method {
		case "stringify":
			if len(args) == 0 {
				return "undefined", nil
			}
			value := unwrapRuntimeValue(args[0])
			raw, err := bson.MarshalExtJSON(value, false, false)
			if err != nil {
				raw, err = json.Marshal(value)
				if err != nil {
					return nil, err
				}
			}
			pretty := len(args) > 2 && truthy(args[2])
			if pretty {
				var out bytes.Buffer
				if err := json.Indent(&out, raw, "", "  "); err == nil {
					return out.String(), nil
				}
			}
			return string(raw), nil
		case "parse":
			if len(args) == 0 {
				return nil, fmt.Errorf("JSON.parse() expects text")
			}
			var decoded any
			if err := bson.UnmarshalExtJSON([]byte(formatPrintValue(args[0])), false, &decoded); err != nil {
				return nil, fmt.Errorf("JSON.parse: %w", err)
			}
			return normalizeJSONValue(decoded), nil
		}
	case "Math":
		switch method {
		case "floor", "ceil", "round", "abs", "trunc":
			if len(args) == 0 {
				return nil, fmt.Errorf("Math.%s() expects a number", method)
			}
			f, ok := anyToFloat(args[0])
			if !ok {
				return math.NaN(), nil
			}
			switch method {
			case "floor":
				return int64(math.Floor(f)), nil
			case "ceil":
				return int64(math.Ceil(f)), nil
			case "round":
				return int64(math.Round(f)), nil
			case "abs":
				if f < 0 {
					f = -f
				}
				return f, nil
			case "trunc":
				return int64(math.Trunc(f)), nil
			}
		case "min", "max", "pow", "sqrt":
			vals := make([]float64, 0, len(args))
			for _, arg := range args {
				f, _ := anyToFloat(arg)
				vals = append(vals, f)
			}
			switch method {
			case "sqrt":
				if len(vals) == 0 {
					return math.NaN(), nil
				}
				return math.Sqrt(vals[0]), nil
			case "pow":
				if len(vals) < 2 {
					return math.NaN(), nil
				}
				return math.Pow(vals[0], vals[1]), nil
			case "min":
				if len(vals) == 0 {
					return nil, nil
				}
				result := vals[0]
				for _, value := range vals[1:] {
					if value < result {
						result = value
					}
				}
				return result, nil
			case "max":
				if len(vals) == 0 {
					return nil, nil
				}
				result := vals[0]
				for _, value := range vals[1:] {
					if value > result {
						result = value
					}
				}
				return result, nil
			}
		case "random":
			return 0.5, nil
		}
	}
	return nil, fmt.Errorf("unsupported %s.%s()", object, method)
}

func normalizeJSONValue(value any) any {
	switch v := value.(type) {
	case primitive.D:
		return v
	case primitive.A:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = normalizeJSONValue(item)
		}
		return out
	default:
		return value
	}
}

func timeNowMillis() int64 {
	return time.Now().UnixMilli()
}
