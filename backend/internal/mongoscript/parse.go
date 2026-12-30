package mongoscript

import (
	"strings"
)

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
