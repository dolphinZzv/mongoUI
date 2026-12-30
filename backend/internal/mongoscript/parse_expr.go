package mongoscript

import (
	"math"
	"strconv"
)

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
