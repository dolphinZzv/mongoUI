package mongoscript

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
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

func (rt *runtime) callMethod(receiver any, method string, args []any) (any, error) {
	if err := rt.tick(); err != nil {
		return nil, err
	}
	switch target := receiver.(type) {
	case *mongo.Database:
		return rt.callDatabaseMethod(target, method, args)
	case *mongo.Collection:
		return rt.callCollectionMethod(target, method, args)
	case *cursorValue:
		return rt.callCursorMethod(target, method, args)
	case builtinObject:
		return rt.callBuiltinMethod(target.name, method, args)
	}
	return nil, fmt.Errorf("method %s() is not supported on %s", method, jsTypeOf(receiver))
}

// --- database methods -------------------------------------------------------

func (rt *runtime) callDatabaseMethod(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
	switch method {
	case "getSiblingDB":
		name, err := requiredString(args, 0, "getSiblingDB")
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(name) == "" {
			return nil, errors.New("getSiblingDB() expects a database name")
		}
		return db.Client().Database(name), nil
	case "getCollection":
		name, err := requiredString(args, 0, "getCollection")
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(name) == "" {
			return nil, errors.New("getCollection() expects a collection name")
		}
		return db.Collection(name), nil
	case "getName":
		return db.Name(), nil
	case "getCollectionNames":
		filter, err := optionalDoc(args, 0, "getCollectionNames")
		if err != nil {
			return nil, err
		}
		if filter == nil {
			filter = bson.D{}
		}
		names, err := db.ListCollectionNames(ctx, filter)
		if err != nil {
			return nil, err
		}
		out := make([]any, len(names))
		for i, name := range names {
			out[i] = name
		}
		return valueResult{Value: out}, nil
	case "getCollectionInfos":
		filter, err := optionalDoc(args, 0, "getCollectionInfos")
		if err != nil {
			return nil, err
		}
		if filter == nil {
			filter = bson.D{}
		}
		cursor, err := db.ListCollections(ctx, filter)
		if err != nil {
			return nil, err
		}
		docs, err := readCursor(ctx, cursor)
		if err != nil {
			return nil, err
		}
		return documentsResult{Documents: docs, Count: int64(len(docs))}, nil
	case "stats":
		var doc bson.D
		if err := db.RunCommand(ctx, bson.D{{Key: "dbStats", Value: 1}}).Decode(&doc); err != nil {
			return nil, err
		}
		return valueResult{Value: doc}, nil
	case "version":
		var doc bson.D
		if err := db.RunCommand(ctx, bson.D{{Key: "buildInfo", Value: 1}}).Decode(&doc); err != nil {
			return nil, err
		}
		return valueResult{Value: doc}, nil
	case "createCollection":
		name, err := requiredString(args, 0, "createCollection")
		if err != nil {
			return nil, err
		}
		optsDoc, err := optionalDoc(args, 1, "createCollection")
		if err != nil {
			return nil, err
		}
		opts := options.CreateCollection()
		if optsDoc != nil {
			for _, e := range optsDoc {
				switch e.Key {
				case "capped":
					if v, ok := e.Value.(bool); ok {
						opts.SetCapped(v)
					}
				case "size":
					opts.SetSizeInBytes(anyToInt64(e.Value))
				case "max":
					opts.SetMaxDocuments(anyToInt64(e.Value))
				case "collation":
					if d, ok := asDoc(e.Value); ok {
						opts.SetCollation(collationFromDoc(d))
					}
				case "validator":
					if d, ok := asDoc(e.Value); ok {
						opts.SetValidator(d)
					}
				default:
					return nil, fmt.Errorf("createCollection(): unsupported option %q", e.Key)
				}
			}
		}
		if err := db.CreateCollection(ctx, name, opts); err != nil {
			return nil, err
		}
		return ackResult{Value: map[string]any{"ok": true, "collection": name}}, nil
	case "dropDatabase":
		if err := db.Drop(ctx); err != nil {
			return nil, err
		}
		return ackResult{Value: map[string]any{"ok": true, "dropped": db.Name()}}, nil
	case "runCommand":
		cmd, err := requiredDoc(args, 0, "runCommand")
		if err != nil {
			return nil, err
		}
		var doc bson.D
		if err := db.RunCommand(ctx, cmd).Decode(&doc); err != nil {
			return nil, err
		}
		return valueResult{Value: doc}, nil
	case "adminCommand":
		cmd, err := requiredDoc(args, 0, "adminCommand")
		if err != nil {
			return nil, err
		}
		var doc bson.D
		if err := db.Client().Database("admin").RunCommand(ctx, cmd).Decode(&doc); err != nil {
			return nil, err
		}
		return valueResult{Value: doc}, nil
	}
	return nil, fmt.Errorf("unsupported database method db.%s()", method)
}

// --- collection methods -----------------------------------------------------

func (rt *runtime) callCollectionMethod(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	switch method {
	case "find":
		filter, err := optionalDoc(args, 0, "find")
		if err != nil {
			return nil, err
		}
		projection, err := optionalDoc(args, 1, "find")
		if err != nil {
			return nil, err
		}
		if filter == nil {
			filter = bson.D{}
		}
		spec := &cursorSpec{kind: "find", db: coll.Database(), coll: coll, filter: filter, projection: projection}
		if optsDoc, err := optionalDoc(args, 2, "find"); err != nil {
			return nil, err
		} else if optsDoc != nil {
			if hint, ok := docOptionalValue(optsDoc, "hint"); ok {
				spec.hint = hint
			}
			if d, ok := docOptionalDoc(optsDoc, "collation"); ok {
				spec.collation = collationFromDoc(d)
			}
			if max, ok := docOptionalInt(optsDoc, "maxTimeMS"); ok {
				spec.maxTimeMS = max
			}
		}
		return newCursor(spec), nil
	case "findOne":
		filter, err := optionalDoc(args, 0, "findOne")
		if err != nil {
			return nil, err
		}
		if filter == nil {
			filter = bson.D{}
		}
		opts := options.FindOne()
		if projection, err := optionalDoc(args, 1, "findOne"); err != nil {
			return nil, err
		} else if projection != nil {
			opts.SetProjection(projection)
		}
		if sortDoc, err := optionalDoc(args, 2, "findOne"); err != nil {
			return nil, err
		} else if sortDoc != nil {
			opts.SetSort(sortDoc)
		}
		var doc bson.D
		err = coll.FindOne(ctx, filter, opts).Decode(&doc)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return documentsResult{Documents: []bson.D{}, Count: 0}, nil
		}
		if err != nil {
			return nil, err
		}
		return documentsResult{Documents: []bson.D{doc}, Count: 1}, nil
	case "aggregate":
		if len(args) == 0 {
			return nil, errors.New("aggregate() expects a pipeline array")
		}
		pipeline, err := toPipeline(args[0])
		if err != nil {
			return nil, err
		}
		spec := &cursorSpec{kind: "aggregate", db: coll.Database(), coll: coll, pipeline: pipeline}
		if optsDoc, err := optionalDoc(args, 1, "aggregate"); err != nil {
			return nil, err
		} else if optsDoc != nil {
			if allow, ok := docOptionalBool(optsDoc, "allowDiskUse"); ok {
				spec.allowDiskUse = allow
			}
			if max, ok := docOptionalInt(optsDoc, "maxTimeMS"); ok {
				spec.maxTimeMS = max
			}
		}
		return newCursor(spec), nil
	case "countDocuments", "count":
		filter, err := optionalDoc(args, 0, method)
		if err != nil {
			return nil, err
		}
		if filter == nil {
			filter = bson.D{}
		}
		opts := options.Count()
		if optsDoc, err := optionalDoc(args, 1, method); err != nil {
			return nil, err
		} else if optsDoc != nil {
			if skip, ok := docOptionalInt(optsDoc, "skip"); ok {
				opts.SetSkip(skip)
			}
			if limit, ok := docOptionalInt(optsDoc, "limit"); ok {
				opts.SetLimit(limit)
			}
		}
		n, err := coll.CountDocuments(ctx, filter, opts)
		if err != nil {
			return nil, err
		}
		return valueResult{Value: n}, nil
	case "estimatedDocumentCount":
		n, err := coll.EstimatedDocumentCount(ctx)
		if err != nil {
			return nil, err
		}
		return valueResult{Value: n}, nil
	case "distinct":
		field, err := requiredString(args, 0, "distinct")
		if err != nil {
			return nil, err
		}
		filter, err := optionalDoc(args, 1, "distinct")
		if err != nil {
			return nil, err
		}
		if filter == nil {
			filter = bson.D{}
		}
		values, err := coll.Distinct(ctx, field, filter)
		if err != nil {
			return nil, err
		}
		return valueResult{Value: values}, nil
	case "insertOne":
		doc, err := requiredDoc(args, 0, "insertOne")
		if err != nil {
			return nil, err
		}
		out, err := coll.InsertOne(ctx, doc)
		if err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"acknowledged": true, "insertedId": out.InsertedID}}, nil
	case "insertMany":
		if len(args) == 0 {
			return nil, errors.New("insertMany() expects an array of documents")
		}
		list, ok := asArray(args[0])
		if !ok {
			return nil, errors.New("insertMany() expects an array of documents")
		}
		if len(list) == 0 {
			return nil, errors.New("insertMany() received an empty array")
		}
		docs := make([]any, len(list))
		for i, item := range list {
			doc, ok := asDoc(item)
			if !ok {
				return nil, fmt.Errorf("insertMany() document %d is not an object", i)
			}
			docs[i] = doc
		}
		ordered := true
		if optsDoc, err := optionalDoc(args, 1, "insertMany"); err != nil {
			return nil, err
		} else if optsDoc != nil {
			if val, ok := docOptionalBool(optsDoc, "ordered"); ok {
				ordered = val
			}
		}
		out, err := coll.InsertMany(ctx, docs, options.InsertMany().SetOrdered(ordered))
		if err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"acknowledged": true, "insertedIds": out.InsertedIDs}}, nil
	case "updateOne", "updateMany", "replaceOne":
		return rt.runUpdate(ctx, coll, method, args)
	case "deleteOne", "deleteMany":
		return rt.runDelete(ctx, coll, method, args)
	case "findOneAndUpdate", "findOneAndReplace", "findOneAndDelete":
		return rt.runFindAndModify(ctx, coll, method, args)
	case "createIndex":
		keys, err := requiredDoc(args, 0, "createIndex")
		if err != nil {
			return nil, err
		}
		optsDoc, err := optionalDoc(args, 1, "createIndex")
		if err != nil {
			return nil, err
		}
		idxOpts, err := buildIndexOptions(optsDoc)
		if err != nil {
			return nil, err
		}
		name, err := coll.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: keys, Options: idxOpts})
		if err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"name": name}}, nil
	case "createIndexes":
		if len(args) == 0 {
			return nil, errors.New("createIndexes() expects an array")
		}
		list, ok := asArray(args[0])
		if !ok {
			return nil, errors.New("createIndexes() expects an array")
		}
		models := make([]mongo.IndexModel, 0, len(list))
		for i, item := range list {
			doc, ok := asDoc(item)
			if !ok {
				return nil, fmt.Errorf("createIndexes() entry %d is not an object", i)
			}
			keysVal, hasKeys := docValue(doc, "key")
			keys, ok := asDoc(keysVal)
			if !ok || !hasKeys {
				return nil, fmt.Errorf("createIndexes() entry %d requires a key object", i)
			}
			rest := bson.D{}
			for _, e := range doc {
				if e.Key != "key" {
					rest = append(rest, e)
				}
			}
			idxOpts, err := buildIndexOptions(rest)
			if err != nil {
				return nil, err
			}
			models = append(models, mongo.IndexModel{Keys: keys, Options: idxOpts})
		}
		names, err := coll.Indexes().CreateMany(ctx, models)
		if err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"createdCollectionAutomatically": false, "numIndexesBefore": 0, "numIndexesAfter": len(names), "names": names}}, nil
	case "dropIndex":
		if len(args) == 0 {
			return nil, errors.New("dropIndex() expects an index name or key spec")
		}
		name, err := resolveIndexName(ctx, coll, args[0])
		if err != nil {
			return nil, err
		}
		if _, err := coll.Indexes().DropOne(ctx, name); err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"dropped": name}}, nil
	case "dropIndexes":
		if len(args) > 0 {
			name, ok := args[0].(string)
			if !ok {
				return nil, errors.New("dropIndexes() expects an index name")
			}
			if _, err := coll.Indexes().DropOne(ctx, name); err != nil {
				return nil, err
			}
			return writeResult{Value: map[string]any{"dropped": name}}, nil
		}
		if _, err := coll.Indexes().DropAll(ctx); err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"ok": true}}, nil
	case "drop":
		if err := coll.Drop(ctx); err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"ok": true, "dropped": coll.Name()}}, nil
	case "renameCollection":
		newName, err := requiredString(args, 0, "renameCollection")
		if err != nil {
			return nil, err
		}
		dropTarget := false
		if len(args) > 1 {
			if optsDoc, err := optionalDoc(args, 1, "renameCollection"); err != nil {
				return nil, err
			} else if optsDoc != nil {
				if val, ok := docOptionalBool(optsDoc, "dropTarget"); ok {
					dropTarget = val
				}
			}
		}
		admin := coll.Database().Client().Database("admin")
		if err := admin.RunCommand(ctx, bson.D{
			{Key: "renameCollection", Value: coll.Database().Name() + "." + coll.Name()},
			{Key: "to", Value: coll.Database().Name() + "." + newName},
			{Key: "dropTarget", Value: dropTarget},
		}).Err(); err != nil {
			return nil, err
		}
		return writeResult{Value: map[string]any{"ok": true, "collection": newName}}, nil
	case "stats":
		var doc bson.D
		if err := coll.Database().RunCommand(ctx, bson.D{{Key: "collStats", Value: coll.Name()}}).Decode(&doc); err != nil {
			return nil, err
		}
		return valueResult{Value: doc}, nil
	case "indexes", "getIndexes":
		cursor, err := coll.Indexes().List(ctx)
		if err != nil {
			return nil, err
		}
		docs, err := readCursor(ctx, cursor)
		if err != nil {
			return nil, err
		}
		return documentsResult{Documents: docs, Count: int64(len(docs))}, nil
	case "bulkWrite":
		return rt.runBulkWrite(ctx, coll, args)
	}
	return nil, fmt.Errorf("unsupported collection method %s()", method)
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

func (rt *runtime) callCursorMethod(cursor *cursorValue, method string, args []any) (any, error) {
	spec := cursor.spec
	switch method {
	case "sort":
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
	case "projection":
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
	case "skip":
		n, err := requiredNumber(args, 0, "skip")
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, errors.New("skip() expects a non-negative number")
		}
		spec.skip = n
		return cursor, nil
	case "limit":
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
	case "batchSize":
		return cursor, nil
	case "hint":
		if len(args) == 0 {
			return nil, errors.New("hint() expects a string or key spec")
		}
		spec.hint = args[0]
		return cursor, nil
	case "collation":
		doc, err := requiredDoc(args, 0, "collation")
		if err != nil {
			return nil, err
		}
		spec.collation = collationFromDoc(doc)
		return cursor, nil
	case "maxTimeMS":
		n, err := requiredNumber(args, 0, "maxTimeMS")
		if err != nil {
			return nil, err
		}
		spec.maxTimeMS = n
		return cursor, nil
	case "toArray":
		docs, err := rt.materializeCursor(cursor)
		if err != nil {
			return nil, err
		}
		out := make([]any, len(docs))
		for i, doc := range docs {
			out[i] = doc
		}
		return out, nil
	case "pretty":
		return cursor, nil
	case "count":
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
	case "explain":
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
	return nil, fmt.Errorf("unsupported cursor method %s()", method)
}

// --- updates / findAndModify / bulkWrite ------------------------------------

func (rt *runtime) runUpdate(ctx context.Context, coll *mongo.Collection, method string, args []any) (any, error) {
	filter, err := requiredDoc(args, 0, method)
	if err != nil {
		return nil, err
	}
	if len(args) < 2 {
		return nil, fmt.Errorf("%s() expects a filter and an update", method)
	}
	optsDoc, err := optionalDoc(args, 2, method)
	if err != nil {
		return nil, err
	}
	upsert := false
	if optsDoc != nil {
		if val, ok := docOptionalBool(optsDoc, "upsert"); ok {
			upsert = val
		}
	}
	if method == "replaceOne" {
		replacement, ok := asDoc(args[1])
		if !ok {
			return nil, errors.New("replaceOne() expects a replacement object")
		}
		opts := options.Replace().SetUpsert(upsert)
		if optsDoc != nil {
			if d, ok := docOptionalDoc(optsDoc, "collation"); ok {
				opts.SetCollation(collationFromDoc(d))
			}
			if hint, ok := docOptionalValue(optsDoc, "hint"); ok {
				opts.SetHint(hint)
			}
		}
		out, err := coll.ReplaceOne(ctx, filter, replacement, opts)
		if err != nil {
			return nil, err
		}
		return writeResult{Value: updateAck(out.MatchedCount, out.ModifiedCount, out.UpsertedCount, out.UpsertedID)}, nil
	}
	var update any
	if doc, ok := asDoc(args[1]); ok {
		update = doc
	} else if pipeline, err := toPipeline(args[1]); err == nil {
		update = pipeline
	} else {
		return nil, fmt.Errorf("%s() expects an update object or pipeline array", method)
	}
	opts := options.Update().SetUpsert(upsert)
	if optsDoc != nil {
		if filters, ok := docOptionalValue(optsDoc, "arrayFilters"); ok {
			if list, ok := asArray(filters); ok {
				out := make([]any, len(list))
				for i, item := range list {
					doc, ok := asDoc(item)
					if !ok {
						return nil, errors.New("arrayFilters entries must be objects")
					}
					out[i] = doc
				}
				opts.SetArrayFilters(options.ArrayFilters{Filters: out})
			}
		}
		if d, ok := docOptionalDoc(optsDoc, "collation"); ok {
			opts.SetCollation(collationFromDoc(d))
		}
		if hint, ok := docOptionalValue(optsDoc, "hint"); ok {
			opts.SetHint(hint)
		}
	}
	var result *mongo.UpdateResult
	if method == "updateMany" {
		result, err = coll.UpdateMany(ctx, filter, update, opts)
	} else {
		result, err = coll.UpdateOne(ctx, filter, update, opts)
	}
	if err != nil {
		return nil, err
	}
	return writeResult{Value: updateAck(result.MatchedCount, result.ModifiedCount, result.UpsertedCount, result.UpsertedID)}, nil
}

func updateAck(matched, modified, upserted int64, id any) map[string]any {
	ack := map[string]any{
		"acknowledged":  true,
		"matchedCount":  matched,
		"modifiedCount": modified,
		"upsertedCount": upserted,
	}
	if id != nil {
		ack["upsertedId"] = id
	}
	return ack
}

func (rt *runtime) runDelete(ctx context.Context, coll *mongo.Collection, method string, args []any) (any, error) {
	filter, err := requiredDoc(args, 0, method)
	if err != nil {
		return nil, err
	}
	optsDoc, err := optionalDoc(args, 1, method)
	if err != nil {
		return nil, err
	}
	var collation *options.Collation
	var hint any
	if optsDoc != nil {
		if d, ok := docOptionalDoc(optsDoc, "collation"); ok {
			collation = collationFromDoc(d)
		}
		if val, ok := docOptionalValue(optsDoc, "hint"); ok {
			hint = val
		}
	}
	var deleted int64
	if method == "deleteMany" {
		opts := options.Delete()
		if collation != nil {
			opts.SetCollation(collation)
		}
		if hint != nil {
			opts.SetHint(hint)
		}
		out, err := coll.DeleteMany(ctx, filter, opts)
		if err != nil {
			return nil, err
		}
		deleted = out.DeletedCount
	} else {
		opts := options.Delete()
		if collation != nil {
			opts.SetCollation(collation)
		}
		if hint != nil {
			opts.SetHint(hint)
		}
		out, err := coll.DeleteOne(ctx, filter, opts)
		if err != nil {
			return nil, err
		}
		deleted = out.DeletedCount
	}
	return writeResult{Value: map[string]any{"acknowledged": true, "deletedCount": deleted}}, nil
}

func (rt *runtime) runFindAndModify(ctx context.Context, coll *mongo.Collection, method string, args []any) (any, error) {
	filter, err := requiredDoc(args, 0, method)
	if err != nil {
		return nil, err
	}
	optsDoc, err := optionalDoc(args, 2, method)
	if err != nil {
		return nil, err
	}
	var projection, sortDoc bson.D
	upsert := false
	returnAfter := false
	var collation *options.Collation
	var hint any
	if optsDoc != nil {
		if val, ok := docOptionalDoc(optsDoc, "projection"); ok {
			projection = val
		}
		if val, ok := docOptionalDoc(optsDoc, "sort"); ok {
			sortDoc = val
		}
		if val, ok := docOptionalBool(optsDoc, "upsert"); ok {
			upsert = val
		}
		if val, ok := docOptionalString(optsDoc, "returnDocument"); ok {
			returnAfter = strings.EqualFold(val, "after")
		}
		if val, ok := docOptionalBool(optsDoc, "returnNewDocument"); ok {
			returnAfter = val
		}
		if val, ok := docOptionalDoc(optsDoc, "collation"); ok {
			collation = collationFromDoc(val)
		}
		if val, ok := docOptionalValue(optsDoc, "hint"); ok {
			hint = val
		}
	}
	var doc bson.D
	switch method {
	case "findOneAndDelete":
		opts := options.FindOneAndDelete()
		if projection != nil {
			opts.SetProjection(projection)
		}
		if sortDoc != nil {
			opts.SetSort(sortDoc)
		}
		if collation != nil {
			opts.SetCollation(collation)
		}
		if hint != nil {
			opts.SetHint(hint)
		}
		err = coll.FindOneAndDelete(ctx, filter, opts).Decode(&doc)
	case "findOneAndReplace":
		replacement, ok := asDoc(args[1])
		if !ok {
			return nil, errors.New("findOneAndReplace() expects a replacement object")
		}
		opts := options.FindOneAndReplace()
		if projection != nil {
			opts.SetProjection(projection)
		}
		if sortDoc != nil {
			opts.SetSort(sortDoc)
		}
		if upsert {
			opts.SetUpsert(true)
		}
		if returnAfter {
			opts.SetReturnDocument(options.After)
		}
		if collation != nil {
			opts.SetCollation(collation)
		}
		if hint != nil {
			opts.SetHint(hint)
		}
		err = coll.FindOneAndReplace(ctx, filter, replacement, opts).Decode(&doc)
	case "findOneAndUpdate":
		if len(args) < 2 {
			return nil, errors.New("findOneAndUpdate() expects a filter and update")
		}
		var update any
		if d, ok := asDoc(args[1]); ok {
			update = d
		} else if pipeline, err := toPipeline(args[1]); err == nil {
			update = pipeline
		} else {
			return nil, errors.New("findOneAndUpdate() expects an update object or pipeline")
		}
		opts := options.FindOneAndUpdate()
		if projection != nil {
			opts.SetProjection(projection)
		}
		if sortDoc != nil {
			opts.SetSort(sortDoc)
		}
		if upsert {
			opts.SetUpsert(true)
		}
		if returnAfter {
			opts.SetReturnDocument(options.After)
		}
		if collation != nil {
			opts.SetCollation(collation)
		}
		if hint != nil {
			opts.SetHint(hint)
		}
		if optsDoc != nil {
			if filters, ok := docOptionalValue(optsDoc, "arrayFilters"); ok {
				if list, ok := asArray(filters); ok {
					out := make([]any, len(list))
					for i, item := range list {
						doc, ok := asDoc(item)
						if !ok {
							return nil, errors.New("arrayFilters entries must be objects")
						}
						out[i] = doc
					}
					opts.SetArrayFilters(options.ArrayFilters{Filters: out})
				}
			}
		}
		err = coll.FindOneAndUpdate(ctx, filter, update, opts).Decode(&doc)
	}
	if errors.Is(err, mongo.ErrNoDocuments) {
		return valueResult{Value: nil}, nil
	}
	if err != nil {
		return nil, err
	}
	return valueResult{Value: doc}, nil
}

func (rt *runtime) runBulkWrite(ctx context.Context, coll *mongo.Collection, args []any) (any, error) {
	if len(args) == 0 {
		return nil, errors.New("bulkWrite() expects an array of operations")
	}
	list, ok := asArray(args[0])
	if !ok {
		return nil, errors.New("bulkWrite() expects an array of operations")
	}
	models := make([]mongo.WriteModel, 0, len(list))
	for i, item := range list {
		op, ok := asDoc(item)
		if !ok || len(op) != 1 {
			return nil, fmt.Errorf("bulkWrite() operation %d must be an object with one operation key", i)
		}
		kind, payloadVal := op[0].Key, op[0].Value
		payload, ok := asDoc(payloadVal)
		if !ok {
			return nil, fmt.Errorf("bulkWrite() operation %d payload must be an object", i)
		}
		switch kind {
		case "insertOne":
			doc, ok := docRequiredValue(payload, "document")
			if !ok {
				return nil, fmt.Errorf("bulkWrite() insertOne %d requires document", i)
			}
			model := mongo.NewInsertOneModel().SetDocument(doc)
			models = append(models, model)
		case "updateOne", "updateMany":
			filter, ok := docRequiredValue(payload, "filter")
			if !ok {
				return nil, fmt.Errorf("bulkWrite() %s %d requires filter", kind, i)
			}
			updateVal, ok := docOptionalValue(payload, "update")
			if !ok {
				return nil, fmt.Errorf("bulkWrite() %s %d requires update", kind, i)
			}
			var update any
			if d, ok := asDoc(updateVal); ok {
				update = d
			} else if pipeline, err := toPipeline(updateVal); err == nil {
				update = pipeline
			} else {
				return nil, fmt.Errorf("bulkWrite() %s %d update must be an object or pipeline", kind, i)
			}
			upsert, _ := docOptionalBool(payload, "upsert")
			if kind == "updateMany" {
				model := mongo.NewUpdateManyModel().SetFilter(filter).SetUpdate(update)
				if upsert {
					model.SetUpsert(true)
				}
				models = append(models, model)
			} else {
				model := mongo.NewUpdateOneModel().SetFilter(filter).SetUpdate(update)
				if upsert {
					model.SetUpsert(true)
				}
				models = append(models, model)
			}
		case "replaceOne":
			filter, ok := docRequiredValue(payload, "filter")
			if !ok {
				return nil, fmt.Errorf("bulkWrite() replaceOne %d requires filter", i)
			}
			replacementVal, _ := docOptionalValue(payload, "replacement")
			replacement, ok := asDoc(replacementVal)
			if !ok {
				return nil, fmt.Errorf("bulkWrite() replaceOne %d requires replacement", i)
			}
			model := mongo.NewReplaceOneModel().SetFilter(filter).SetReplacement(replacement)
			if upsert, ok := docOptionalBool(payload, "upsert"); ok && upsert {
				model.SetUpsert(true)
			}
			models = append(models, model)
		case "deleteOne", "deleteMany":
			filter, ok := docRequiredValue(payload, "filter")
			if !ok {
				return nil, fmt.Errorf("bulkWrite() %s %d requires filter", kind, i)
			}
			if kind == "deleteMany" {
				models = append(models, mongo.NewDeleteManyModel().SetFilter(filter))
			} else {
				models = append(models, mongo.NewDeleteOneModel().SetFilter(filter))
			}
		default:
			return nil, fmt.Errorf("bulkWrite() unsupported operation %q", kind)
		}
	}
	ordered := true
	if optsDoc, err := optionalDoc(args, 1, "bulkWrite"); err != nil {
		return nil, err
	} else if optsDoc != nil {
		if val, ok := docOptionalBool(optsDoc, "ordered"); ok {
			ordered = val
		}
	}
	result, err := coll.BulkWrite(ctx, models, options.BulkWrite().SetOrdered(ordered))
	if err != nil {
		return nil, err
	}
	return writeResult{Value: map[string]any{
		"acknowledged":  true,
		"insertedCount": result.InsertedCount,
		"matchedCount":  result.MatchedCount,
		"modifiedCount": result.ModifiedCount,
		"deletedCount":  result.DeletedCount,
		"upsertedCount": result.UpsertedCount,
		"upsertedIds":   result.UpsertedIDs,
	}}, nil
}

// --- argument / option helpers ---------------------------------------------

func optionalDoc(args []any, i int, method string) (bson.D, error) {
	if i >= len(args) || args[i] == nil {
		return nil, nil
	}
	doc, ok := asDoc(args[i])
	if !ok {
		return nil, fmt.Errorf("%s() argument %d must be an object", method, i+1)
	}
	return doc, nil
}

func requiredDoc(args []any, i int, method string) (bson.D, error) {
	if i >= len(args) || args[i] == nil {
		return nil, fmt.Errorf("%s() expects an object argument", method)
	}
	doc, ok := asDoc(args[i])
	if !ok {
		return nil, fmt.Errorf("%s() argument %d must be an object", method, i+1)
	}
	return doc, nil
}

func requiredString(args []any, i int, method string) (string, error) {
	if i >= len(args) {
		return "", fmt.Errorf("%s() expects a string argument", method)
	}
	s, ok := args[i].(string)
	if !ok {
		return "", fmt.Errorf("%s() argument %d must be a string", method, i+1)
	}
	return s, nil
}

func requiredNumber(args []any, i int, method string) (int64, error) {
	if i >= len(args) || !isNumeric(args[i]) {
		return 0, fmt.Errorf("%s() expects a numeric argument", method)
	}
	return anyToInt64(args[i]), nil
}

func docOptionalValue(doc bson.D, key string) (any, bool) {
	return docValue(doc, key)
}

func docOptionalBool(doc bson.D, key string) (bool, bool) {
	value, ok := docValue(doc, key)
	if !ok {
		return false, false
	}
	b, ok := value.(bool)
	return b, ok
}

func docOptionalString(doc bson.D, key string) (string, bool) {
	value, ok := docValue(doc, key)
	if !ok {
		return "", false
	}
	s, ok := value.(string)
	return s, ok
}

func docOptionalInt(doc bson.D, key string) (int64, bool) {
	value, ok := docValue(doc, key)
	if !ok {
		return 0, false
	}
	if !isNumeric(value) {
		return 0, false
	}
	return anyToInt64(value), true
}

func docOptionalDoc(doc bson.D, key string) (bson.D, bool) {
	value, ok := docValue(doc, key)
	if !ok {
		return nil, false
	}
	d, ok := asDoc(value)
	return d, ok
}

func docRequiredValue(doc bson.D, key string) (any, bool) {
	return docValue(doc, key)
}

func toPipeline(v any) (mongo.Pipeline, error) {
	list, ok := asArray(v)
	if !ok {
		return nil, errors.New("aggregate() expects a pipeline array")
	}
	pipeline := make(mongo.Pipeline, 0, len(list))
	for i, item := range list {
		doc, ok := asDoc(item)
		if !ok {
			return nil, fmt.Errorf("pipeline stage %d is not an object", i)
		}
		pipeline = append(pipeline, doc)
	}
	return pipeline, nil
}

func pipelineWrites(pipeline mongo.Pipeline) bool {
	for _, stage := range pipeline {
		for _, e := range stage {
			if e.Key == "$out" || e.Key == "$merge" {
				return true
			}
		}
	}
	return false
}

func buildIndexOptions(doc bson.D) (*options.IndexOptions, error) {
	if doc == nil {
		return nil, nil
	}
	opts := options.Index()
	for _, e := range doc {
		switch e.Key {
		case "name":
			if s, ok := e.Value.(string); ok {
				opts.SetName(s)
			}
		case "key":
			// Already stripped by createIndexes; ignore if passed to createIndex.
		case "unique":
			if v, ok := e.Value.(bool); ok {
				opts.SetUnique(v)
			}
		case "sparse":
			if v, ok := e.Value.(bool); ok {
				opts.SetSparse(v)
			}
		case "hidden":
			if v, ok := e.Value.(bool); ok {
				opts.SetHidden(v)
			}
		case "background":
			if v, ok := e.Value.(bool); ok {
				opts.SetBackground(v)
			}
		case "expireAfterSeconds":
			opts.SetExpireAfterSeconds(int32(anyToInt64(e.Value)))
		case "partialFilterExpression":
			if d, ok := asDoc(e.Value); ok {
				opts.SetPartialFilterExpression(d)
			}
		case "collation":
			if d, ok := asDoc(e.Value); ok {
				opts.SetCollation(collationFromDoc(d))
			}
		case "weights":
			if d, ok := asDoc(e.Value); ok {
				opts.SetWeights(d)
			}
		case "default_language":
			if s, ok := e.Value.(string); ok {
				opts.SetDefaultLanguage(s)
			}
		case "language_override":
			if s, ok := e.Value.(string); ok {
				opts.SetLanguageOverride(s)
			}
		case "textIndexVersion", "2dsphereIndexVersion", "bits", "min", "max", "bucketSize":
			// Accepted for compatibility; the driver derives defaults.
		default:
			return nil, fmt.Errorf("unsupported index option %q", e.Key)
		}
	}
	return opts, nil
}

func collationFromDoc(doc bson.D) *options.Collation {
	c := &options.Collation{}
	for _, e := range doc {
		switch e.Key {
		case "locale":
			c.Locale, _ = e.Value.(string)
		case "caseLevel":
			c.CaseLevel, _ = e.Value.(bool)
		case "caseFirst":
			c.CaseFirst, _ = e.Value.(string)
		case "strength":
			c.Strength = int(anyToInt64(e.Value))
		case "numericOrdering":
			c.NumericOrdering, _ = e.Value.(bool)
		case "alternate":
			c.Alternate, _ = e.Value.(string)
		case "maxVariable":
			c.MaxVariable, _ = e.Value.(string)
		case "normalization":
			c.Normalization, _ = e.Value.(bool)
		case "backwards":
			c.Backwards, _ = e.Value.(bool)
		}
	}
	return c
}

func resolveIndexName(ctx context.Context, coll *mongo.Collection, arg any) (string, error) {
	if name, ok := arg.(string); ok && strings.TrimSpace(name) != "" {
		return name, nil
	}
	keys, ok := asDoc(arg)
	if !ok {
		return "", errors.New("dropIndex() expects an index name or key spec")
	}
	cursor, err := coll.Indexes().List(ctx)
	if err != nil {
		return "", err
	}
	indexes, err := readCursor(ctx, cursor)
	if err != nil {
		return "", err
	}
	for _, index := range indexes {
		keyVal, ok := docValue(index, "key")
		if !ok {
			continue
		}
		existing, ok := asDoc(keyVal)
		if !ok {
			continue
		}
		if sameDoc(existing, keys) {
			if name, ok := docOptionalString(index, "name"); ok {
				return name, nil
			}
		}
	}
	return "", errors.New("no index matches the provided key spec")
}

func sameDoc(a, b bson.D) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].Key != b[i].Key || anyToInt64(a[i].Value) != anyToInt64(b[i].Value) {
			return false
		}
	}
	return true
}

var _ = sort.Strings
