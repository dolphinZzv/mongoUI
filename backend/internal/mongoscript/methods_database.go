package mongoscript

import (
	"errors"
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func (rt *runtime) dbGetSiblingDB(db *mongo.Database, method string, args []any) (any, error) {
	name, err := requiredString(args, 0, "getSiblingDB")
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("getSiblingDB() expects a database name")
	}
	return db.Client().Database(name), nil
}

func (rt *runtime) dbGetCollection(db *mongo.Database, method string, args []any) (any, error) {
	name, err := requiredString(args, 0, "getCollection")
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("getCollection() expects a collection name")
	}
	return db.Collection(name), nil
}

func (rt *runtime) dbGetName(db *mongo.Database, method string, args []any) (any, error) {
	return db.Name(), nil
}

func (rt *runtime) dbGetCollectionNames(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) dbGetCollectionInfos(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) dbStats(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
	var doc bson.D
	if err := db.RunCommand(ctx, bson.D{{Key: "dbStats", Value: 1}}).Decode(&doc); err != nil {
		return nil, err
	}
	return valueResult{Value: doc}, nil
}

func (rt *runtime) dbVersion(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
	var doc bson.D
	if err := db.RunCommand(ctx, bson.D{{Key: "buildInfo", Value: 1}}).Decode(&doc); err != nil {
		return nil, err
	}
	return valueResult{Value: doc}, nil
}

func (rt *runtime) dbCreateCollection(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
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
}

func (rt *runtime) dbDropDatabase(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
	if err := db.Drop(ctx); err != nil {
		return nil, err
	}
	return ackResult{Value: map[string]any{"ok": true, "dropped": db.Name()}}, nil
}

func (rt *runtime) dbRunCommand(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
	cmd, err := requiredDoc(args, 0, "runCommand")
	if err != nil {
		return nil, err
	}
	var doc bson.D
	if err := db.RunCommand(ctx, cmd).Decode(&doc); err != nil {
		return nil, err
	}
	return valueResult{Value: doc}, nil
}

func (rt *runtime) dbAdminCommand(db *mongo.Database, method string, args []any) (any, error) {
	ctx := rt.ctx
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
