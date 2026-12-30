package mongoscript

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
