package sqlmongo

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"
)

// --- tokens -----------------------------------------------------------------

type tokKind int

const (
	tokEOF tokKind = iota
	tokIdent
	tokString
	tokNumber
	tokKeyword
	tokStar
	tokComma
	tokLParen
	tokRParen
	tokDot
	tokOp
)

type token struct {
	kind tokKind
	text string
	num  float64
	pos  int
}

var keywords = map[string]bool{
	"SELECT": true, "DISTINCT": true, "FROM": true, "WHERE": true,
	"GROUP": true, "BY": true, "HAVING": true, "ORDER": true,
	"ASC": true, "DESC": true, "LIMIT": true, "OFFSET": true,
	"AND": true, "OR": true, "NOT": true, "IN": true, "LIKE": true,
	"IS": true, "NULL": true, "TRUE": true, "FALSE": true, "AS": true,
	"JOIN": true, "INNER": true, "LEFT": true, "OUTER": true, "ON": true,
}

func isIdentStart(c byte) bool {
	return c == '_' || c == '$' || unicode.IsLetter(rune(c))
}

func isIdentPart(c byte) bool {
	return c == '_' || c == '$' || unicode.IsLetter(rune(c)) || unicode.IsDigit(rune(c))
}

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

type lexer struct {
	input string
	pos   int
}

func (l *lexer) errorf(format string, args ...any) error {
	return fmt.Errorf("SQL syntax error at position %d: %s", l.pos, fmt.Sprintf(format, args...))
}

func (l *lexer) lex() ([]token, error) {
	var toks []token
	for l.pos < len(l.input) {
		c := l.input[l.pos]
		switch {
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			l.pos++
		case c == '-' && l.peekAt(1) == '-':
			for l.pos < len(l.input) && l.input[l.pos] != '\n' {
				l.pos++
			}
		case c == '/' && l.peekAt(1) == '*':
			l.pos += 2
			for l.pos+1 < len(l.input) && !(l.input[l.pos] == '*' && l.input[l.pos+1] == '/') {
				l.pos++
			}
			if l.pos+1 >= len(l.input) {
				return nil, l.errorf("unterminated comment")
			}
			l.pos += 2
		case c == '\'' || c == '"':
			s, err := l.lexString(c)
			if err != nil {
				return nil, err
			}
			toks = append(toks, token{kind: tokString, text: s, pos: l.pos})
		case c == '`':
			l.pos++
			start := l.pos
			for l.pos < len(l.input) && l.input[l.pos] != '`' {
				l.pos++
			}
			if l.pos >= len(l.input) {
				return nil, l.errorf("unterminated quoted identifier")
			}
			toks = append(toks, token{kind: tokIdent, text: l.input[start:l.pos], pos: start})
			l.pos++
		case isDigit(c) || (c == '.' && isDigit(l.peekAt(1))):
			toks = append(toks, l.lexNumber())
		case isIdentStart(c):
			start := l.pos
			for l.pos < len(l.input) && isIdentPart(l.input[l.pos]) {
				l.pos++
			}
			word := l.input[start:l.pos]
			upper := strings.ToUpper(word)
			if keywords[upper] {
				toks = append(toks, token{kind: tokKeyword, text: upper, pos: start})
			} else {
				toks = append(toks, token{kind: tokIdent, text: word, pos: start})
			}
		default:
			t, err := l.lexSymbol()
			if err != nil {
				return nil, err
			}
			toks = append(toks, t)
		}
	}
	toks = append(toks, token{kind: tokEOF, pos: len(l.input)})
	return toks, nil
}

func (l *lexer) peekAt(offset int) byte {
	if l.pos+offset < len(l.input) {
		return l.input[l.pos+offset]
	}
	return 0
}

func (l *lexer) lexString(quote byte) (string, error) {
	l.pos++
	var sb strings.Builder
	for l.pos < len(l.input) {
		c := l.input[l.pos]
		if c == quote {
			if l.peekAt(1) == quote {
				sb.WriteByte(quote)
				l.pos += 2
				continue
			}
			l.pos++
			return sb.String(), nil
		}
		if c == '\\' && l.pos+1 < len(l.input) {
			sb.WriteByte(l.input[l.pos+1])
			l.pos += 2
			continue
		}
		sb.WriteByte(c)
		l.pos++
	}
	return "", l.errorf("unterminated string literal")
}

func (l *lexer) lexNumber() token {
	start := l.pos
	for l.pos < len(l.input) && (isDigit(l.input[l.pos]) || l.input[l.pos] == '.') {
		l.pos++
	}
	if l.pos < len(l.input) && (l.input[l.pos] == 'e' || l.input[l.pos] == 'E') {
		l.pos++
		if l.pos < len(l.input) && (l.input[l.pos] == '+' || l.input[l.pos] == '-') {
			l.pos++
		}
		for l.pos < len(l.input) && isDigit(l.input[l.pos]) {
			l.pos++
		}
	}
	text := l.input[start:l.pos]
	n, _ := strconv.ParseFloat(text, 64)
	return token{kind: tokNumber, text: text, num: n, pos: start}
}

func (l *lexer) lexSymbol() (token, error) {
	pos := l.pos
	switch c := l.input[l.pos]; c {
	case '*':
		l.pos++
		return token{kind: tokStar, text: "*", pos: pos}, nil
	case ',':
		l.pos++
		return token{kind: tokComma, text: ",", pos: pos}, nil
	case '(':
		l.pos++
		return token{kind: tokLParen, text: "(", pos: pos}, nil
	case ')':
		l.pos++
		return token{kind: tokRParen, text: ")", pos: pos}, nil
	case '.':
		l.pos++
		return token{kind: tokDot, text: ".", pos: pos}, nil
	case '=':
		l.pos++
		return token{kind: tokOp, text: "=", pos: pos}, nil
	case '!':
		if l.peekAt(1) == '=' {
			l.pos += 2
			return token{kind: tokOp, text: "!=", pos: pos}, nil
		}
		return token{}, l.errorf("unexpected '!' (did you mean != ?)")
	case '<':
		if l.peekAt(1) == '=' {
			l.pos += 2
			return token{kind: tokOp, text: "<=", pos: pos}, nil
		}
		if l.peekAt(1) == '>' {
			l.pos += 2
			return token{kind: tokOp, text: "<>", pos: pos}, nil
		}
		l.pos++
		return token{kind: tokOp, text: "<", pos: pos}, nil
	case '>':
		if l.peekAt(1) == '=' {
			l.pos += 2
			return token{kind: tokOp, text: ">=", pos: pos}, nil
		}
		l.pos++
		return token{kind: tokOp, text: ">", pos: pos}, nil
	default:
		return token{}, l.errorf("unexpected character %q", c)
	}
}
