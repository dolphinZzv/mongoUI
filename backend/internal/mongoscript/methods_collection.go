package mongoscript

import (
	"errors"
	"fmt"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func (rt *runtime) collFind(coll *mongo.Collection, method string, args []any) (any, error) {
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
}

func (rt *runtime) collFindOne(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collAggregate(coll *mongo.Collection, method string, args []any) (any, error) {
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
}

func (rt *runtime) collCountDocuments(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collEstimatedDocumentCount(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	n, err := coll.EstimatedDocumentCount(ctx)
	if err != nil {
		return nil, err
	}
	return valueResult{Value: n}, nil
}

func (rt *runtime) collDistinct(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collInsertOne(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	doc, err := requiredDoc(args, 0, "insertOne")
	if err != nil {
		return nil, err
	}
	out, err := coll.InsertOne(ctx, doc)
	if err != nil {
		return nil, err
	}
	return writeResult{Value: map[string]any{"acknowledged": true, "insertedId": out.InsertedID}}, nil
}

func (rt *runtime) collInsertMany(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collUpdateOne(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	return rt.runUpdate(ctx, coll, method, args)
}

func (rt *runtime) collDeleteOne(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	return rt.runDelete(ctx, coll, method, args)
}

func (rt *runtime) collFindOneAndUpdate(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	return rt.runFindAndModify(ctx, coll, method, args)
}

func (rt *runtime) collCreateIndex(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collCreateIndexes(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collDropIndex(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collDropIndexes(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collDrop(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	if err := coll.Drop(ctx); err != nil {
		return nil, err
	}
	return writeResult{Value: map[string]any{"ok": true, "dropped": coll.Name()}}, nil
}

func (rt *runtime) collRenameCollection(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) collStats(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	var doc bson.D
	if err := coll.Database().RunCommand(ctx, bson.D{{Key: "collStats", Value: coll.Name()}}).Decode(&doc); err != nil {
		return nil, err
	}
	return valueResult{Value: doc}, nil
}

func (rt *runtime) collIndexes(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	cursor, err := coll.Indexes().List(ctx)
	if err != nil {
		return nil, err
	}
	docs, err := readCursor(ctx, cursor)
	if err != nil {
		return nil, err
	}
	return documentsResult{Documents: docs, Count: int64(len(docs))}, nil
}

func (rt *runtime) collBulkWrite(coll *mongo.Collection, method string, args []any) (any, error) {
	ctx := rt.ctx
	return rt.runBulkWrite(ctx, coll, args)
}
