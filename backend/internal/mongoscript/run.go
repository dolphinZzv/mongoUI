package mongoscript

import (
	"context"
	"errors"
	"fmt"
	"unicode/utf8"

	"go.mongodb.org/mongo-driver/bson"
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
	ReadOnly     bool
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

var (
	errBreak    = errors.New("break")
	errContinue = errors.New("continue")
)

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
