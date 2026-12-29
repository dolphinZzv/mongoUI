package mcp

import (
	"fmt"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"mongoui/internal/sqlmongo"
)

func toolSQL(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	db, err := argStr(args, "database")
	if err != nil {
		return "", err
	}
	query, err := argStr(args, "query")
	if err != nil {
		return "", err
	}
	client, err := s.client(id)
	if err != nil {
		return "", err
	}
	parsed, err := sqlmongo.Translate(query)
	if err != nil {
		return "", err
	}
	limit := parsed.Limit
	if override := argInt(args, "limit", 0); override > 0 {
		limit = override
	}
	limit = clampLimit(limit, 50, 1000)
	skip := parsed.Skip
	if skip < 0 {
		skip = 0
	}

	ctx, cancel := opCtx()
	defer cancel()
	if parsed.Database != "" {
		db = parsed.Database
	}
	if parsed.CrossDB {
		docs, total, err := sqlmongo.ExecuteCrossDB(ctx, client, db, parsed, limit, skip)
		if err != nil {
			return "", err
		}
		return jsonText(map[string]any{
			"documents": docs, "count": len(docs), "total": total, "columns": parsed.Columns,
		})
	}
	coll := client.Database(db).Collection(parsed.Collection)
	docs := []bson.D{}
	var total int64
	if parsed.Aggregate {
		pipeline := make([]bson.D, 0, len(parsed.Pipeline)+2)
		pipeline = append(pipeline, parsed.Pipeline...)
		if skip > 0 {
			pipeline = append(pipeline, bson.D{{Key: "$skip", Value: skip}})
		}
		pipeline = append(pipeline, bson.D{{Key: "$limit", Value: limit}})
		cursor, err := coll.Aggregate(ctx, pipeline)
		if err != nil {
			return "", err
		}
		defer cursor.Close(ctx)
		if err := cursor.All(ctx, &docs); err != nil {
			return "", err
		}
		total = int64(len(docs))
	} else {
		total, err = coll.CountDocuments(ctx, parsed.Filter)
		if err != nil {
			return "", err
		}
		opts := options.Find().SetSkip(skip).SetLimit(limit)
		if len(parsed.Sort) > 0 {
			opts.SetSort(parsed.Sort)
		}
		if len(parsed.Projection) > 0 {
			opts.SetProjection(parsed.Projection)
		}
		cursor, err := coll.Find(ctx, parsed.Filter, opts)
		if err != nil {
			return "", err
		}
		defer cursor.Close(ctx)
		if err := cursor.All(ctx, &docs); err != nil {
			return "", err
		}
	}
	return jsonText(map[string]any{
		"documents": docs, "count": len(docs), "total": total, "columns": parsed.Columns,
	})
}

func toolListIndexes(s *Server, args map[string]any) (string, error) {
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()
	cursor, err := coll.Indexes().List(ctx)
	if err != nil {
		return "", err
	}
	var indexes []bson.M
	if err := cursor.All(ctx, &indexes); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"indexes": indexes, "count": len(indexes)})
}

func toolListProposals(s *Server, args map[string]any) (string, error) {
	allowed, _ := args["_allowedConnections"].([]string)
	status := argStrDefault(args, "status", "")
	all := s.proposals.list()
	out := make([]Proposal, 0, len(all))
	for _, proposal := range all {
		if proposal.Operation != "feedback" && proposal.Operation != "memory_update" && !connectionAllowed(allowed, proposal.ConnectionID) {
			continue
		}
		if status != "" && proposal.Status != status {
			continue
		}
		out = append(out, proposal)
	}
	return jsonStd(map[string]any{"proposals": out, "count": len(out)})
}

func toolApplyProposal(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "proposalId")
	if err != nil {
		return "", err
	}
	result, err := s.ApplyProposal(id)
	if err != nil {
		return "", err
	}
	return result, nil
}

func toolRollbackProposal(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "proposalId")
	if err != nil {
		return "", err
	}
	if err := s.RollbackProposal(id); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"proposalId": id, "rolledBack": true})
}

func toolInsert(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_insert", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	coll, err := targetFrom(s, id, args)
	if err != nil {
		return "", err
	}
	docs, err := toBSONDocs(args["documents"])
	if err != nil {
		return "", err
	}
	if len(docs) == 0 {
		return "", fmt.Errorf("documents must be a non-empty array")
	}
	ctx, cancel := opCtx()
	defer cancel()

	if len(docs) == 1 {
		res, err := coll.InsertOne(ctx, docs[0])
		if err != nil {
			return "", err
		}
		return jsonText(map[string]any{"insertedCount": 1, "insertedId": res.InsertedID})
	}
	res, err := coll.InsertMany(ctx, docsToAny(docs), options.InsertMany().SetOrdered(true))
	if err != nil {
		return "", err
	}
	return jsonText(map[string]any{"insertedCount": len(res.InsertedIDs), "insertedIds": res.InsertedIDs})
}

func toolUpdate(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_update", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	coll, err := targetFrom(s, id, args)
	if err != nil {
		return "", err
	}
	rawFilter, ok := argObject(args, "filter")
	if !ok {
		return "", fmt.Errorf("missing required argument: filter")
	}
	filter, err := toBSON(rawFilter)
	if err != nil {
		return "", err
	}
	rawUpdate, ok := argObject(args, "update")
	if !ok {
		return "", fmt.Errorf("missing required argument: update")
	}
	update, err := toBSON(rawUpdate)
	if err != nil {
		return "", err
	}
	many := argBool(args, "many", false)
	upsert := argBool(args, "upsert", false)

	ctx, cancel := opCtx()
	defer cancel()

	if !hasUpdateOperator(update) {
		res, err := coll.ReplaceOne(ctx, filter, update, options.Replace().SetUpsert(upsert))
		if err != nil {
			return "", err
		}
		return jsonText(map[string]any{
			"matchedCount": res.MatchedCount, "modifiedCount": res.ModifiedCount, "upsertedCount": res.UpsertedCount,
		})
	}
	opts := options.Update().SetUpsert(upsert)
	var res *mongo.UpdateResult
	if many {
		res, err = coll.UpdateMany(ctx, filter, update, opts)
	} else {
		res, err = coll.UpdateOne(ctx, filter, update, opts)
	}
	if err != nil {
		return "", err
	}
	return jsonText(map[string]any{
		"matchedCount": res.MatchedCount, "modifiedCount": res.ModifiedCount, "upsertedCount": res.UpsertedCount,
	})
}

func toolDelete(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_delete", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	coll, err := targetFrom(s, id, args)
	if err != nil {
		return "", err
	}
	rawFilter, ok := argObject(args, "filter")
	if !ok {
		return "", fmt.Errorf("missing required argument: filter")
	}
	filter, err := toBSON(rawFilter)
	if err != nil {
		return "", err
	}
	many := argBool(args, "many", false)

	ctx, cancel := opCtx()
	defer cancel()
	var res *mongo.DeleteResult
	if many {
		res, err = coll.DeleteMany(ctx, filter)
	} else {
		res, err = coll.DeleteOne(ctx, filter)
	}
	if err != nil {
		return "", err
	}
	return jsonText(map[string]any{"deletedCount": res.DeletedCount})
}

func toolCreateCollection(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_create_collection", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	db, err := argStr(args, "database")
	if err != nil {
		return "", err
	}
	name, err := argStr(args, "collection")
	if err != nil {
		return "", err
	}
	client, err := s.client(id)
	if err != nil {
		return "", err
	}
	opts := options.CreateCollection()
	if argBool(args, "capped", false) {
		opts.SetCapped(true)
	}
	if size := argInt(args, "size", 0); size > 0 {
		opts.SetSizeInBytes(size)
	}
	if max := argInt(args, "max", 0); max > 0 {
		opts.SetMaxDocuments(max)
	}
	ctx, cancel := opCtx()
	defer cancel()
	if err := client.Database(db).CreateCollection(ctx, name, opts); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"created": name, "database": db})
}

func toolDropCollection(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_drop_collection", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	coll, err := targetFrom(s, id, args)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()
	if err := coll.Drop(ctx); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"dropped": coll.Name()})
}

func toolDropDatabase(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_drop_database", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	db, err := argStr(args, "database")
	if err != nil {
		return "", err
	}
	client, err := s.client(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()
	if err := client.Database(db).Drop(ctx); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"dropped": db})
}

func toolCreateIndex(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_create_index", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	coll, err := targetFrom(s, id, args)
	if err != nil {
		return "", err
	}
	rawKeys, ok := argObject(args, "keys")
	if !ok {
		return "", fmt.Errorf("missing required argument: keys")
	}
	keys, err := toBSON(rawKeys)
	if err != nil {
		return "", err
	}
	indexDoc := bson.D{{Key: "key", Value: keys}}
	if rawOpts, ok := argObject(args, "options"); ok {
		opts, err := toBSON(rawOpts)
		if err != nil {
			return "", err
		}
		indexDoc = append(indexDoc, opts...)
	}
	cmd := bson.D{
		{Key: "createIndexes", Value: coll.Name()},
		{Key: "indexes", Value: bson.A{indexDoc}},
	}
	ctx, cancel := opCtx()
	defer cancel()
	var res bson.M
	if err := coll.Database().RunCommand(ctx, cmd).Decode(&res); err != nil {
		return "", err
	}
	name := "unknown"
	for _, e := range indexDoc {
		if e.Key == "name" {
			if s, ok := e.Value.(string); ok {
				name = s
			}
		}
	}
	return jsonText(map[string]any{"created": true, "name": name, "result": res})
}

func toolDropIndex(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_drop_index", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(id); err != nil {
		return "", err
	}
	coll, err := targetFrom(s, id, args)
	if err != nil {
		return "", err
	}
	name, err := argStr(args, "name")
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()
	if _, err := coll.Indexes().DropOne(ctx, name); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"dropped": name})
}
