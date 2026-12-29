package mongoscript

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

// Result is the outcome of a single executed top-level statement.
type Result struct {
	Statement string
	OK        bool
	Error     string
	// Kind is one of "documents" (Documents is set), "value" (Value is set),
	// "write" (Value holds an acknowledgement), or "ack".
	Kind      string
	Documents []bson.D
	Value     any
	Count     int64
}

// Runner executes parsed statements against one database.
type Runner struct {
	DB           *mongo.Database
	DefaultLimit int64
	MaxLimit     int64
	// MaxSteps bounds interpreter steps/loop iterations to prevent runaway
	// scripts. Zero uses the default (10000).
	MaxSteps int
	// Stdout collects print()/printjson() output from the most recent Run.
	Stdout []string
}

const defaultMaxSteps = 10000

type valueResult struct{ Value any }
type documentsResult struct {
	Documents []bson.D
	Count     int64
}
type writeResult struct{ Value any }
type ackResult struct{ Value any }

type noResultType struct{}

var noResult = noResultType{}

type cursorValue struct {
	spec *cursorSpec
}

type boundMethod struct {
	receiver any
	name     string
}

type builtinObject struct{ name string }

var databaseMethodNames = map[string]bool{
	"getSiblingDB": true, "getCollection": true, "getName": true,
	"getCollectionNames": true, "getCollectionInfos": true, "stats": true,
	"version": true, "createCollection": true, "dropDatabase": true,
	"runCommand": true, "adminCommand": true,
}

var (
	errBreak    = errors.New("break")
	errContinue = errors.New("continue")
)

// writeMethods are the collection/database helpers that modify data or schema.
var writeMethods = map[string]bool{
	"insertOne": true, "insertMany": true,
	"updateOne": true, "updateMany": true, "replaceOne": true,
	"deleteOne": true, "deleteMany": true,
	"findOneAndUpdate": true, "findOneAndReplace": true, "findOneAndDelete": true,
	"createIndex": true, "createIndexes": true, "dropIndex": true, "dropIndexes": true,
	"drop": true, "renameCollection": true, "createCollection": true,
	"dropDatabase": true, "bulkWrite": true,
	// Commands can mutate anything; require write permission conservatively.
	"runCommand": true, "adminCommand": true,
}

// IsWrite reports whether a script performs any write, including $out/$merge
// aggregation stages and writes nested inside control flow.
func IsWrite(stmts []Statement) bool {
	for _, stmt := range stmts {
		if statementWrites(stmt) {
			return true
		}
	}
	return false
}

func statementWrites(stmt Statement) bool {
	switch s := stmt.(type) {
	case *UpdateStatement:
		return false
	case *ForStatement:
		if s.Init != nil && statementWrites(s.Init) {
			return true
		}
		if s.Cond != nil && expressionWrites(s.Cond) {
			return true
		}
		if s.Update != nil && statementWrites(s.Update) {
			return true
		}
		for _, child := range s.Body {
			if statementWrites(child) {
				return true
			}
		}
	case *IfStatement:
		if expressionWrites(s.Cond) {
			return true
		}
		for _, child := range s.Then {
			if statementWrites(child) {
				return true
			}
		}
		for _, child := range s.Else {
			if statementWrites(child) {
				return true
			}
		}
	case *ForOfStatement:
		if expressionWrites(s.Iterable) {
			return true
		}
		for _, child := range s.Body {
			if statementWrites(child) {
				return true
			}
		}
	case *WhileStatement:
		if expressionWrites(s.Cond) {
			return true
		}
		for _, child := range s.Body {
			if statementWrites(child) {
				return true
			}
		}
	case *BlockStatement:
		for _, child := range s.Body {
			if statementWrites(child) {
				return true
			}
		}
	case *ExprStatement:
		return expressionWrites(s.Expr)
	case *VarStatement:
		for _, binding := range s.Bindings {
			if binding.Value != nil && expressionWrites(binding.Value) {
				return true
			}
		}
	case *AssignStatement:
		return expressionWrites(s.Value)
	}
	return false
}

func expressionWrites(expr Expr) bool {
	switch e := expr.(type) {
	case *CallExpr:
		if member, ok := e.Callee.(*MemberExpr); ok {
			if writeMethods[member.Property] {
				return true
			}
			if member.Property == "aggregate" && aggregateNeedsWrite(e.Args) {
				return true
			}
		}
		if expressionWrites(e.Callee) {
			return true
		}
		for _, arg := range e.Args {
			if expressionWrites(arg) {
				return true
			}
		}
	case *ObjectExpr:
		for _, entry := range e.Entries {
			if expressionWrites(entry.Value) {
				return true
			}
		}
	case *ArrayExpr:
		for _, item := range e.Items {
			if expressionWrites(item) {
				return true
			}
		}
	case *MemberExpr:
		return expressionWrites(e.Object)
	case *IndexExpr:
		return expressionWrites(e.Object) || expressionWrites(e.Index)
	case *BinaryExpr:
		return expressionWrites(e.Left) || expressionWrites(e.Right)
	case *UnaryExpr:
		return expressionWrites(e.Operand)
	case *ConditionalExpr:
		return expressionWrites(e.Cond) || expressionWrites(e.Then) || expressionWrites(e.Else)
	case *NewExpr:
		for _, arg := range e.Args {
			if expressionWrites(arg) {
				return true
			}
		}
	}
	return false
}

func aggregateNeedsWrite(args []Expr) bool {
	if len(args) == 0 {
		return false
	}
	// A dynamic pipeline value (for example a variable) cannot be proven
	// read-only statically, so conservatively require write permission.
	arr, ok := args[0].(*ArrayExpr)
	if !ok {
		return true
	}
	return expressionHasOutStage(arr)
}

func expressionHasOutStage(expr Expr) bool {
	arr, ok := expr.(*ArrayExpr)
	if !ok {
		return false
	}
	for _, item := range arr.Items {
		if doc, ok := item.(*ObjectExpr); ok {
			for _, entry := range doc.Entries {
				if entry.Key == "$out" || entry.Key == "$merge" {
					return true
				}
			}
		}
	}
	return false
}

func (r *Runner) limit() int64 {
	limit := r.DefaultLimit
	if limit <= 0 {
		limit = 50
	}
	if r.MaxLimit > 0 && limit > r.MaxLimit {
		limit = r.MaxLimit
	}
	return limit
}

// Run executes every top-level statement in order and stops at the first error.
func (r *Runner) Run(ctx context.Context, stmts []Statement) []Result {
	rt := &runtime{
		ctx:      ctx,
		runner:   r,
		env:      newEnv(nil),
		db:       r.DB,
		maxSteps: r.MaxSteps,
	}
	if rt.maxSteps <= 0 {
		rt.maxSteps = defaultMaxSteps
	}
	results := make([]Result, 0, len(stmts))
	for _, stmt := range stmts {
		if err := rt.tick(); err != nil {
			results = append(results, Result{Statement: stmt.source(), OK: false, Error: err.Error()})
			break
		}
		res := Result{Statement: stmt.source(), OK: true}
		value, err := rt.execStatement(stmt)
		if err != nil {
			res.OK = false
			res.Error = err.Error()
			results = append(results, res)
			break
		}
		if value == noResult {
			// Control flow and variable declarations have no printable result;
			// print output is returned separately in Runner.Stdout.
			continue
		}
		if err := rt.applyResultValue(value, &res); err != nil {
			res.OK = false
			res.Error = err.Error()
			res.Kind = ""
			res.Documents = nil
			res.Value = nil
		}
		results = append(results, res)
	}
	r.Stdout = append([]string(nil), rt.stdout...)
	return results
}

type env struct {
	vars   map[string]any
	consts map[string]bool
	parent *env
}

func newEnv(parent *env) *env {
	return &env{vars: map[string]any{}, consts: map[string]bool{}, parent: parent}
}

func (e *env) get(name string) (any, bool) {
	for current := e; current != nil; current = current.parent {
		if value, ok := current.vars[name]; ok {
			return value, true
		}
	}
	return nil, false
}

func (e *env) define(name string, value any, isConst bool) {
	e.vars[name] = value
	e.consts[name] = isConst
}

func (e *env) set(name string, value any) error {
	for current := e; current != nil; current = current.parent {
		if _, ok := current.vars[name]; ok {
			if current.consts[name] {
				return fmt.Errorf("cannot assign to constant %q", name)
			}
			current.vars[name] = value
			return nil
		}
	}
	e.vars[name] = value
	return nil
}

type runtime struct {
	ctx      context.Context
	runner   *Runner
	env      *env
	db       *mongo.Database
	steps    int
	maxSteps int
	stdout   []string
}

func (rt *runtime) tick() error {
	if err := rt.ctx.Err(); err != nil {
		return fmt.Errorf("script execution interrupted: %w", err)
	}
	rt.steps++
	if rt.maxSteps > 0 && rt.steps > rt.maxSteps {
		return fmt.Errorf("script exceeded the maximum execution steps (%d); check loops or reduce work", rt.maxSteps)
	}
	return nil
}

func (rt *runtime) currentDB() *mongo.Database {
	if rt.db != nil {
		return rt.db
	}
	return nil
}

func (rt *runtime) execStatement(stmt Statement) (any, error) {
	if err := rt.tick(); err != nil {
		return nil, err
	}
	switch s := stmt.(type) {
	case *UseStatement:
		if rt.db == nil {
			return nil, errors.New("no database selected")
		}
		rt.db = rt.db.Client().Database(s.Database)
		return ackResult{Value: map[string]any{"database": s.Database}}, nil
	case *VarStatement:
		names := make([]any, 0, len(s.Bindings))
		for _, binding := range s.Bindings {
			var value any
			if binding.Value != nil {
				var err error
				value, err = rt.eval(binding.Value)
				if err != nil {
					return nil, err
				}
			}
			rt.env.define(binding.Name, value, s.Kind == "const")
			names = append(names, binding.Name)
		}
		_ = names
		return noResult, nil
	case *AssignStatement:
		value, err := rt.eval(s.Value)
		if err != nil {
			return nil, err
		}
		switch s.Op {
		case "+=", "-=":
			existing, ok := rt.env.get(s.Name)
			if !ok {
				return nil, fmt.Errorf("unknown variable %q", s.Name)
			}
			op := "+"
			if s.Op == "-=" {
				op = "-"
			}
			value, err = rt.binary(op, existing, value)
			if err != nil {
				return nil, err
			}
		}
		if err := rt.env.set(s.Name, value); err != nil {
			return nil, err
		}
		return value, nil
	case *UpdateStatement:
		existing, ok := rt.env.get(s.Name)
		if !ok {
			return nil, fmt.Errorf("unknown variable %q", s.Name)
		}
		if !isNumeric(existing) {
			return nil, fmt.Errorf("operator %s expects a number", s.Op)
		}
		delta := int64(1)
		if s.Op == "--" {
			delta = -1
		}
		next, err := rt.binary("+", existing, delta)
		if err != nil {
			return nil, err
		}
		if err := rt.env.set(s.Name, next); err != nil {
			return nil, err
		}
		return next, nil
	case *ExprStatement:
		return rt.eval(s.Expr)
	case *IfStatement:
		cond, err := rt.eval(s.Cond)
		if err != nil {
			return nil, err
		}
		var body []Statement
		if truthy(cond) {
			body = s.Then
		} else {
			body = s.Else
		}
		if len(body) == 0 {
			return noResult, nil
		}
		_, err = rt.execBody(body)
		return noResult, err
	case *ForStatement:
		scope := newEnv(rt.env)
		prev := rt.env
		rt.env = scope
		defer func() { rt.env = prev }()
		if s.Init != nil {
			if _, err := rt.execStatement(s.Init); err != nil {
				return nil, err
			}
		}
		for {
			if err := rt.tick(); err != nil {
				return nil, err
			}
			if s.Cond != nil {
				cond, err := rt.eval(s.Cond)
				if err != nil {
					return nil, err
				}
				if !truthy(cond) {
					break
				}
			}
			_, err := rt.execBody(s.Body)
			if errors.Is(err, errBreak) {
				break
			}
			if !errors.Is(err, errContinue) && err != nil {
				return nil, err
			}
			if s.Update != nil {
				if _, err := rt.execStatement(s.Update); err != nil {
					return nil, err
				}
			}
		}
		return noResult, nil
	case *ForOfStatement:
		iterable, err := rt.eval(s.Iterable)
		if err != nil {
			return nil, err
		}
		items, err := rt.toIterable(iterable)
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			if err := rt.tick(); err != nil {
				return nil, err
			}
			scope := newEnv(rt.env)
			scope.define(s.Var, item, false)
			prev := rt.env
			rt.env = scope
			_, err := rt.execBody(s.Body)
			rt.env = prev
			if errors.Is(err, errBreak) {
				break
			}
			if errors.Is(err, errContinue) {
				continue
			}
			if err != nil {
				return nil, err
			}
		}
		return noResult, nil
	case *WhileStatement:
		for {
			if err := rt.tick(); err != nil {
				return nil, err
			}
			cond, err := rt.eval(s.Cond)
			if err != nil {
				return nil, err
			}
			if !truthy(cond) {
				break
			}
			_, err = rt.execBody(s.Body)
			if errors.Is(err, errBreak) {
				break
			}
			if errors.Is(err, errContinue) {
				continue
			}
			if err != nil {
				return nil, err
			}
		}
		return noResult, nil
	case *BlockStatement:
		_, err := rt.execBody(s.Body)
		return noResult, err
	case *BreakStatement:
		return nil, errBreak
	case *ContinueStatement:
		return nil, errContinue
	default:
		return nil, errors.New("unsupported statement")
	}
}

func (rt *runtime) execBody(body []Statement) (any, error) {
	scope := newEnv(rt.env)
	prev := rt.env
	rt.env = scope
	defer func() { rt.env = prev }()
	var last any = noResult
	for _, child := range body {
		value, err := rt.execStatement(child)
		if err != nil {
			return nil, err
		}
		if value != noResult {
			last = value
		}
	}
	return last, nil
}

func (rt *runtime) applyResultValue(value any, res *Result) error {
	switch v := value.(type) {
	case noResultType:
		res.Kind = "ack"
		res.Value = map[string]any{"ok": true}
	case *cursorValue:
		docs, err := rt.materializeCursor(v)
		if err != nil {
			return err
		}
		res.Kind = "documents"
		res.Documents = docs
		res.Count = int64(len(docs))
	case documentsResult:
		res.Kind = "documents"
		res.Documents = v.Documents
		res.Count = v.Count
	case writeResult:
		res.Kind = "write"
		res.Value = v.Value
	case ackResult:
		res.Kind = "ack"
		res.Value = v.Value
	case valueResult:
		res.Kind = "value"
		res.Value = v.Value
	case []bson.D:
		res.Kind = "documents"
		res.Documents = v
		res.Count = int64(len(v))
	case []any:
		if docs, ok := allDocs(v); ok {
			res.Kind = "documents"
			res.Documents = docs
			res.Count = int64(len(docs))
		} else {
			res.Kind = "value"
			res.Value = v
		}
	case nil:
		res.Kind = "value"
		res.Value = nil
	case *mongo.Database, *mongo.Collection, boundMethod:
		return errors.New("expression does not return a printable value; call a method such as find() or count()")
	default:
		res.Kind = "value"
		res.Value = value
	}
	return nil
}

func allDocs(items []any) ([]bson.D, bool) {
	if len(items) == 0 {
		return nil, false
	}
	docs := make([]bson.D, 0, len(items))
	for _, item := range items {
		doc, ok := asDoc(item)
		if !ok {
			return nil, false
		}
		docs = append(docs, doc)
	}
	return docs, true
}

func (rt *runtime) toIterable(value any) ([]any, error) {
	if cursor, ok := value.(*cursorValue); ok {
		docs, err := rt.materializeCursor(cursor)
		if err != nil {
			return nil, err
		}
		items := make([]any, len(docs))
		for i, doc := range docs {
			items[i] = doc
		}
		return items, nil
	}
	if items, ok := asArray(value); ok {
		return items, nil
	}
	if text, ok := value.(string); ok {
		items := make([]any, 0, utf8.RuneCountInString(text))
		for _, r := range text {
			items = append(items, string(r))
		}
		return items, nil
	}
	return nil, fmt.Errorf("value is not iterable in for...of loop")
}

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

func (rt *runtime) getMember(object any, property string) (any, error) {
	if object == nil {
		return nil, fmt.Errorf("cannot read property %q of null/undefined", property)
	}
	switch obj := object.(type) {
	case *mongo.Database:
		if databaseMethodNames[property] {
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

// Summary returns a short description of the operations in a script, used by
// the UI to show what will run.
func Summary(stmts []Statement) string {
	parts := make([]string, 0, len(stmts))
	for _, stmt := range stmts {
		parts = append(parts, summarizeStatement(stmt))
		if len(parts) >= 8 {
			break
		}
	}
	return strings.Join(parts, "; ")
}

func summarizeStatement(stmt Statement) string {
	switch s := stmt.(type) {
	case *UseStatement:
		return "use " + s.Database
	case *VarStatement:
		names := make([]string, len(s.Bindings))
		for i, b := range s.Bindings {
			names[i] = b.Name
		}
		return s.Kind + " " + strings.Join(names, ", ")
	case *AssignStatement:
		return s.Name + " " + s.Op + " ..."
	case *UpdateStatement:
		return s.Name + s.Op
	case *IfStatement:
		return "if"
	case *ForStatement:
		return "for (...)"
	case *ForOfStatement:
		return "for (" + s.Var + " of ...)"
	case *WhileStatement:
		return "while"
	case *BlockStatement:
		return "{ ... }"
	case *ExprStatement:
		return summarizeExpr(s.Expr)
	}
	return stmt.source()
}

func summarizeExpr(expr Expr) string {
	switch e := expr.(type) {
	case *CallExpr:
		return summarizeExpr(e.Callee)
	case *MemberExpr:
		base := summarizeExpr(e.Object)
		if base == "" {
			return e.Property
		}
		return base + "." + e.Property
	case *IdentExpr:
		return e.Name
	case *IndexExpr:
		return summarizeExpr(e.Object) + "[...]"
	}
	return "..."
}

var (
	_ = strconv.Itoa
	_ = utf8.RuneCountInString
)
