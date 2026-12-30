package mongoscript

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
			if methodMightWrite(member.Property, e.Args) {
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
