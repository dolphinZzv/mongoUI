package mongoscript

// IsWrite reports whether a script performs any write, including $out/$merge
// aggregation stages and writes nested inside control flow.
func IsWrite(stmts []Statement) bool {
	aliases := map[string]bool{}
	for _, stmt := range stmts {
		if statementWritesWithAliases(stmt, aliases) {
			return true
		}
	}
	return false
}

func statementWritesWithAliases(stmt Statement, aliases map[string]bool) bool {
	switch s := stmt.(type) {
	case *UpdateStatement:
		return false
	case *ForStatement:
		if s.Init != nil && statementWritesWithAliases(s.Init, aliases) {
			return true
		}
		if s.Cond != nil && expressionWritesWithAliases(s.Cond, aliases) {
			return true
		}
		if s.Update != nil && statementWritesWithAliases(s.Update, aliases) {
			return true
		}
		for _, child := range s.Body {
			if statementWritesWithAliases(child, aliases) {
				return true
			}
		}
	case *IfStatement:
		if expressionWritesWithAliases(s.Cond, aliases) {
			return true
		}
		for _, child := range s.Then {
			if statementWritesWithAliases(child, aliases) {
				return true
			}
		}
		for _, child := range s.Else {
			if statementWritesWithAliases(child, aliases) {
				return true
			}
		}
	case *ForOfStatement:
		if expressionWritesWithAliases(s.Iterable, aliases) {
			return true
		}
		for _, child := range s.Body {
			if statementWritesWithAliases(child, aliases) {
				return true
			}
		}
	case *WhileStatement:
		if expressionWritesWithAliases(s.Cond, aliases) {
			return true
		}
		for _, child := range s.Body {
			if statementWritesWithAliases(child, aliases) {
				return true
			}
		}
	case *BlockStatement:
		for _, child := range s.Body {
			if statementWritesWithAliases(child, aliases) {
				return true
			}
		}
	case *ExprStatement:
		return expressionWritesWithAliases(s.Expr, aliases)
	case *VarStatement:
		for _, binding := range s.Bindings {
			if binding.Value == nil {
				continue
			}
			if expressionWritesWithAliases(binding.Value, aliases) {
				return true
			}
			aliases[binding.Name] = memberMethodIsWrite(binding.Value)
		}
	case *AssignStatement:
		if expressionWritesWithAliases(s.Value, aliases) {
			return true
		}
		aliases[s.Name] = memberMethodIsWrite(s.Value)
	}
	return false
}

func memberMethodIsWrite(expr Expr) bool {
	member, ok := expr.(*MemberExpr)
	if !ok {
		return false
	}
	return methodMightWrite(member.Property, nil)
}

func expressionWritesWithAliases(expr Expr, aliases map[string]bool) bool {
	switch e := expr.(type) {
	case *CallExpr:
		if ident, ok := e.Callee.(*IdentExpr); ok && aliases[ident.Name] {
			return true
		}
		if member, ok := e.Callee.(*MemberExpr); ok {
			if methodMightWrite(member.Property, e.Args) {
				return true
			}
		}
		if expressionWritesWithAliases(e.Callee, aliases) {
			return true
		}
		for _, arg := range e.Args {
			if expressionWritesWithAliases(arg, aliases) {
				return true
			}
		}
	case *ObjectExpr:
		for _, entry := range e.Entries {
			if expressionWritesWithAliases(entry.Value, aliases) {
				return true
			}
		}
	case *ArrayExpr:
		for _, item := range e.Items {
			if expressionWritesWithAliases(item, aliases) {
				return true
			}
		}
	case *MemberExpr:
		return expressionWritesWithAliases(e.Object, aliases)
	case *IndexExpr:
		return expressionWritesWithAliases(e.Object, aliases) || expressionWritesWithAliases(e.Index, aliases)
	case *BinaryExpr:
		return expressionWritesWithAliases(e.Left, aliases) || expressionWritesWithAliases(e.Right, aliases)
	case *UnaryExpr:
		return expressionWritesWithAliases(e.Operand, aliases)
	case *ConditionalExpr:
		return expressionWritesWithAliases(e.Cond, aliases) || expressionWritesWithAliases(e.Then, aliases) || expressionWritesWithAliases(e.Else, aliases)
	case *NewExpr:
		for _, arg := range e.Args {
			if expressionWritesWithAliases(arg, aliases) {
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
