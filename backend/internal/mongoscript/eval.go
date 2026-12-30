package mongoscript

import (
	"errors"
	"fmt"
	"math"
	"time"
	"unicode/utf8"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

func (rt *runtime) eval(expr Expr) (any, error) {
	if err := rt.tick(); err != nil {
		return nil, err
	}
	switch e := expr.(type) {
	case *LiteralExpr:
		return e.Value, nil
	case *IdentExpr:
		switch e.Name {
		case "db":
			if rt.currentDB() == nil {
				return nil, errors.New("no database selected")
			}
			return rt.currentDB(), nil
		case "Date", "JSON", "Math":
			return builtinObject{name: e.Name}, nil
		}
		if value, ok := rt.env.get(e.Name); ok {
			return value, nil
		}
		if isBuiltinName(e.Name) {
			return builtinObject{name: e.Name}, nil
		}
		return nil, fmt.Errorf("unknown identifier %q", e.Name)
	case *ObjectExpr:
		doc := bson.D{}
		for _, entry := range e.Entries {
			value, err := rt.eval(entry.Value)
			if err != nil {
				return nil, err
			}
			if value == noResult {
				value = nil
			}
			doc = append(doc, bson.E{Key: entry.Key, Value: value})
		}
		return doc, nil
	case *ArrayExpr:
		items := make([]any, 0, len(e.Items))
		for _, item := range e.Items {
			value, err := rt.eval(item)
			if err != nil {
				return nil, err
			}
			if value == noResult {
				value = nil
			}
			items = append(items, value)
		}
		return items, nil
	case *MemberExpr:
		object, err := rt.eval(e.Object)
		if err != nil {
			return nil, err
		}
		return rt.getMember(object, e.Property)
	case *IndexExpr:
		object, err := rt.eval(e.Object)
		if err != nil {
			return nil, err
		}
		index, err := rt.eval(e.Index)
		if err != nil {
			return nil, err
		}
		return rt.getIndex(object, index)
	case *CallExpr:
		return rt.evalCall(e)
	case *NewExpr:
		args := make([]any, 0, len(e.Args))
		for _, argExpr := range e.Args {
			value, err := rt.eval(argExpr)
			if err != nil {
				return nil, err
			}
			args = append(args, value)
		}
		return constructValue(e.Name, args)
	case *UnaryExpr:
		value, err := rt.eval(e.Operand)
		if err != nil {
			return nil, err
		}
		switch e.Op {
		case "!":
			return !truthy(value), nil
		case "-":
			if !isNumeric(value) {
				return nil, fmt.Errorf("unary '-' expects a number")
			}
			if n, ok := value.(int64); ok {
				return -n, nil
			}
			f, _ := anyToFloat(value)
			return -f, nil
		case "+":
			if !isNumeric(value) {
				return nil, fmt.Errorf("unary '+' expects a number")
			}
			return value, nil
		case "typeof":
			return jsTypeOf(value), nil
		}
	case *BinaryExpr:
		if e.Op == "&&" {
			left, err := rt.eval(e.Left)
			if err != nil {
				return nil, err
			}
			if !truthy(left) {
				return left, nil
			}
			return rt.eval(e.Right)
		}
		if e.Op == "||" {
			left, err := rt.eval(e.Left)
			if err != nil {
				return nil, err
			}
			if truthy(left) {
				return left, nil
			}
			return rt.eval(e.Right)
		}
		left, err := rt.eval(e.Left)
		if err != nil {
			return nil, err
		}
		right, err := rt.eval(e.Right)
		if err != nil {
			return nil, err
		}
		return rt.binary(e.Op, left, right)
	case *ConditionalExpr:
		cond, err := rt.eval(e.Cond)
		if err != nil {
			return nil, err
		}
		if truthy(cond) {
			return rt.eval(e.Then)
		}
		return rt.eval(e.Else)
	}
	return nil, errors.New("unsupported expression")
}

func jsTypeOf(value any) string {
	switch value.(type) {
	case nil:
		return "undefined"
	case bool:
		return "boolean"
	case string:
		return "string"
	case int64, int32, int, float64:
		return "number"
	case []any, []bson.D, []string:
		return "object"
	default:
		return "object"
	}
}

func isBuiltinName(name string) bool {
	switch name {
	case "print", "printjson", "ObjectId", "ObjectID", "ObjectIDHex", "ISODate", "Date",
		"NumberLong", "NumberInt", "NumberDecimal", "Timestamp", "UUID", "BinData",
		"MinKey", "MaxKey", "RegExp", "parseInt", "parseFloat", "Number", "String",
		"Boolean", "isNaN", "Object", "Array":
		return true
	}
	return false
}

func (rt *runtime) evalCall(e *CallExpr) (any, error) {
	args := make([]any, 0, len(e.Args))
	if member, ok := e.Callee.(*MemberExpr); ok {
		receiver, err := rt.eval(member.Object)
		if err != nil {
			return nil, err
		}
		for _, argExpr := range e.Args {
			value, err := rt.eval(argExpr)
			if err != nil {
				return nil, err
			}
			args = append(args, value)
		}
		if builtin, ok := receiver.(builtinObject); ok {
			return rt.callBuiltinMethod(builtin.name, member.Property, args)
		}
		return rt.callMethod(receiver, member.Property, args)
	}
	if ident, ok := e.Callee.(*IdentExpr); ok {
		for _, argExpr := range e.Args {
			value, err := rt.eval(argExpr)
			if err != nil {
				return nil, err
			}
			args = append(args, value)
		}
		if value, ok := rt.env.get(ident.Name); ok {
			if _, isMethod := value.(boundMethod); isMethod {
				return rt.callMethod(value.(boundMethod).receiver, value.(boundMethod).name, args)
			}
			return nil, fmt.Errorf("variable %q is not callable", ident.Name)
		}
		return rt.callBuiltin(ident.Name, args)
	}
	return nil, errors.New("only named builtins and object methods can be called")
}

func (rt *runtime) getMember(object any, property string) (any, error) {
	if object == nil {
		return nil, fmt.Errorf("cannot read property %q of null/undefined", property)
	}
	switch obj := object.(type) {
	case *mongo.Database:
		if isDatabaseMethod(property) {
			return boundMethod{receiver: object, name: property}, nil
		}
		return obj.Collection(property), nil
	case *mongo.Collection, *cursorValue:
		return boundMethod{receiver: object, name: property}, nil
	case bson.D:
		value, ok := docValue(obj, property)
		if !ok {
			return nil, nil
		}
		return value, nil
	case documentsResult:
		if len(obj.Documents) == 0 {
			return nil, nil
		}
		if len(obj.Documents) == 1 {
			return rt.getMember(obj.Documents[0], property)
		}
		return nil, fmt.Errorf("findOne returned %d documents; property %q is ambiguous", len(obj.Documents), property)
	case valueResult:
		return rt.getMember(obj.Value, property)
	case writeResult:
		return rt.getMember(obj.Value, property)
	case ackResult:
		return rt.getMember(obj.Value, property)
	case map[string]any:
		return obj[property], nil
	case []any:
		if property == "length" {
			return int64(len(obj)), nil
		}
	case []bson.D:
		if property == "length" {
			return int64(len(obj)), nil
		}
	case string:
		if property == "length" {
			return int64(utf8.RuneCountInString(obj)), nil
		}
	case builtinObject:
		return builtinObject{name: obj.name + "." + property}, nil
	case time.Time:
		switch property {
		case "toISOString":
			return boundMethod{receiver: object, name: property}, nil
		}
	}
	return nil, fmt.Errorf("property %q is not supported on %s", property, jsTypeOf(object))
}

func (rt *runtime) getIndex(object, index any) (any, error) {
	switch obj := object.(type) {
	case []any:
		i := int(anyToInt64(index))
		if i < 0 || i >= len(obj) {
			return nil, nil
		}
		return obj[i], nil
	case []bson.D:
		i := int(anyToInt64(index))
		if i < 0 || i >= len(obj) {
			return nil, nil
		}
		return obj[i], nil
	case string:
		runes := []rune(obj)
		i := int(anyToInt64(index))
		if i < 0 || i >= len(runes) {
			return nil, nil
		}
		return string(runes[i]), nil
	case bson.D:
		key := formatPrintValue(index)
		value, ok := docValue(obj, key)
		if !ok {
			return nil, nil
		}
		return value, nil
	case documentsResult:
		if len(obj.Documents) == 0 {
			return nil, nil
		}
		if len(obj.Documents) == 1 {
			return rt.getIndex(obj.Documents[0], index)
		}
		return nil, nil
	case valueResult:
		return rt.getIndex(obj.Value, index)
	case map[string]any:
		return obj[formatPrintValue(index)], nil
	}
	return nil, fmt.Errorf("cannot index %s", jsTypeOf(object))
}

func (rt *runtime) binary(op string, left, right any) (any, error) {
	switch op {
	case "+":
		if _, ok := left.(string); ok {
			return formatPrintValue(left) + formatPrintValue(right), nil
		}
		if _, ok := right.(string); ok {
			return formatPrintValue(left) + formatPrintValue(right), nil
		}
		if isNumeric(left) && isNumeric(right) {
			if isIntValue(left) && isIntValue(right) {
				return anyToInt64(left) + anyToInt64(right), nil
			}
			lf, _ := anyToFloat(left)
			rf, _ := anyToFloat(right)
			return lf + rf, nil
		}
		return formatPrintValue(left) + formatPrintValue(right), nil
	case "-", "*", "%":
		if !isNumeric(left) || !isNumeric(right) {
			return nil, fmt.Errorf("operator %s expects numbers", op)
		}
		lf, _ := anyToFloat(left)
		rf, _ := anyToFloat(right)
		switch op {
		case "-":
			if isIntValue(left) && isIntValue(right) {
				return anyToInt64(left) - anyToInt64(right), nil
			}
			return lf - rf, nil
		case "*":
			if isIntValue(left) && isIntValue(right) {
				return anyToInt64(left) * anyToInt64(right), nil
			}
			return lf * rf, nil
		case "%":
			return math.Mod(lf, rf), nil
		}
	case "/":
		if !isNumeric(left) || !isNumeric(right) {
			return nil, fmt.Errorf("operator / expects numbers")
		}
		lf, _ := anyToFloat(left)
		rf, _ := anyToFloat(right)
		if rf == 0 {
			return math.NaN(), nil
		}
		return lf / rf, nil
	case "==", "===":
		return valuesEqual(left, right, op == "==="), nil
	case "!=", "!==":
		return !valuesEqual(left, right, op == "!=="), nil
	case "<", "<=", ">", ">=":
		if isNumeric(left) && isNumeric(right) {
			lf, _ := anyToFloat(left)
			rf, _ := anyToFloat(right)
			switch op {
			case "<":
				return lf < rf, nil
			case "<=":
				return lf <= rf, nil
			case ">":
				return lf > rf, nil
			case ">=":
				return lf >= rf, nil
			}
		}
		ls, lok := left.(string)
		rs, rok := right.(string)
		if lok && rok {
			switch op {
			case "<":
				return ls < rs, nil
			case "<=":
				return ls <= rs, nil
			case ">":
				return ls > rs, nil
			case ">=":
				return ls >= rs, nil
			}
		}
		return nil, fmt.Errorf("operator %s expects numbers or strings", op)
	}
	return nil, fmt.Errorf("unsupported operator %q", op)
}

func isIntValue(v any) bool {
	switch v.(type) {
	case int64, int32, int:
		return true
	}
	return false
}
