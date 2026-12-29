// Package mongoscript parses and runs a practical subset of mongosh-style
// JavaScript against a MongoDB database.
//
// Supported syntax: statements separated by newlines or semicolons, use <db>,
// const/let/var bindings, assignments, if/else, for...of, while, break/continue,
// print/printjson, literals (strings, numbers, booleans, null, arrays, objects),
// simple operators/expressions and a broad set of mongosh collection/database
// helpers including query cursors, CRUD, indexes, aggregation and bulkWrite.
// Arbitrary functions/classes are intentionally not executed.
package mongoscript

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type tokKind int

const (
	tEOF tokKind = iota
	tIdent
	tString
	tNumber
	tLBrace
	tRBrace
	tLBracket
	tRBracket
	tLParen
	tRParen
	tColon
	tComma
	tDot
	tSemi
	tQuestion
	tAssign
	tPlusAssign
	tMinusAssign
	tInc
	tDec
	tPlus
	tMinus
	tStar
	tSlash
	tPercent
	tEq
	tNeq
	tStrictEq
	tStrictNeq
	tLt
	tLte
	tGt
	tGte
	tAnd
	tOr
	tBang
)

type token struct {
	kind  tokKind
	text  string
	num   float64
	isInt bool
	pos   int
}

func (t token) String() string {
	if t.kind == tEOF {
		return "end of script"
	}
	if t.text != "" {
		return strconv.Quote(t.text)
	}
	return fmt.Sprintf("%q", t.text)
}

func lineCol(input string, pos int) (int, int) {
	if pos < 0 {
		pos = 0
	}
	if pos > len(input) {
		pos = len(input)
	}
	line, col := 1, 1
	for i := 0; i < pos; {
		r, size := utf8.DecodeRuneInString(input[i:])
		if r == '\n' {
			line++
			col = 1
		} else {
			col++
		}
		i += size
	}
	return line, col
}

func syntaxErrorf(input string, pos int, format string, args ...any) error {
	line, col := lineCol(input, pos)
	return fmt.Errorf("script syntax error at line %d, column %d: %s", line, col, fmt.Sprintf(format, args...))
}

type lexer struct {
	input string
	pos   int
}

func (l *lexer) errorf(format string, args ...any) error {
	return syntaxErrorf(l.input, l.pos, format, args...)
}

func (l *lexer) lex() ([]token, error) {
	var toks []token
	for l.pos < len(l.input) {
		c := l.input[l.pos]
		switch {
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			l.pos++
		case c == '/' && l.peekAt(1) == '/':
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
		case c == '\'' || c == '"' || c == '`':
			start := l.pos
			s, err := l.lexString(c)
			if err != nil {
				return nil, err
			}
			toks = append(toks, token{kind: tString, text: s, pos: start})
		case c >= '0' && c <= '9':
			toks = append(toks, l.lexNumber())
		case c == '$' || c == '_' || isLetter(c) || c >= utf8.RuneSelf && unicode.IsLetter(firstRune(l.input[l.pos:])):
			start := l.pos
			toks = append(toks, l.lexIdent(start))
		default:
			t, err := l.lexSymbol()
			if err != nil {
				return nil, err
			}
			toks = append(toks, t)
		}
	}
	toks = append(toks, token{kind: tEOF, pos: len(l.input)})
	return toks, nil
}

func firstRune(s string) rune {
	r, _ := utf8.DecodeRuneInString(s)
	return r
}

func (l *lexer) peekAt(offset int) byte {
	if l.pos+offset < len(l.input) {
		return l.input[l.pos+offset]
	}
	return 0
}

func isLetter(c byte) bool {
	return c < utf8.RuneSelf && (c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z')
}

func isIdentStart(c byte) bool {
	return isLetter(c) || c == '_' || c == '$'
}

func isIdentPart(c byte) bool {
	return isLetter(c) || c == '_' || c == '$' || c >= '0' && c <= '9'
}

func (l *lexer) lexIdent(start int) token {
	for l.pos < len(l.input) {
		r, size := utf8.DecodeRuneInString(l.input[l.pos:])
		if r >= utf8.RuneSelf {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				l.pos += size
				continue
			}
			break
		}
		if !isIdentPart(l.input[l.pos]) {
			break
		}
		l.pos++
	}
	return token{kind: tIdent, text: l.input[start:l.pos], pos: start}
}

func (l *lexer) lexString(quote byte) (string, error) {
	start := l.pos
	l.pos++
	var sb strings.Builder
	for l.pos < len(l.input) {
		c := l.input[l.pos]
		if c == quote {
			l.pos++
			return sb.String(), nil
		}
		if c == '\\' && l.pos+1 < len(l.input) {
			esc := l.input[l.pos+1]
			switch esc {
			case 'n':
				sb.WriteByte('\n')
			case 't':
				sb.WriteByte('\t')
			case 'r':
				sb.WriteByte('\r')
			case 'b':
				sb.WriteByte('\b')
			case 'f':
				sb.WriteByte('\f')
			case '0':
				sb.WriteByte(0)
			case '\\':
				sb.WriteByte('\\')
			case '\'':
				sb.WriteByte('\'')
			case '"':
				sb.WriteByte('"')
			case '`':
				sb.WriteByte('`')
			case 'u':
				if l.pos+5 < len(l.input) {
					if r, err := strconv.ParseUint(l.input[l.pos+2:l.pos+6], 16, 32); err == nil {
						sb.WriteRune(rune(r))
						l.pos += 6
						continue
					}
				}
				sb.WriteByte(esc)
			default:
				sb.WriteByte(esc)
			}
			l.pos += 2
			continue
		}
		sb.WriteByte(c)
		l.pos++
	}
	l.pos = start
	return "", l.errorf("unterminated string literal")
}

func (l *lexer) lexNumber() token {
	start := l.pos
	isInt := true
	for l.pos < len(l.input) && l.input[l.pos] >= '0' && l.input[l.pos] <= '9' {
		l.pos++
	}
	if l.pos < len(l.input) && l.input[l.pos] == '.' && l.pos+1 < len(l.input) && l.input[l.pos+1] >= '0' && l.input[l.pos+1] <= '9' {
		isInt = false
		l.pos++
		for l.pos < len(l.input) && l.input[l.pos] >= '0' && l.input[l.pos] <= '9' {
			l.pos++
		}
	}
	if l.pos < len(l.input) && (l.input[l.pos] == 'e' || l.input[l.pos] == 'E') {
		isInt = false
		l.pos++
		if l.pos < len(l.input) && (l.input[l.pos] == '+' || l.input[l.pos] == '-') {
			l.pos++
		}
		for l.pos < len(l.input) && l.input[l.pos] >= '0' && l.input[l.pos] <= '9' {
			l.pos++
		}
	}
	text := l.input[start:l.pos]
	n, _ := strconv.ParseFloat(text, 64)
	return token{kind: tNumber, text: text, num: n, isInt: isInt, pos: start}
}

func (l *lexer) lexSymbol() (token, error) {
	pos := l.pos
	c := l.input[l.pos]
	l.pos++
	mk := func(kind tokKind, text string) token { return token{kind: kind, text: text, pos: pos} }
	switch c {
	case '{':
		return mk(tLBrace, "{"), nil
	case '}':
		return mk(tRBrace, "}"), nil
	case '[':
		return mk(tLBracket, "["), nil
	case ']':
		return mk(tRBracket, "]"), nil
	case '(':
		return mk(tLParen, "("), nil
	case ')':
		return mk(tRParen, ")"), nil
	case ':':
		return mk(tColon, ":"), nil
	case ',':
		return mk(tComma, ","), nil
	case '.':
		return mk(tDot, "."), nil
	case ';':
		return mk(tSemi, ";"), nil
	case '?':
		return mk(tQuestion, "?"), nil
	case '+':
		if l.peekAt(0) == '+' {
			l.pos++
			return mk(tInc, "++"), nil
		}
		if l.peekAt(0) == '=' {
			l.pos++
			return mk(tPlusAssign, "+="), nil
		}
		return mk(tPlus, "+"), nil
	case '-':
		if l.peekAt(0) == '-' {
			l.pos++
			return mk(tDec, "--"), nil
		}
		if l.peekAt(0) == '=' {
			l.pos++
			return mk(tMinusAssign, "-="), nil
		}
		return mk(tMinus, "-"), nil
	case '*':
		return mk(tStar, "*"), nil
	case '/':
		return mk(tSlash, "/"), nil
	case '%':
		return mk(tPercent, "%"), nil
	case '=':
		if l.peekAt(0) == '=' {
			l.pos++
			if l.peekAt(0) == '=' {
				l.pos++
				return mk(tStrictEq, "==="), nil
			}
			return mk(tEq, "=="), nil
		}
		return mk(tAssign, "="), nil
	case '!':
		if l.peekAt(0) == '=' {
			l.pos++
			if l.peekAt(0) == '=' {
				l.pos++
				return mk(tStrictNeq, "!=="), nil
			}
			return mk(tNeq, "!="), nil
		}
		return mk(tBang, "!"), nil
	case '<':
		if l.peekAt(0) == '=' {
			l.pos++
			return mk(tLte, "<="), nil
		}
		return mk(tLt, "<"), nil
	case '>':
		if l.peekAt(0) == '=' {
			l.pos++
			return mk(tGte, ">="), nil
		}
		return mk(tGt, ">"), nil
	case '&':
		if l.peekAt(0) == '&' {
			l.pos++
			return mk(tAnd, "&&"), nil
		}
	case '|':
		if l.peekAt(0) == '|' {
			l.pos++
			return mk(tOr, "||"), nil
		}
	}
	l.pos = pos
	r, _ := utf8.DecodeRuneInString(l.input[pos:])
	if unicode.IsLetter(r) {
		return l.lexIdent(pos), nil
	}
	return token{}, l.errorf("unexpected character %q", c)
}
