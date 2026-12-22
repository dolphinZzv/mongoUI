package sqlmongo

import (
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
)

// --- WHERE -> filter --------------------------------------------------------

var comparisonOps = map[string]string{
	"=":  "$eq",
	"!=": "$ne",
	"<>": "$ne",
	">":  "$gt",
	">=": "$gte",
	"<":  "$lt",
	"<=": "$lte",
}

func buildFilter(e Expr) (bson.D, error) {
	if e == nil {
		return bson.D{}, nil
	}
	switch v := e.(type) {
	case *LogicalExpr:
		left, err := buildFilter(v.Left)
		if err != nil {
			return nil, err
		}
		right, err := buildFilter(v.Right)
		if err != nil {
			return nil, err
		}
		if v.Op == "OR" {
			return mergeLogical("$or", left, right), nil
		}
		return mergeLogical("$and", left, right), nil
	case *NotExpr:
		inner, err := buildFilter(v.Expr)
		if err != nil {
			return nil, err
		}
		return bson.D{{Key: "$nor", Value: bson.A{inner}}}, nil
	case *BinaryExpr:
		return buildComparison(v)
	case *InExpr:
		col, err := asColumn(v.Expr)
		if err != nil {
			return nil, err
		}
		values := make(bson.A, 0, len(v.Values))
		for _, value := range v.Values {
			literal, err := literalValue(value)
			if err != nil {
				return nil, err
			}
			values = append(values, literal)
		}
		op := "$in"
		if v.Not {
			op = "$nin"
		}
		return bson.D{{Key: col, Value: bson.D{{Key: op, Value: values}}}}, nil
	case *LikeExpr:
		col, err := asColumn(v.Expr)
		if err != nil {
			return nil, err
		}
		regex := likeToRegex(v.Pattern)
		if v.Not {
			return bson.D{{Key: col, Value: bson.D{{Key: "$not", Value: bson.D{{Key: "$regex", Value: regex}}}}}}, nil
		}
		return bson.D{{Key: col, Value: bson.D{{Key: "$regex", Value: regex}}}}, nil
	case *IsNullExpr:
		col, err := asColumn(v.Expr)
		if err != nil {
			return nil, err
		}
		if v.Not {
			return bson.D{{Key: col, Value: bson.D{{Key: "$ne", Value: nil}}}}, nil
		}
		return bson.D{{Key: col, Value: nil}}, nil
	}
	return nil, fmt.Errorf("unsupported WHERE expression")
}

func buildComparison(v *BinaryExpr) (bson.D, error) {
	op, ok := comparisonOps[v.Op]
	if !ok {
		return nil, fmt.Errorf("unsupported operator %q", v.Op)
	}
	if col, err := asColumn(v.Left); err == nil {
		if literal, err := literalValue(v.Right); err == nil {
			if op == "$eq" {
				return bson.D{{Key: col, Value: literal}}, nil
			}
			return bson.D{{Key: col, Value: bson.D{{Key: op, Value: literal}}}}, nil
		}
	}
	// Field-to-field comparison (or non-literal operands): use $expr.
	left, err := exprFieldValue(v.Left)
	if err != nil {
		return nil, err
	}
	right, err := exprFieldValue(v.Right)
	if err != nil {
		return nil, err
	}
	return bson.D{{Key: "$expr", Value: bson.D{{Key: op, Value: bson.A{left, right}}}}}, nil
}

func mergeLogical(op string, docs ...bson.D) bson.D {
	parts := bson.A{}
	for _, doc := range docs {
		if len(doc) == 1 && doc[0].Key == op {
			if arr, ok := doc[0].Value.(bson.A); ok {
				parts = append(parts, arr...)
				continue
			}
		}
		parts = append(parts, doc)
	}
	return bson.D{{Key: op, Value: parts}}
}

// likeToRegex converts a SQL LIKE pattern to an anchored regex string.
func likeToRegex(pattern string) string {
	var sb strings.Builder
	sb.WriteString("^")
	for i := 0; i < len(pattern); i++ {
		c := pattern[i]
		switch c {
		case '%':
			sb.WriteString(".*")
		case '_':
			sb.WriteString(".")
		case '\\':
			if i+1 < len(pattern) {
				i++
				sb.WriteString(quoteRegexByte(pattern[i]))
			}
		default:
			sb.WriteString(quoteRegexByte(c))
		}
	}
	sb.WriteString("$")
	return sb.String()
}

func quoteRegexByte(c byte) string {
	switch c {
	case '.', '+', '*', '?', '(', ')', '|', '[', ']', '{', '}', '^', '$', '\\':
		return "\\" + string(c)
	default:
		return string(c)
	}
}

// --- find projection / sort -------------------------------------------------

// outputName flattens dotted field names into result column names; the result
// grid and API clients use top-level keys.
func outputName(column, alias string) string {
	name := alias
	if name == "" {
		name = column
	}
	return strings.ReplaceAll(name, ".", "_")
}

func buildProjection(items []SelectItem) (bson.D, []string, error) {
	if len(items) == 1 && items[0].Star {
		return nil, nil, nil
	}
	projection := bson.D{}
	columns := make([]string, 0, len(items))
	includeID := false
	for _, item := range items {
		if item.Star {
			return nil, nil, fmt.Errorf("cannot mix * with other columns")
		}
		col, err := asColumn(item.Expr)
		if err != nil {
			return nil, nil, err
		}
		projection = append(projection, bson.E{Key: col, Value: 1})
		columns = append(columns, col)
		if col == "_id" {
			includeID = true
		}
	}
	if !includeID {
		projection = append(bson.D{{Key: "_id", Value: 0}}, projection...)
	}
	return projection, columns, nil
}

func buildSort(items []OrderItem) (bson.D, error) {
	var sort bson.D
	for _, item := range items {
		col, err := asColumn(item.Expr)
		if err != nil {
			return nil, err
		}
		dir := 1
		if item.Desc {
			dir = -1
		}
		sort = append(sort, bson.E{Key: col, Value: dir})
	}
	return sort, nil
}

func buildOutputSort(items []OrderItem, names map[string]string) (bson.D, error) {
	var sort bson.D
	for _, item := range items {
		col, err := asColumn(item.Expr)
		if err != nil {
			return nil, err
		}
		name := names[col]
		if name == "" {
			name = col
		}
		dir := 1
		if item.Desc {
			dir = -1
		}
		sort = append(sort, bson.E{Key: name, Value: dir})
	}
	return sort, nil
}

// stripAlias removes a table alias prefix from a column reference.
func stripAlias(e Expr, alias string) Expr {
	switch v := e.(type) {
	case nil:
		return nil
	case *ColumnRef:
		if strings.HasPrefix(v.Name, alias+".") {
			return &ColumnRef{Name: strings.TrimPrefix(v.Name, alias+".")}
		}
		return v
	case *FuncCall:
		args := make([]Expr, len(v.Args))
		for i, arg := range v.Args {
			args[i] = stripAlias(arg, alias)
		}
		return &FuncCall{Name: v.Name, Args: args}
	case *BinaryExpr:
		return &BinaryExpr{Op: v.Op, Left: stripAlias(v.Left, alias), Right: stripAlias(v.Right, alias)}
	case *LogicalExpr:
		return &LogicalExpr{Op: v.Op, Left: stripAlias(v.Left, alias), Right: stripAlias(v.Right, alias)}
	case *NotExpr:
		return &NotExpr{Expr: stripAlias(v.Expr, alias)}
	case *InExpr:
		values := make([]Expr, len(v.Values))
		for i, value := range v.Values {
			values[i] = stripAlias(value, alias)
		}
		return &InExpr{Expr: stripAlias(v.Expr, alias), Values: values, Not: v.Not}
	case *LikeExpr:
		return &LikeExpr{Expr: stripAlias(v.Expr, alias), Pattern: v.Pattern, Not: v.Not}
	case *IsNullExpr:
		return &IsNullExpr{Expr: stripAlias(v.Expr, alias), Not: v.Not}
	default:
		return e
	}
}

// buildJoinStages translates equality JOINs into $lookup + $unwind stages.
// MongoDB can only $lookup within one database, so cross-database JOINs are
// rejected with a clear error instead of silently querying the wrong collection.
func buildJoinStages(st *Statement) ([]bson.D, error) {
	var stages []bson.D
	for _, join := range st.Joins {
		if strings.Contains(join.Collection, ".") {
			return nil, fmt.Errorf("cross-database JOIN is not supported; use separate queries or a pipeline")
		}
		alias := join.Alias
		if alias == "" {
			alias = join.Collection
		}
		if strings.Contains(alias, ".") {
			return nil, fmt.Errorf("JOIN on collection %q needs an alias", join.Collection)
		}
		left, err := asColumn(join.Left)
		if err != nil {
			return nil, fmt.Errorf("JOIN ON left side: %w", err)
		}
		right, err := asColumn(join.Right)
		if err != nil {
			return nil, fmt.Errorf("JOIN ON right side: %w", err)
		}
		local, foreign := left, right
		leftIsJoin := strings.HasPrefix(left, alias+".")
		rightIsJoin := strings.HasPrefix(right, alias+".")
		switch {
		case leftIsJoin && !rightIsJoin:
			local, foreign = right, strings.TrimPrefix(left, alias+".")
		case rightIsJoin && !leftIsJoin:
			foreign = strings.TrimPrefix(right, alias+".")
		case leftIsJoin && rightIsJoin:
			return nil, fmt.Errorf("JOIN ON must reference both tables")
		default:
			// Without an alias on the joined side the second operand is assumed
			// to be the joined collection's field.
			foreign = right
		}
		stages = append(stages, bson.D{{Key: "$lookup", Value: bson.D{
			{Key: "from", Value: join.Collection},
			{Key: "localField", Value: local},
			{Key: "foreignField", Value: foreign},
			{Key: "as", Value: alias},
		}}})
		unwind := bson.D{{Key: "path", Value: "$" + alias}}
		if join.LeftJoin {
			unwind = append(unwind, bson.E{Key: "preserveNullAndEmptyArrays", Value: true})
		}
		stages = append(stages, bson.D{{Key: "$unwind", Value: unwind}})
	}
	return stages, nil
}
