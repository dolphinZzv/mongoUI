package mongoscript

import (
	"context"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type cursorSpec struct {
	kind         string // find | aggregate
	db           *mongo.Database
	coll         *mongo.Collection
	filter       bson.D
	pipeline     mongo.Pipeline
	projection   bson.D
	sort         bson.D
	skip         int64
	limit        int64
	hasLimit     bool
	hint         any
	collation    *options.Collation
	maxTimeMS    int64
	allowDiskUse bool
}

func newCursor(spec *cursorSpec) *cursorValue { return &cursorValue{spec: spec} }

func clampScriptLimit(limit, max int64) int64 {
	if limit <= 0 {
		return 1
	}
	if max > 0 && limit > max {
		return max
	}
	return limit
}

func (rt *runtime) materializeCursor(cursor *cursorValue) ([]bson.D, error) {
	spec := cursor.spec
	if spec == nil || spec.coll == nil {
		return nil, errors.New("invalid cursor")
	}
	ctx := rt.ctx
	if spec.kind == "aggregate" {
		pipeline := append(mongo.Pipeline(nil), spec.pipeline...)
		if spec.skip > 0 {
			pipeline = append(pipeline, bson.D{{Key: "$skip", Value: spec.skip}})
		}
		hasCursorLimit := spec.hasLimit && spec.limit > 0
		if hasCursorLimit {
			pipeline = append(pipeline, bson.D{{Key: "$limit", Value: clampScriptLimit(spec.limit, rt.runner.MaxLimit)}})
		} else if !pipelineWrites(pipeline) {
			// Always cap materialized output so a user pipeline cannot return
			// an unbounded result set by omitting an explicit $limit.
			pipeline = append(pipeline, bson.D{{Key: "$limit", Value: rt.runner.limit()}})
		}
		opts := options.Aggregate()
		if spec.allowDiskUse {
			opts.SetAllowDiskUse(true)
		}
		if spec.maxTimeMS > 0 {
			opts.SetMaxTime(time.Duration(spec.maxTimeMS) * time.Millisecond)
		}
		cur, err := spec.coll.Aggregate(ctx, pipeline, opts)
		if err != nil {
			return nil, err
		}
		return readCursor(ctx, cur)
	}
	opts := options.Find()
	if spec.filter != nil {
		// filter is applied in Find below
	}
	if spec.projection != nil {
		opts.SetProjection(spec.projection)
	}
	if spec.sort != nil {
		opts.SetSort(spec.sort)
	}
	if spec.skip > 0 {
		opts.SetSkip(spec.skip)
	}
	if spec.hasLimit && spec.limit > 0 {
		opts.SetLimit(clampScriptLimit(spec.limit, rt.runner.MaxLimit))
	} else {
		opts.SetLimit(rt.runner.limit())
	}
	if spec.hint != nil {
		opts.SetHint(spec.hint)
	}
	if spec.collation != nil {
		opts.SetCollation(spec.collation)
	}
	if spec.maxTimeMS > 0 {
		opts.SetMaxTime(time.Duration(spec.maxTimeMS) * time.Millisecond)
	}
	filter := spec.filter
	if filter == nil {
		filter = bson.D{}
	}
	cur, err := spec.coll.Find(ctx, filter, opts)
	if err != nil {
		return nil, err
	}
	return readCursor(ctx, cur)
}

func readCursor(ctx context.Context, cursor *mongo.Cursor) ([]bson.D, error) {
	defer cursor.Close(ctx)
	docs := []bson.D{}
	if err := cursor.All(ctx, &docs); err != nil {
		return nil, err
	}
	return docs, nil
}
