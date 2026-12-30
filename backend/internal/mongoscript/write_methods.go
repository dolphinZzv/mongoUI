package mongoscript

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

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
