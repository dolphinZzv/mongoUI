package sqlmongo

// --- AST --------------------------------------------------------------------

// Expr is a value or boolean expression.
type Expr interface{ isExpr() }

type Literal struct{ Value any }
type ColumnRef struct{ Name string }
type StarExpr struct{}
type FuncCall struct {
	Name string
	Args []Expr
}
type BinaryExpr struct {
	Op    string
	Left  Expr
	Right Expr
}
type LogicalExpr struct {
	Op    string // AND | OR
	Left  Expr
	Right Expr
}
type NotExpr struct{ Expr Expr }
type InExpr struct {
	Expr   Expr
	Values []Expr
	Not    bool
}
type LikeExpr struct {
	Expr    Expr
	Pattern string
	Not     bool
}
type IsNullExpr struct {
	Expr Expr
	Not  bool
}

func (*Literal) isExpr()     {}
func (*ColumnRef) isExpr()   {}
func (*StarExpr) isExpr()    {}
func (*FuncCall) isExpr()    {}
func (*BinaryExpr) isExpr()  {}
func (*LogicalExpr) isExpr() {}
func (*NotExpr) isExpr()     {}
func (*InExpr) isExpr()      {}
func (*LikeExpr) isExpr()    {}
func (*IsNullExpr) isExpr()  {}

// SelectItem is one entry of the SELECT list.
type SelectItem struct {
	Expr  Expr
	Alias string
	Star  bool
}

// OrderItem is one entry of ORDER BY.
type OrderItem struct {
	Expr Expr
	Desc bool
}

// Join is one equality JOIN clause.
type Join struct {
	Collection string
	Alias      string
	Left       Expr
	Right      Expr
	LeftJoin   bool
}

// Statement is the parsed query.
type Statement struct {
	Collection string
	Alias      string
	Joins      []Join
	Distinct   bool
	Select     []SelectItem
	Where      Expr
	GroupBy    []Expr
	Having     Expr
	OrderBy    []OrderItem
	Limit      int64
	HasLimit   bool
	Offset     int64
}

// --- parser -----------------------------------------------------------------
