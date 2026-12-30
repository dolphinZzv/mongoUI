package mongoscript

import (
	"errors"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

func (rt *runtime) cursorSort(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	doc, err := requiredDoc(args, 0, "sort")
	if err != nil {
		return nil, err
	}
	if spec.kind == "aggregate" {
		spec.pipeline = append(spec.pipeline, bson.D{{Key: "$sort", Value: doc}})
	} else {
		spec.sort = doc
	}
	return cursor, nil
}

func (rt *runtime) cursorProjection(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	doc, err := requiredDoc(args, 0, "projection")
	if err != nil {
		return nil, err
	}
	if spec.kind == "aggregate" {
		spec.pipeline = append(spec.pipeline, bson.D{{Key: "$project", Value: doc}})
	} else {
		spec.projection = doc
	}
	return cursor, nil
}

func (rt *runtime) cursorSkip(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	n, err := requiredNumber(args, 0, "skip")
	if err != nil {
		return nil, err
	}
	if n < 0 {
		return nil, errors.New("skip() expects a non-negative number")
	}
	spec.skip = n
	return cursor, nil
}

func (rt *runtime) cursorLimit(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	n, err := requiredNumber(args, 0, "limit")
	if err != nil {
		return nil, err
	}
	if n < 0 {
		return nil, errors.New("limit() expects a non-negative number")
	}
	spec.limit = n
	spec.hasLimit = true
	return cursor, nil
}

func (rt *runtime) cursorBatchSize(cursor *cursorValue, method string, args []any) (any, error) {
	return cursor, nil
}

func (rt *runtime) cursorHint(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	if len(args) == 0 {
		return nil, errors.New("hint() expects a string or key spec")
	}
	spec.hint = args[0]
	return cursor, nil
}

func (rt *runtime) cursorCollation(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	doc, err := requiredDoc(args, 0, "collation")
	if err != nil {
		return nil, err
	}
	spec.collation = collationFromDoc(doc)
	return cursor, nil
}

func (rt *runtime) cursorMaxTimeMS(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	n, err := requiredNumber(args, 0, "maxTimeMS")
	if err != nil {
		return nil, err
	}
	spec.maxTimeMS = n
	return cursor, nil
}

func (rt *runtime) cursorToArray(cursor *cursorValue, method string, args []any) (any, error) {
	docs, err := rt.materializeCursor(cursor)
	if err != nil {
		return nil, err
	}
	out := make([]any, len(docs))
	for i, doc := range docs {
		out[i] = doc
	}
	return out, nil
}

func (rt *runtime) cursorPretty(cursor *cursorValue, method string, args []any) (any, error) {
	return cursor, nil
}

func (rt *runtime) cursorCount(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	if spec.kind == "aggregate" {
		pipeline := append(mongo.Pipeline(nil), spec.pipeline...)
		pipeline = append(pipeline, bson.D{{Key: "$count", Value: "count"}})
		cur, err := spec.coll.Aggregate(rt.ctx, pipeline)
		if err != nil {
			return nil, err
		}
		docs, err := readCursor(rt.ctx, cur)
		if err != nil {
			return nil, err
		}
		if len(docs) == 0 {
			return valueResult{Value: int64(0)}, nil
		}
		if count, ok := docValue(docs[0], "count"); ok {
			return valueResult{Value: anyToInt64(count)}, nil
		}
		return valueResult{Value: int64(0)}, nil
	}
	filter := spec.filter
	if filter == nil {
		filter = bson.D{}
	}
	n, err := spec.coll.CountDocuments(rt.ctx, filter)
	if err != nil {
		return nil, err
	}
	return valueResult{Value: n}, nil
}

func (rt *runtime) cursorExplain(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	verbosity := "queryPlanner"
	if len(args) > 0 {
		if text, ok := args[0].(string); ok && text != "" {
			verbosity = text
		}
	}
	cmd := bson.D{{Key: "explain", Value: nil}, {Key: "verbosity", Value: verbosity}}
	if spec.kind == "aggregate" {
		inner := bson.D{{Key: "aggregate", Value: spec.coll.Name()}, {Key: "pipeline", Value: spec.pipeline}, {Key: "cursor", Value: bson.D{}}}
		cmd[0].Value = inner
	} else {
		inner := bson.D{{Key: "find", Value: spec.coll.Name()}, {Key: "filter", Value: spec.filter}}
		if spec.projection != nil {
			inner = append(inner, bson.E{Key: "projection", Value: spec.projection})
		}
		if spec.sort != nil {
			inner = append(inner, bson.E{Key: "sort", Value: spec.sort})
		}
		if spec.skip > 0 {
			inner = append(inner, bson.E{Key: "skip", Value: spec.skip})
		}
		if spec.hasLimit {
			inner = append(inner, bson.E{Key: "limit", Value: spec.limit})
		}
		cmd[0].Value = inner
	}
	var doc bson.D
	if err := spec.db.RunCommand(rt.ctx, cmd).Decode(&doc); err != nil {
		return nil, err
	}
	return valueResult{Value: doc}, nil
}
