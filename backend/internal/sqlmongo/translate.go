package sqlmongo

import (
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
)

// Query is the translated MongoDB query.
//
// When Aggregate is false, Filter/Projection/Sort describe a find query.
// When Aggregate is true, Pipeline is a complete aggregation pipeline up to
// (but excluding) $skip/$limit, which the caller appends after enforcing its
// own result limits.
type Query struct {
	// Database is set when FROM uses a qualified name such as analytics.events.
	Database   string
	Collection string
	Aggregate  bool
	Filter     bson.D
	Projection bson.D
	Sort       bson.D
	Skip       int64
	Limit      int64
	Pipeline   []bson.D
	Columns    []string
	// CrossDB is set when a JOIN targets another database. The caller must use
	// ExecuteCrossDB instead of running Pipeline.
	CrossDB   bool
	MainAlias string
	Joins     []Join
	Select    []SelectItem
	Where     Expr
	OrderBy   []OrderItem
}

// Translate parses and translates a SQL SELECT statement.
func Translate(input string) (*Query, error) {
	st, err := Parse(input)
	if err != nil {
		return nil, err
	}

	filter, err := buildFilter(st.Where)
	if err != nil {
		return nil, err
	}

	// A table name/alias is only a SQL convenience; MongoDB fields stay at the
	// root of the document, so strip "u." / "users." from main-table references.
	mainAlias := st.Alias
	if mainAlias == "" {
		mainAlias = st.Collection
	}
	if mainAlias != "" {
		for i := range st.Select {
			st.Select[i].Expr = stripAlias(st.Select[i].Expr, mainAlias)
		}
		st.Where = stripAlias(st.Where, mainAlias)
		for i := range st.GroupBy {
			st.GroupBy[i] = stripAlias(st.GroupBy[i], mainAlias)
		}
		st.Having = stripAlias(st.Having, mainAlias)
		for i := range st.OrderBy {
			st.OrderBy[i].Expr = stripAlias(st.OrderBy[i].Expr, mainAlias)
		}
		for i := range st.Joins {
			st.Joins[i].Left = stripAlias(st.Joins[i].Left, mainAlias)
			st.Joins[i].Right = stripAlias(st.Joins[i].Right, mainAlias)
		}
	}
	// The filter was built before the alias rewrite; rebuild it from the AST.
	if mainAlias != "" {
		var err error
		if filter, err = buildFilter(st.Where); err != nil {
			return nil, err
		}
	}

	q := &Query{
		Collection: st.Collection,
		Filter:     filter,
		Skip:       st.Offset,
		Limit:      st.Limit,
	}
	// FROM analytics.events targets another database. Collection names may
	// contain dots, but the conventional db.collection form is unambiguous for
	// the first separator.
	if dot := strings.Index(q.Collection, "."); dot > 0 && dot < len(q.Collection)-1 {
		q.Database = q.Collection[:dot]
		q.Collection = q.Collection[dot+1:]
	}

	crossDB := false
	for _, join := range st.Joins {
		if strings.Contains(join.Collection, ".") {
			crossDB = true
			break
		}
	}
	if crossDB {
		if st.Distinct || len(st.GroupBy) > 0 || hasAggregate(st) || st.Having != nil {
			return nil, fmt.Errorf("cross-database JOIN supports SELECT, WHERE, ORDER BY and LIMIT only")
		}
		columns := []string{}
		if !(len(st.Select) == 1 && st.Select[0].Star) {
			for _, item := range st.Select {
				col, err := asColumn(item.Expr)
				if err != nil {
					return nil, fmt.Errorf("cross-database JOIN projection: %w", err)
				}
				columns = append(columns, outputName(col, item.Alias))
			}
		}
		q.Aggregate = true
		q.CrossDB = true
		q.MainAlias = st.Alias
		q.Joins = st.Joins
		q.Select = st.Select
		q.Where = st.Where
		q.OrderBy = st.OrderBy
		q.Columns = columns
		return q, nil
	}

	useAggregate := st.Distinct || len(st.GroupBy) > 0 || hasAggregate(st) || hasAlias(st) || len(st.Joins) > 0
	if useAggregate {
		q.Aggregate = true
		pipeline, columns, err := buildAggregation(st, filter)
		if err != nil {
			return nil, err
		}
		if len(st.Joins) > 0 {
			joinStages, err := buildJoinStages(st)
			if err != nil {
				return nil, err
			}
			pipeline = append(joinStages, pipeline...)
		}
		q.Pipeline = pipeline
		q.Columns = columns
		return q, nil
	}

	projection, columns, err := buildProjection(st.Select)
	if err != nil {
		return nil, err
	}
	q.Projection = projection
	q.Columns = columns
	if q.Sort, err = buildSort(st.OrderBy); err != nil {
		return nil, err
	}
	return q, nil
}
