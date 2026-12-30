package mongoscript

import (
	"strings"
)

// Summary returns a short description of the operations in a script, used by
// the UI to show what will run. Method names and write annotations come from
// the same registry that drives execution and IsWrite.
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
		if member, ok := e.Callee.(*MemberExpr); ok {
			name := summarizeExpr(member.Object)
			if name == "" {
				name = member.Property
			} else {
				name += "." + member.Property
			}
			if len(methodsByName[member.Property]) > 0 {
				if methodMightWrite(member.Property, e.Args) {
					name += " [write]"
				}
				if spec := methodsByName[member.Property][0]; spec.Summary != "" {
					name += " — " + spec.Summary
				}
			}
			return name + "()"
		}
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
