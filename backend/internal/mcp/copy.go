package mcp

import (
	"context"
	"errors"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func isNamespaceNotFound(err error) bool {
	if err == nil {
		return false
	}
	var cmdErr mongo.CommandError
	if errors.As(err, &cmdErr) && cmdErr.Code == 26 {
		return true
	}
	return strings.Contains(err.Error(), "ns not found")
}

func copyTransformDocument(doc bson.D, fieldMap map[string]string, exclude map[string]bool) bson.D {
	if len(fieldMap) == 0 && len(exclude) == 0 {
		return doc
	}
	out := make(bson.D, 0, len(doc))
	for _, element := range doc {
		if exclude[element.Key] {
			continue
		}
		key := element.Key
		if mapped, ok := fieldMap[key]; ok && mapped != "" {
			key = mapped
		}
		out = append(out, bson.E{Key: key, Value: element.Value})
	}
	return out
}

func copyIndexSpecs(ctx context.Context, src, target *mongo.Collection) (int, []string, error) {
	cursor, err := src.Indexes().List(ctx)
	if err != nil {
		return 0, nil, err
	}
	defer cursor.Close(ctx)
	var specs []bson.D
	if err := cursor.All(ctx, &specs); err != nil {
		return 0, nil, err
	}
	indexes := bson.A{}
	for _, spec := range specs {
		if name, ok := spec.Map()["name"].(string); ok && name == "_id_" {
			continue
		}
		clean := bson.D{}
		for _, e := range spec {
			if e.Key == "v" || e.Key == "ns" {
				continue
			}
			clean = append(clean, e)
		}
		indexes = append(indexes, clean)
	}
	if len(indexes) == 0 {
		return 0, nil, nil
	}
	cmd := bson.D{
		{Key: "createIndexes", Value: target.Name()},
		{Key: "indexes", Value: indexes},
	}
	if err := target.Database().RunCommand(ctx, cmd).Err(); err != nil {
		return 0, []string{err.Error()}, nil
	}
	return len(indexes), nil, nil
}

func parseStringMap(raw any) map[string]string {
	out := map[string]string{}
	obj, ok := raw.(map[string]any)
	if !ok {
		return out
	}
	for key, value := range obj {
		if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
			out[key] = strings.TrimSpace(s)
		}
	}
	return out
}

func parseStringList(raw any) map[string]bool {
	out := map[string]bool{}
	list, ok := raw.([]any)
	if !ok {
		return out
	}
	for _, item := range list {
		if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
			out[strings.TrimSpace(s)] = true
		}
	}
	return out
}

func performCopy(s *Server, sourceConnection, sourceDatabase, sourceCollection string, args map[string]any) (map[string]any, error) {
	targetConnection := strings.TrimSpace(argStrDefault(args, "targetConnectionId", ""))
	if targetConnection == "" {
		targetConnection = sourceConnection
	}
	if _, err := s.writeConnection(targetConnection); err != nil {
		return nil, err
	}
	targetDatabase := strings.TrimSpace(argStrDefault(args, "targetDatabase", ""))
	targetCollection := strings.TrimSpace(argStrDefault(args, "targetCollection", ""))
	if targetDatabase == "" || targetCollection == "" {
		return nil, errors.New("targetDatabase and targetCollection are required")
	}
	if targetConnection == sourceConnection && targetDatabase == sourceDatabase && targetCollection == sourceCollection {
		return nil, errors.New("source and target are the same collection")
	}
	filter := bson.D{}
	if raw, ok := argObject(args, "filter"); ok {
		var err error
		if filter, err = toBSON(raw); err != nil {
			return nil, err
		}
	}
	fieldMap := parseStringMap(args["fieldMap"])
	exclude := parseStringList(args["excludeFields"])
	dropTarget := argBool(args, "dropTarget", false)
	copyIndexes := argBool(args, "copyIndexes", false)

	sourceClient, err := s.client(sourceConnection)
	if err != nil {
		return nil, err
	}
	targetClient := sourceClient
	if targetConnection != sourceConnection {
		targetClient, err = s.client(targetConnection)
		if err != nil {
			return nil, err
		}
	}
	src := sourceClient.Database(sourceDatabase).Collection(sourceCollection)
	target := targetClient.Database(targetDatabase).Collection(targetCollection)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if dropTarget {
		if err := target.Drop(ctx); err != nil && !isNamespaceNotFound(err) {
			return nil, err
		}
	}
	cursor, err := src.Find(ctx, filter, options.Find().SetBatchSize(500))
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)
	const batchSize = 1000
	batch := make([]any, 0, batchSize)
	copied := 0
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		if _, err := target.InsertMany(ctx, batch); err != nil {
			return err
		}
		copied += len(batch)
		batch = batch[:0]
		return nil
	}
	for cursor.Next(ctx) {
		var doc bson.D
		if err := cursor.Decode(&doc); err != nil {
			return nil, err
		}
		batch = append(batch, copyTransformDocument(doc, fieldMap, exclude))
		if len(batch) >= batchSize {
			if err := flush(); err != nil {
				return nil, err
			}
		}
	}
	if err := cursor.Err(); err != nil {
		return nil, err
	}
	if err := flush(); err != nil {
		return nil, err
	}
	result := map[string]any{
		"copied":           copied,
		"sourceDatabase":   sourceDatabase,
		"sourceCollection": sourceCollection,
		"targetConnection": targetConnection,
		"targetDatabase":   targetDatabase,
		"targetCollection": targetCollection,
	}
	if copyIndexes {
		n, warnings, err := copyIndexSpecs(ctx, src, target)
		if err != nil {
			warnings = append(warnings, err.Error())
		}
		result["indexesCopied"] = n
		if len(warnings) > 0 {
			result["warnings"] = warnings
		}
	}
	return result, nil
}

func toolCopyCollection(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		return s.createProposal("mongoui_copy_collection", args)
	}
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	db, err := argStr(args, "database")
	if err != nil {
		return "", err
	}
	collection, err := argStr(args, "collection")
	if err != nil {
		return "", err
	}
	result, err := performCopy(s, id, db, collection, args)
	if err != nil {
		return "", err
	}
	return jsonText(result)
}
