package mongoscript

import (
	"math"
	"strconv"
	"strings"
)

// Statement is one parsed top-level or nested command.
type Statement interface {
	stmtNode()
	source() string
}

// Expr is a parsed JavaScript-like expression.
type Expr interface {
	exprNode()
	exprPos() int
}

type UseStatement struct {
	Database   string
	SourceText string
}

func (s *UseStatement) stmtNode()      {}
func (s *UseStatement) source() string { return s.SourceText }

type ExprStatement struct {
	Expr       Expr
	SourceText string
}

func (s *ExprStatement) stmtNode()      {}
func (s *ExprStatement) source() string { return s.SourceText }

type VarBinding struct {
	Name  string
	Value Expr
}

type VarStatement struct {
	Kind       string // const | let | var
	Bindings   []VarBinding
	SourceText string
}

func (s *VarStatement) stmtNode()      {}
func (s *VarStatement) source() string { return s.SourceText }

type AssignStatement struct {
	Name       string
	Op         string // = | += | -=
	Value      Expr
	SourceText string
}

func (s *AssignStatement) stmtNode()      {}
func (s *AssignStatement) source() string { return s.SourceText }

type UpdateStatement struct {
	Name       string
	Op         string // ++ | --
	Prefix     bool
	SourceText string
}

func (s *UpdateStatement) stmtNode()      {}
func (s *UpdateStatement) source() string { return s.SourceText }

type IfStatement struct {
	Cond       Expr
	Then       []Statement
	Else       []Statement
	SourceText string
}

func (s *IfStatement) stmtNode()      {}
func (s *IfStatement) source() string { return s.SourceText }

type ForStatement struct {
	Init       Statement
	Cond       Expr
	Update     Statement
	Body       []Statement
	SourceText string
}

func (s *ForStatement) stmtNode()      {}
func (s *ForStatement) source() string { return s.SourceText }

type ForOfStatement struct {
	Var        string
	Iterable   Expr
	Body       []Statement
	SourceText string
}

func (s *ForOfStatement) stmtNode()      {}
func (s *ForOfStatement) source() string { return s.SourceText }

type WhileStatement struct {
	Cond       Expr
	Body       []Statement
	SourceText string
}

func (s *WhileStatement) stmtNode()      {}
func (s *WhileStatement) source() string { return s.SourceText }

type BlockStatement struct {
	Body       []Statement
	SourceText string
}

func (s *BlockStatement) stmtNode()      {}
func (s *BlockStatement) source() string { return s.SourceText }

type BreakStatement struct{ SourceText string }

func (s *BreakStatement) stmtNode()      {}
func (s *BreakStatement) source() string { return s.SourceText }

type ContinueStatement struct{ SourceText string }

func (s *ContinueStatement) stmtNode()      {}
func (s *ContinueStatement) source() string { return s.SourceText }

// --- expressions -----------------------------------------------------------

type LiteralExpr struct {
	Value any
	Pos   int
}

func (e *LiteralExpr) exprNode()    {}
func (e *LiteralExpr) exprPos() int { return e.Pos }

type IdentExpr struct {
	Name string
	Pos  int
}

func (e *IdentExpr) exprNode()    {}
func (e *IdentExpr) exprPos() int { return e.Pos }

type ObjectEntry struct {
	Key   string
	Value Expr
}

type ObjectExpr struct {
	Entries []ObjectEntry
	Pos     int
}

func (e *ObjectExpr) exprNode()    {}
func (e *ObjectExpr) exprPos() int { return e.Pos }

type ArrayExpr struct {
	Items []Expr
	Pos   int
}

func (e *ArrayExpr) exprNode()    {}
func (e *ArrayExpr) exprPos() int { return e.Pos }

type MemberExpr struct {
	Object   Expr
	Property string
	Pos      int
}

func (e *MemberExpr) exprNode()    {}
func (e *MemberExpr) exprPos() int { return e.Pos }

type IndexExpr struct {
	Object Expr
	Index  Expr
	Pos    int
}

func (e *IndexExpr) exprNode()    {}
func (e *IndexExpr) exprPos() int { return e.Pos }

type CallExpr struct {
	Callee Expr
	Args   []Expr
	Pos    int
}

func (e *CallExpr) exprNode()    {}
func (e *CallExpr) exprPos() int { return e.Pos }

type NewExpr struct {
	Name string
	Args []Expr
	Pos  int
}

func (e *NewExpr) exprNode()    {}
func (e *NewExpr) exprPos() int { return e.Pos }

type UnaryExpr struct {
	Op      string
	Operand Expr
	Pos     int
}

func (e *UnaryExpr) exprNode()    {}
func (e *UnaryExpr) exprPos() int { return e.Pos }

type BinaryExpr struct {
	Left  Expr
	Op    string
	Right Expr
	Pos   int
}

func (e *BinaryExpr) exprNode()    {}
func (e *BinaryExpr) exprPos() int { return e.Pos }

type ConditionalExpr struct {
	Cond Expr
	Then Expr
	Else Expr
	Pos  int
}

func (e *ConditionalExpr) exprNode()    {}
func (e *ConditionalExpr) exprPos() int { return e.Pos }

// --- parser ----------------------------------------------------------------

type parser struct {
	src  string
	toks []token
	pos  int
}

// Parse turns a script into a list of statements. It accepts an empty script.
func Parse(input string) ([]Statement, error) {
	toks, err := (&lexer{input: input}).lex()
	if err != nil {
		return nil, err
	}
	p := &parser{src: input, toks: toks}
	return p.parseProgram()
}

func ParseStatements(input string) ([]Statement, error) { return Parse(input) }

func (p *parser) peek() token { return p.toks[p.pos] }
func (p *parser) peekAt(offset int) token {
	idx := p.pos + offset
	if idx >= len(p.toks) {
		return token{kind: tEOF, pos: len(p.src)}
	}
	return p.toks[idx]
}
func (p *parser) next() token {
	t := p.toks[p.pos]
	if p.pos < len(p.toks)-1 {
		p.pos++
	}
	return t
}
func (p *parser) atEOF() bool { return p.peek().kind == tEOF }
func (p *parser) errorf(format string, args ...any) error {
	return syntaxErrorf(p.src, p.peek().pos, format, args...)
}
func (p *parser) errorAt(pos int, format string, args ...any) error {
	return syntaxErrorf(p.src, pos, format, args...)
}
func (p *parser) expect(kind tokKind, what string) (token, error) {
	t := p.peek()
	if t.kind != kind {
		return token{}, p.errorf("expected %s, got %s", what, t)
	}
	p.next()
	return t, nil
}
func (p *parser) matchKind(kind tokKind) (token, bool) {
	if p.peek().kind == kind {
		return p.next(), true
	}
	return token{}, false
}
func (p *parser) matchIdent(word string) bool {
	t := p.peek()
	if t.kind == tIdent && t.text == word {
		p.next()
		return true
	}
	return false
}
func (p *parser) sourceFrom(start int) string {
	end := p.peek().pos
	if end < start {
		end = start
	}
	if end > len(p.src) {
		end = len(p.src)
	}
	// Include a trailing semicolon if the parser stopped before consuming it.
	trimmed := strings.TrimSpace(p.src[start:end])
	if strings.HasSuffix(trimmed, ";") {
		trimmed = strings.TrimSpace(strings.TrimSuffix(trimmed, ";"))
	}
	return trimmed
}

func (p *parser) parseProgram() ([]Statement, error) {
	var stmts []Statement
	for !p.atEOF() {
		for p.peek().kind == tSemi {
			p.next()
		}
		if p.atEOF() {
			break
		}
		stmt, err := p.parseStatement()
		if err != nil {
			return nil, err
		}
		stmts = append(stmts, stmt)
		if p.peek().kind == tSemi {
			p.next()
		}
	}
	return stmts, nil
}

func (p *parser) parseStatement() (Statement, error) {
	t := p.peek()
	if t.kind == tLBrace {
		return p.parseBlock()
	}
	if t.kind == tInc || t.kind == tDec {
		return p.parseUpdate(true)
	}
	if t.kind == tIdent {
		switch t.text {
		case "use":
			return p.parseUse()
		case "const", "let", "var":
			return p.parseVar()
		case "if":
			return p.parseIf()
		case "for":
			return p.parseFor()
		case "while":
			return p.parseWhile()
		case "break":
			p.next()
			return &BreakStatement{SourceText: "break"}, nil
		case "continue":
			p.next()
			return &ContinueStatement{SourceText: "continue"}, nil
		case "function", "class", "return", "throw", "try", "catch", "switch", "do":
			return nil, p.errorAt(t.pos, "%s is not supported in this script subset", t.text)
		}
		if isAssignOperator(p.peekAt(1).kind) {
			return p.parseAssign()
		}
		if p.peekAt(1).kind == tInc || p.peekAt(1).kind == tDec {
			return p.parseUpdate(false)
		}
	}
	start := t.pos
	expr, err := p.parseExpression()
	if err != nil {
		return nil, err
	}
	return &ExprStatement{Expr: expr, SourceText: p.sourceFrom(start)}, nil
}

func isAssignOperator(kind tokKind) bool {
	return kind == tAssign || kind == tPlusAssign || kind == tMinusAssign
}

func (p *parser) parseUse() (Statement, error) {
	start := p.peek().pos
	p.next() // use
	t := p.peek()
	var name string
	switch t.kind {
	case tIdent, tString:
		name = t.text
		p.next()
	default:
		return nil, p.errorf("use expects a database name")
	}
	return &UseStatement{Database: name, SourceText: p.sourceFrom(start)}, nil
}

func (p *parser) parseVar() (Statement, error) {
	start := p.peek().pos
	kind := p.next().text
	stmt := &VarStatement{Kind: kind}
	for {
		nameTok, err := p.expect(tIdent, "a variable name")
		if err != nil {
			return nil, err
		}
		if isReservedIdent(nameTok.text) {
			return nil, p.errorAt(nameTok.pos, "invalid variable name %q", nameTok.text)
		}
		binding := VarBinding{Name: nameTok.text}
		if p.peek().kind == tAssign {
			p.next()
			value, err := p.parseExpression()
			if err != nil {
				return nil, err
			}
			binding.Value = value
		} else if kind == "const" {
			return nil, p.errorAt(nameTok.pos, "const %s requires an initializer", nameTok.text)
		}
		stmt.Bindings = append(stmt.Bindings, binding)
		if p.peek().kind != tComma {
			break
		}
		p.next()
	}
	stmt.SourceText = p.sourceFrom(start)
	return stmt, nil
}

func (p *parser) parseAssign() (Statement, error) {
	start := p.peek().pos
	nameTok := p.next()
	opTok := p.next()
	op := "="
	switch opTok.kind {
	case tPlusAssign:
		op = "+="
	case tMinusAssign:
		op = "-="
	}
	value, err := p.parseExpression()
	if err != nil {
		return nil, err
	}
	return &AssignStatement{Name: nameTok.text, Op: op, Value: value, SourceText: p.sourceFrom(start)}, nil
}

func (p *parser) parseUpdate(prefix bool) (Statement, error) {
	start := p.peek().pos
	op := "++"
	if p.peek().kind == tDec {
		op = "--"
	}
	if prefix {
		p.next()
		nameTok, err := p.expect(tIdent, "a variable name")
		if err != nil {
			return nil, err
		}
		return &UpdateStatement{Name: nameTok.text, Op: op, Prefix: true, SourceText: p.sourceFrom(start)}, nil
	}
	nameTok := p.next()
	p.next() // ++ or --
	return &UpdateStatement{Name: nameTok.text, Op: op, SourceText: p.sourceFrom(start)}, nil
}

func (p *parser) parseIf() (Statement, error) {
	start := p.peek().pos
	p.next() // if
	if _, err := p.expect(tLParen, "("); err != nil {
		return nil, err
	}
	cond, err := p.parseExpression()
	if err != nil {
		return nil, err
	}
	if _, err := p.expect(tRParen, ")"); err != nil {
		return nil, err
	}
	thenStmts, err := p.parseBody()
	if err != nil {
		return nil, err
	}
	var elseStmts []Statement
	if p.matchIdent("else") {
		if p.peek().kind == tIdent && p.peek().text == "if" {
			nested, err := p.parseIf()
			if err != nil {
				return nil, err
			}
			elseStmts = []Statement{nested}
		} else {
			elseStmts, err = p.parseBody()
			if err != nil {
				return nil, err
			}
		}
	}
	return &IfStatement{Cond: cond, Then: thenStmts, Else: elseStmts, SourceText: p.sourceFrom(start)}, nil
}

func (p *parser) parseBody() ([]Statement, error) {
	if p.peek().kind == tLBrace {
		block, err := p.parseBlock()
		if err != nil {
			return nil, err
		}
		return block.(*BlockStatement).Body, nil
	}
	stmt, err := p.parseStatement()
	if err != nil {
		return nil, err
	}
	return []Statement{stmt}, nil
}

func (p *parser) parseBlock() (Statement, error) {
	start := p.peek().pos
	if _, err := p.expect(tLBrace, "{"); err != nil {
		return nil, err
	}
	var body []Statement
	for !p.atEOF() && p.peek().kind != tRBrace {
		for p.peek().kind == tSemi {
			p.next()
		}
		if p.peek().kind == tRBrace || p.atEOF() {
			break
		}
		stmt, err := p.parseStatement()
		if err != nil {
			return nil, err
		}
		body = append(body, stmt)
		if p.peek().kind == tSemi {
			p.next()
		}
	}
	if _, err := p.expect(tRBrace, "}"); err != nil {
		return nil, err
	}
	return &BlockStatement{Body: body, SourceText: p.sourceFrom(start)}, nil
}

func (p *parser) parseFor() (Statement, error) {
	start := p.peek().pos
	p.next() // for
	if _, err := p.expect(tLParen, "("); err != nil {
		return nil, err
	}
	if p.peek().kind == tIdent && (p.peek().text == "const" || p.peek().text == "let" || p.peek().text == "var") {
		kind := p.next().text
		nameTok, err := p.expect(tIdent, "a loop variable")
		if err != nil {
			return nil, err
		}
		if p.peek().kind == tIdent && p.peek().text == "of" {
			p.next()
			iterable, err := p.parseExpression()
			if err != nil {
				return nil, err
			}
			if _, err := p.expect(tRParen, ")"); err != nil {
				return nil, err
			}
			body, err := p.parseBody()
			if err != nil {
				return nil, err
			}
			return &ForOfStatement{Var: nameTok.text, Iterable: iterable, Body: body, SourceText: p.sourceFrom(start)}, nil
		}
		// Classic for loop: for (let i = 0; i < n; i++)
		init := &VarStatement{Kind: kind}
		binding := VarBinding{Name: nameTok.text}
		if p.peek().kind == tAssign {
			p.next()
			value, err := p.parseExpression()
			if err != nil {
				return nil, err
			}
			binding.Value = value
		}
		init.Bindings = append(init.Bindings, binding)
		for p.peek().kind == tComma {
			p.next()
			moreTok, err := p.expect(tIdent, "a variable name")
			if err != nil {
				return nil, err
			}
			more := VarBinding{Name: moreTok.text}
			if p.peek().kind == tAssign {
				p.next()
				value, err := p.parseExpression()
				if err != nil {
					return nil, err
				}
				more.Value = value
			}
			init.Bindings = append(init.Bindings, more)
		}
		if _, err := p.expect(tSemi, ";"); err != nil {
			return nil, err
		}
		return p.finishClassicFor(start, init)
	}
	var init Statement
	var err error
	if p.peek().kind != tSemi {
		init, err = p.parseStatement()
		if err != nil {
			return nil, err
		}
	}
	if _, err := p.expect(tSemi, ";"); err != nil {
		return nil, err
	}
	return p.finishClassicFor(start, init)
}

func (p *parser) finishClassicFor(start int, init Statement) (Statement, error) {
	var cond Expr
	if p.peek().kind != tSemi {
		var err error
		cond, err = p.parseExpression()
		if err != nil {
			return nil, err
		}
	}
	if _, err := p.expect(tSemi, ";"); err != nil {
		return nil, err
	}
	var update Statement
	if p.peek().kind != tRParen {
		var err error
		update, err = p.parseStatement()
		if err != nil {
			return nil, err
		}
	}
	if _, err := p.expect(tRParen, ")"); err != nil {
		return nil, err
	}
	body, err := p.parseBody()
	if err != nil {
		return nil, err
	}
	return &ForStatement{Init: init, Cond: cond, Update: update, Body: body, SourceText: p.sourceFrom(start)}, nil
}

func (p *parser) parseWhile() (Statement, error) {
	start := p.peek().pos
	p.next()
	if _, err := p.expect(tLParen, "("); err != nil {
		return nil, err
	}
	cond, err := p.parseExpression()
	if err != nil {
		return nil, err
	}
	if _, err := p.expect(tRParen, ")"); err != nil {
		return nil, err
	}
	body, err := p.parseBody()
	if err != nil {
		return nil, err
	}
	return &WhileStatement{Cond: cond, Body: body, SourceText: p.sourceFrom(start)}, nil
}

func isReservedIdent(name string) bool {
	switch name {
	case "true", "false", "null", "undefined", "Infinity", "NaN", "db":
		return true
	}
	return false
}

// --- expressions -----------------------------------------------------------

func (p *parser) parseExpression() (Expr, error) {
	return p.parseConditional()
}

func (p *parser) parseConditional() (Expr, error) {
	cond, err := p.parseOr()
	if err != nil {
		return nil, err
	}
	if p.peek().kind == tQuestion {
		pos := p.next().pos
		thenExpr, err := p.parseExpression()
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(tColon, ":"); err != nil {
			return nil, err
		}
		elseExpr, err := p.parseConditional()
		if err != nil {
			return nil, err
		}
		return &ConditionalExpr{Cond: cond, Then: thenExpr, Else: elseExpr, Pos: pos}, nil
	}
	return cond, nil
}

func (p *parser) parseOr() (Expr, error) {
	left, err := p.parseAnd()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tOr {
		op := p.next()
		right, err := p.parseAnd()
		if err != nil {
			return nil, err
		}
		left = &BinaryExpr{Left: left, Op: op.text, Right: right, Pos: op.pos}
	}
	return left, nil
}

func (p *parser) parseAnd() (Expr, error) {
	left, err := p.parseEquality()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tAnd {
		op := p.next()
		right, err := p.parseEquality()
		if err != nil {
			return nil, err
		}
		left = &BinaryExpr{Left: left, Op: op.text, Right: right, Pos: op.pos}
	}
	return left, nil
}

func (p *parser) parseEquality() (Expr, error) {
	left, err := p.parseRelational()
	if err != nil {
		return nil, err
	}
	for {
		k := p.peek().kind
		if k != tEq && k != tNeq && k != tStrictEq && k != tStrictNeq {
			break
		}
		op := p.next()
		right, err := p.parseRelational()
		if err != nil {
			return nil, err
		}
		left = &BinaryExpr{Left: left, Op: op.text, Right: right, Pos: op.pos}
	}
	return left, nil
}

func (p *parser) parseRelational() (Expr, error) {
	left, err := p.parseAdditive()
	if err != nil {
		return nil, err
	}
	for {
		k := p.peek().kind
		if k != tLt && k != tLte && k != tGt && k != tGte {
			break
		}
		op := p.next()
		right, err := p.parseAdditive()
		if err != nil {
			return nil, err
		}
		left = &BinaryExpr{Left: left, Op: op.text, Right: right, Pos: op.pos}
	}
	return left, nil
}

func (p *parser) parseAdditive() (Expr, error) {
	left, err := p.parseMultiplicative()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tPlus || p.peek().kind == tMinus {
		op := p.next()
		right, err := p.parseMultiplicative()
		if err != nil {
			return nil, err
		}
		left = &BinaryExpr{Left: left, Op: op.text, Right: right, Pos: op.pos}
	}
	return left, nil
}

func (p *parser) parseMultiplicative() (Expr, error) {
	left, err := p.parseUnary()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tStar || p.peek().kind == tSlash || p.peek().kind == tPercent {
		op := p.next()
		right, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		left = &BinaryExpr{Left: left, Op: op.text, Right: right, Pos: op.pos}
	}
	return left, nil
}

func (p *parser) parseUnary() (Expr, error) {
	t := p.peek()
	switch t.kind {
	case tBang, tMinus, tPlus:
		p.next()
		operand, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		return &UnaryExpr{Op: t.text, Operand: operand, Pos: t.pos}, nil
	case tIdent:
		if t.text == "typeof" {
			p.next()
			operand, err := p.parseUnary()
			if err != nil {
				return nil, err
			}
			return &UnaryExpr{Op: "typeof", Operand: operand, Pos: t.pos}, nil
		}
	}
	return p.parsePostfix()
}

func (p *parser) parsePostfix() (Expr, error) {
	expr, err := p.parsePrimary()
	if err != nil {
		return nil, err
	}
	for {
		switch p.peek().kind {
		case tDot:
			p.next()
			nameTok, err := p.expect(tIdent, "a property name")
			if err != nil {
				return nil, err
			}
			expr = &MemberExpr{Object: expr, Property: nameTok.text, Pos: nameTok.pos}
		case tLBracket:
			p.next()
			index, err := p.parseExpression()
			if err != nil {
				return nil, err
			}
			if _, err := p.expect(tRBracket, "]"); err != nil {
				return nil, err
			}
			expr = &IndexExpr{Object: expr, Index: index, Pos: p.peek().pos}
		case tLParen:
			pos := p.peek().pos
			args, err := p.parseCallArgs()
			if err != nil {
				return nil, err
			}
			expr = &CallExpr{Callee: expr, Args: args, Pos: pos}
		default:
			return expr, nil
		}
	}
}

func (p *parser) parseCallArgs() ([]Expr, error) {
	if _, err := p.expect(tLParen, "("); err != nil {
		return nil, err
	}
	args := []Expr{}
	if p.peek().kind == tRParen {
		p.next()
		return args, nil
	}
	for {
		arg, err := p.parseExpression()
		if err != nil {
			return nil, err
		}
		args = append(args, arg)
		switch p.peek().kind {
		case tComma:
			p.next()
			if p.peek().kind == tRParen {
				p.next()
				return args, nil
			}
		case tRParen:
			p.next()
			return args, nil
		default:
			return nil, p.errorf("expected ',' or ')', got %s", p.peek())
		}
	}
}

func (p *parser) parsePrimary() (Expr, error) {
	t := p.peek()
	switch t.kind {
	case tString:
		p.next()
		return &LiteralExpr{Value: t.text, Pos: t.pos}, nil
	case tNumber:
		p.next()
		return &LiteralExpr{Value: numberValue(t), Pos: t.pos}, nil
	case tLParen:
		p.next()
		expr, err := p.parseExpression()
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(tRParen, ")"); err != nil {
			return nil, err
		}
		return expr, nil
	case tLBrace:
		return p.parseObject()
	case tLBracket:
		return p.parseArray()
	case tIdent:
		if t.text == "new" {
			p.next()
			nameTok, err := p.expect(tIdent, "a constructor name")
			if err != nil {
				return nil, err
			}
			args := []Expr{}
			if p.peek().kind == tLParen {
				args, err = p.parseCallArgs()
				if err != nil {
					return nil, err
				}
			}
			return &NewExpr{Name: nameTok.text, Args: args, Pos: t.pos}, nil
		}
		p.next()
		switch t.text {
		case "true":
			return &LiteralExpr{Value: true, Pos: t.pos}, nil
		case "false":
			return &LiteralExpr{Value: false, Pos: t.pos}, nil
		case "null", "undefined":
			return &LiteralExpr{Value: nil, Pos: t.pos}, nil
		case "Infinity":
			return &LiteralExpr{Value: mathInf(1), Pos: t.pos}, nil
		case "NaN":
			return &LiteralExpr{Value: mathNaN(), Pos: t.pos}, nil
		}
		return &IdentExpr{Name: t.text, Pos: t.pos}, nil
	default:
		return nil, p.errorf("unexpected %s where a value was expected", t)
	}
}

func (p *parser) parseObject() (Expr, error) {
	pos := p.peek().pos
	if _, err := p.expect(tLBrace, "{"); err != nil {
		return nil, err
	}
	obj := &ObjectExpr{Pos: pos}
	if p.peek().kind == tRBrace {
		p.next()
		return obj, nil
	}
	for {
		keyTok := p.peek()
		var key string
		switch keyTok.kind {
		case tIdent, tString:
			key = keyTok.text
			p.next()
		case tNumber:
			key = keyTok.text
			p.next()
		default:
			return nil, p.errorf("expected an object key, got %s", keyTok)
		}
		var value Expr
		if p.peek().kind == tColon {
			p.next()
			var err error
			value, err = p.parseExpression()
			if err != nil {
				return nil, err
			}
		} else if keyTok.kind == tIdent {
			// Shorthand property: { name } -> { name: name }
			value = &IdentExpr{Name: key, Pos: keyTok.pos}
		} else {
			return nil, p.errorf("expected ':' after object key")
		}
		obj.Entries = append(obj.Entries, ObjectEntry{Key: key, Value: value})
		switch p.peek().kind {
		case tComma:
			p.next()
			if p.peek().kind == tRBrace {
				p.next()
				return obj, nil
			}
		case tRBrace:
			p.next()
			return obj, nil
		default:
			return nil, p.errorf("expected ',' or '}', got %s", p.peek())
		}
	}
}

func (p *parser) parseArray() (Expr, error) {
	pos := p.peek().pos
	if _, err := p.expect(tLBracket, "["); err != nil {
		return nil, err
	}
	arr := &ArrayExpr{Pos: pos}
	if p.peek().kind == tRBracket {
		p.next()
		return arr, nil
	}
	for {
		item, err := p.parseExpression()
		if err != nil {
			return nil, err
		}
		arr.Items = append(arr.Items, item)
		switch p.peek().kind {
		case tComma:
			p.next()
			if p.peek().kind == tRBracket {
				p.next()
				return arr, nil
			}
		case tRBracket:
			p.next()
			return arr, nil
		default:
			return nil, p.errorf("expected ',' or ']', got %s", p.peek())
		}
	}
}

func numberValue(t token) any {
	if t.isInt {
		if n, err := strconv.ParseInt(t.text, 10, 64); err == nil {
			return n
		}
	}
	return t.num
}

func mathInf(sign int) float64 {
	if sign < 0 {
		return math.Inf(-1)
	}
	return math.Inf(1)
}

func mathNaN() float64 { return math.NaN() }
