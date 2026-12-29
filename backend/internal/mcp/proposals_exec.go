package mcp

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func (s *Server) Proposals() []Proposal { return s.proposals.list() }

func (s *Server) Proposal(id string) (Proposal, bool) { return s.proposals.get(id) }

func (s *Server) ApproveProposal(id, by string) error { return s.proposals.approve(id, by) }

func (s *Server) RejectProposal(id, by string) error { return s.proposals.reject(id, by) }

func (s *Server) ApplyProposal(id string) (string, error) {
	p, err := s.proposals.claimApply(id)
	if err != nil {
		return "", err
	}
	result, applyErr := s.executeProposal(p)
	s.proposals.finishApply(id, result, applyErr)
	if applyErr != nil {
		return "", applyErr
	}
	return result, nil
}

func (s *Server) RollbackProposal(id string) error {
	p, err := s.proposals.claimRollback(id)
	if err != nil {
		return err
	}
	rollbackErr := s.executeRollback(p)
	s.proposals.finishRollback(id, rollbackErr)
	return rollbackErr
}

func (s *Server) executeProposal(p Proposal) (string, error) {
	switch p.Operation {
	case "feedback":
		if s.feedbackCreate == nil {
			return "", errors.New("feedback issue submission is not configured")
		}
		title := strings.TrimSpace(argStrDefault(p.Args, "title", ""))
		body := strings.TrimSpace(argStrDefault(p.Args, "body", ""))
		if title == "" || body == "" {
			return "", errors.New("feedback title and body are required")
		}
		ctx, cancel := opCtx()
		defer cancel()
		url, err := s.feedbackCreate(ctx, title, body, p.CreatedBy)
		if err != nil {
			return "", err
		}
		return jsonStd(map[string]any{"submitted": true, "url": url, "title": title})
	case "memory_update":
		content := argStrDefault(p.Args, "content", "")
		if err := s.memory.Write(content); err != nil {
			return "", err
		}
		cfg, _, _ := s.memory.Info()
		return jsonStd(map[string]any{
			"updated": true,
			"path":    cfg.Path,
			"chars":   len([]rune(content)),
		})
	case "copy_collection":
		result, err := performCopy(s, p.ConnectionID, p.Database, p.Collection, p.Args)
		if err != nil {
			return "", err
		}
		return jsonStd(result)
	case "update", "delete", "drop_collection":
		coll, err := targetFrom(s, p.ConnectionID, p.Args)
		if err != nil {
			return "", err
		}
		filter := bson.D{}
		if p.Operation != "drop_collection" {
			if filter, err = toBSON(p.Args["filter"]); err != nil {
				return "", err
			}
		}
		ctx, cancel := opCtx()
		defer cancel()
		current, err := coll.CountDocuments(ctx, filter)
		if err != nil {
			return "", err
		}
		if current != p.Matches {
			return "", fmt.Errorf("proposal is stale: %d matching documents when proposed, %d now; create a new proposal", p.Matches, current)
		}
		if p.SampleHash != "" {
			limit := int64(proposalSnapshotMax + 1)
			many := argBool(p.Args, "many", false)
			if p.Operation != "drop_collection" && !many {
				limit = 1
			}
			sample, err := proposalSample(ctx, coll, filter, limit)
			if err != nil {
				return "", err
			}
			if hashProposalDocs(sample) != p.SampleHash {
				return "", errors.New("proposal is stale: matching documents changed since the preview; create a new proposal")
			}
		}
		// A single-document update/delete must hit the exact document shown in
		// the preview, not an arbitrary matching document.
		if p.Operation != "drop_collection" && !argBool(p.Args, "many", false) && p.TargetID != nil {
			combined, err := proposalTargetFilter(p.Args["filter"], p.TargetID)
			if err != nil {
				return "", err
			}
			p.Args = cloneMap(p.Args)
			p.Args["filter"] = combined
		}
	case "drop_database":
		client, err := s.client(p.ConnectionID)
		if err != nil {
			return "", err
		}
		ctx, cancel := opCtx()
		defer cancel()
		names, err := client.Database(p.Database).ListCollectionNames(ctx, bson.M{})
		if err != nil {
			return "", err
		}
		sort.Strings(names)
		if int64(len(names)) != p.Matches || (p.SampleHash != "" && hashProposalNames(names) != p.SampleHash) {
			return "", errors.New("proposal is stale: the database's collection set changed since the preview; create a new proposal")
		}
	}
	for _, t := range tools {
		if t.name != p.Tool {
			continue
		}
		args := cloneMap(p.Args)
		delete(args, "propose")
		return t.run(s, args)
	}
	return "", fmt.Errorf("unknown proposal tool %q", p.Tool)
}

func proposalSample(ctx context.Context, coll *mongo.Collection, filter bson.D, limit int64) ([]bson.D, error) {
	cursor, err := coll.Find(ctx, filter, options.Find().
		SetSort(bson.D{{Key: "_id", Value: 1}}).SetLimit(limit))
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)
	var docs []bson.D
	if err := cursor.All(ctx, &docs); err != nil {
		return nil, err
	}
	return docs, nil
}

func proposalTargetFilter(raw any, id any) (any, error) {
	original, err := toJSON(raw)
	if err != nil {
		return nil, err
	}
	target, err := toJSON(map[string]any{"_id": id})
	if err != nil {
		return nil, err
	}
	return map[string]any{"$and": []any{json.RawMessage(original), json.RawMessage(target)}}, nil
}

func hashProposalDocs(docs []bson.D) string {
	if len(docs) == 0 {
		return ""
	}
	hash := sha256.New()
	for _, doc := range docs {
		raw, err := bson.MarshalExtJSON(doc, false, false)
		if err != nil {
			continue
		}
		_, _ = hash.Write([]byte(strconv.Itoa(len(raw))))
		_, _ = hash.Write([]byte(":"))
		_, _ = hash.Write(raw)
		_, _ = hash.Write([]byte("\n"))
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func hashProposalNames(names []string) string {
	hash := sha256.New()
	for _, name := range names {
		_, _ = hash.Write([]byte(name))
		_, _ = hash.Write([]byte("\n"))
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func collectionRollbackMeta(ctx context.Context, coll *mongo.Collection) (bson.M, []bson.D, bool) {
	cursor, err := coll.Database().ListCollections(ctx, bson.M{"name": coll.Name()})
	if err != nil {
		return nil, nil, false
	}
	defer cursor.Close(ctx)
	var spec bson.M
	if !cursor.Next(ctx) {
		return nil, nil, false
	}
	if err := cursor.Decode(&spec); err != nil {
		return nil, nil, false
	}
	meta := bson.M{}
	switch optionsValue := spec["options"].(type) {
	case bson.M:
		meta = optionsValue
	case map[string]any:
		meta = bson.M(optionsValue)
	}
	indexCursor, err := coll.Indexes().List(ctx)
	if err != nil {
		return nil, nil, false
	}
	defer indexCursor.Close(ctx)
	var indexes []bson.D
	if err := indexCursor.All(ctx, &indexes); err != nil {
		return nil, nil, false
	}
	return meta, indexes, true
}

func (s *Server) executeRollback(p Proposal) error {
	coll, err := targetFrom(s, p.ConnectionID, p.Args)
	if err != nil {
		return err
	}
	ctx, cancel := opCtx()
	defer cancel()
	if p.Operation == "drop_collection" && p.Rollbackable {
		client := coll.Database().Client()
		names, err := client.Database(p.Database).ListCollectionNames(ctx, bson.M{"name": p.Collection})
		if err != nil {
			return err
		}
		if len(names) == 0 {
			cmd := bson.D{{Key: "create", Value: p.Collection}}
			for key, value := range p.CollectionOptions {
				cmd = append(cmd, bson.E{Key: key, Value: value})
			}
			if err := client.Database(p.Database).RunCommand(ctx, cmd).Err(); err != nil {
				return err
			}
		}
	}
	for _, doc := range p.Snapshot {
		id, ok := doc.Map()["_id"]
		if !ok {
			return errors.New("snapshot document has no _id")
		}
		if _, err := coll.ReplaceOne(ctx, bson.D{{Key: "_id", Value: id}}, doc, options.Replace().SetUpsert(true)); err != nil {
			return err
		}
	}
	if p.Operation == "drop_collection" && p.Rollbackable && len(p.Indexes) > 0 {
		indexes := make(bson.A, 0, len(p.Indexes))
		for _, spec := range p.Indexes {
			name, _ := spec.Map()["name"].(string)
			if name == "_id_" {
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
		if len(indexes) > 0 {
			cmd := bson.D{
				{Key: "createIndexes", Value: p.Collection},
				{Key: "indexes", Value: indexes},
			}
			if err := clientForColl(coll).Database(p.Database).RunCommand(ctx, cmd).Err(); err != nil {
				return err
			}
		}
	}
	return nil
}

func clientForColl(coll *mongo.Collection) *mongo.Client {
	return coll.Database().Client()
}

func cloneMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for key, value := range in {
		out[key] = value
	}
	return out
}

func minInt64(a, b int64) int64 {
	if a < b {
		return a
	}
	return b
}

// createProposal builds a preview and stores the original arguments for a
// later admin-approved apply. It is called by write tools when propose=true.
func (s *Server) createProposal(tool string, args map[string]any) (string, error) {
	if tool == "mongoui_update_memory" {
		content := argStrDefault(args, "content", "")
		if strings.TrimSpace(content) == "" {
			return "", errors.New("memory content is required")
		}
		cfg, _, err := s.memory.Info()
		if err != nil {
			return "", err
		}
		if !cfg.Enabled {
			return "", errors.New("AI memory is disabled")
		}
		if len([]rune(content)) > cfg.MaxChars {
			return "", errors.New("memory content exceeds the configured character limit")
		}
		previous, _, _ := s.memory.Read()
		storedArgs := cloneMap(args)
		delete(storedArgs, "propose")
		delete(storedArgs, "_actor")
		delete(storedArgs, "_allowedConnections")
		createdBy := argStrDefault(args, "_actor", "mcp")
		preview, err := jsonStd(map[string]any{
			"operation": "memory_update",
			"path":      cfg.Path,
			"content":   content,
			"previous":  previous,
		})
		if err != nil {
			return "", err
		}
		p := &Proposal{
			Tool:      tool,
			Operation: "memory_update",
			Summary:   "Update AI memory.md",
			Preview:   json.RawMessage(preview),
			Args:      storedArgs,
			CreatedBy: createdBy,
		}
		s.proposals.create(p)
		return jsonStd(map[string]any{
			"status":   "pending_approval",
			"proposal": p,
			"message":  "Memory update proposal created. An administrator must approve and apply it before memory.md changes.",
		})
	}
	if tool == "mongoui_submit_feedback" {
		title := strings.TrimSpace(argStrDefault(args, "title", ""))
		body := strings.TrimSpace(argStrDefault(args, "body", ""))
		if title == "" || body == "" {
			return "", errors.New("feedback title and body are required")
		}
		storedArgs := cloneMap(args)
		delete(storedArgs, "propose")
		delete(storedArgs, "_actor")
		delete(storedArgs, "_allowedConnections")
		createdBy := argStrDefault(args, "_actor", "mcp")
		preview, err := jsonStd(map[string]any{
			"operation": "feedback",
			"title":     title,
			"body":      body,
			"target":    "MongoUI GitHub repository",
		})
		if err != nil {
			return "", err
		}
		p := &Proposal{
			Tool:      tool,
			Operation: "feedback",
			Summary:   fmt.Sprintf("Submit MongoUI feedback issue: %s", title),
			Preview:   json.RawMessage(preview),
			Args:      storedArgs,
			CreatedBy: createdBy,
		}
		s.proposals.create(p)
		return jsonStd(map[string]any{
			"status":   "pending_approval",
			"proposal": p,
			"message":  "Feedback issue proposal created. An administrator must approve and apply it before the issue is posted.",
		})
	}
	connectionID, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.writeConnection(connectionID); err != nil {
		return "", err
	}
	database, err := argStr(args, "database")
	if err != nil {
		return "", err
	}
	operation := proposalOperation(tool)
	if operation == "" {
		return "", fmt.Errorf("tool %q does not support proposals", tool)
	}
	storedArgs := cloneMap(args)
	delete(storedArgs, "propose")
	delete(storedArgs, "_actor")
	delete(storedArgs, "_allowedConnections")
	createdBy := argStrDefault(args, "_actor", "mcp")

	ctx, cancel := opCtx()
	defer cancel()

	var (
		count             int64
		matches           int64
		snapshot          []bson.D
		sample            []bson.D
		rollbackable      bool
		preview           map[string]any
		summary           string
		targetID          any
		sampleHash        string
		collectionOptions bson.M
		indexes           []bson.D
	)
	if operation == "drop_database" {
		client, err := s.client(connectionID)
		if err != nil {
			return "", err
		}
		names, err := client.Database(database).ListCollectionNames(ctx, bson.M{})
		if err != nil {
			return "", err
		}
		sort.Strings(names)
		count = int64(len(names))
		matches = count
		sampleHash = hashProposalNames(names)
		preview = map[string]any{
			"operation":   "drop_database",
			"count":       count,
			"collections": names,
		}
		summary = fmt.Sprintf("Drop database %s with %d collection(s)", database, count)
	} else {
		collection, err := argStr(args, "collection")
		if err != nil {
			return "", err
		}
		coll, err := targetFrom(s, connectionID, args)
		if err != nil {
			return "", err
		}
		switch operation {
		case "insert":
			docs, err := toBSONDocs(args["documents"])
			if err != nil {
				return "", err
			}
			if len(docs) == 0 {
				return "", fmt.Errorf("documents must be a non-empty array")
			}
			count = int64(len(docs))
			sample = docs[:int(minInt64(int64(len(docs)), proposalPreviewMax))]
			preview = map[string]any{"operation": "insert", "count": count, "documents": sample}
			summary = fmt.Sprintf("Insert %d document(s) into %s.%s", count, database, collection)

		case "update", "delete", "drop_collection":
			filter := bson.D{}
			if operation != "drop_collection" {
				rawFilter, ok := argObject(args, "filter")
				if !ok {
					return "", fmt.Errorf("missing required argument: filter")
				}
				if filter, err = toBSON(rawFilter); err != nil {
					return "", err
				}
			}
			many := argBool(args, "many", false)
			upsert := operation == "update" && argBool(args, "upsert", false)
			matches, err = coll.CountDocuments(ctx, filter)
			if err != nil {
				return "", err
			}
			if operation != "drop_collection" && matches == 0 && !upsert {
				return "", fmt.Errorf("no documents match this filter")
			}
			limit := int64(proposalSnapshotMax + 1)
			if operation == "drop_collection" {
				limit = proposalSnapshotMax + 1
			} else if !many {
				limit = 1
			}
			metaCaptured := false
			if matches > 0 {
				cursor, err := coll.Find(ctx, filter, options.Find().
					SetSort(bson.D{{Key: "_id", Value: 1}}).SetLimit(limit))
				if err != nil {
					return "", err
				}
				if err := cursor.All(ctx, &sample); err != nil {
					_ = cursor.Close(ctx)
					return "", err
				}
				_ = cursor.Close(ctx)
				sampleHash = hashProposalDocs(sample)
			}
			count = matches
			if operation != "drop_collection" && !many && matches > 0 {
				count = 1
				if len(sample) > 0 {
					targetID = sample[0].Map()["_id"]
				}
			}
			if operation == "drop_collection" {
				collectionOptions, indexes, metaCaptured = collectionRollbackMeta(ctx, coll)
			}
			previewDocs := sample
			if int64(len(previewDocs)) > proposalPreviewMax {
				previewDocs = previewDocs[:proposalPreviewMax]
			}
			switch operation {
			case "drop_collection":
				rollbackable = metaCaptured && count <= proposalSnapshotMax
			default:
				rollbackable = count > 0 && int64(len(sample)) >= count
			}
			if rollbackable && len(sample) > 0 {
				snapshot = append([]bson.D(nil), sample...)
			}
			preview = map[string]any{
				"operation":    operation,
				"count":        count,
				"matches":      matches,
				"filter":       args["filter"],
				"many":         many,
				"sample":       previewDocs,
				"rollbackable": rollbackable,
			}
			if operation == "update" {
				preview["update"] = args["update"]
				preview["upsert"] = upsert
				summary = fmt.Sprintf("Update %d document(s) in %s.%s", count, database, collection)
			} else if operation == "delete" {
				summary = fmt.Sprintf("Delete %d document(s) from %s.%s", count, database, collection)
			} else {
				summary = fmt.Sprintf("Drop collection %s.%s with %d document(s)", database, collection, count)
			}

		case "create_collection":
			preview = map[string]any{
				"operation":  "create_collection",
				"collection": collection,
				"capped":     args["capped"],
				"size":       args["size"],
				"max":        args["max"],
			}
			summary = fmt.Sprintf("Create collection %s.%s", database, collection)

		case "create_index":
			preview = map[string]any{
				"operation":  "create_index",
				"collection": collection,
				"keys":       args["keys"],
				"options":    args["options"],
			}
			summary = fmt.Sprintf("Create index on %s.%s", database, collection)

		case "drop_index":
			preview = map[string]any{
				"operation":  "drop_index",
				"collection": collection,
				"name":       args["name"],
			}
			summary = fmt.Sprintf("Drop index %v on %s.%s", args["name"], database, collection)

		case "aggregate":
			preview = map[string]any{
				"operation":  "aggregate",
				"collection": collection,
				"pipeline":   args["pipeline"],
			}
			summary = fmt.Sprintf("Run terminal aggregation on %s.%s", database, collection)

		case "copy_collection":
			targetConnection := argStrDefault(args, "targetConnectionId", connectionID)
			if targetConnection == "" {
				targetConnection = connectionID
			}
			if _, err := s.writeConnection(targetConnection); err != nil {
				return "", err
			}
			targetDatabase := strings.TrimSpace(argStrDefault(args, "targetDatabase", ""))
			targetCollection := strings.TrimSpace(argStrDefault(args, "targetCollection", ""))
			if targetDatabase == "" || targetCollection == "" {
				return "", fmt.Errorf("targetDatabase and targetCollection are required")
			}
			if targetConnection == connectionID && targetDatabase == database && targetCollection == collection {
				return "", fmt.Errorf("source and target are the same collection")
			}
			filter := bson.D{}
			if raw, ok := argObject(args, "filter"); ok {
				if filter, err = toBSON(raw); err != nil {
					return "", err
				}
			}
			count, err = coll.CountDocuments(ctx, filter)
			if err != nil {
				return "", err
			}
			matches = count
			cursor, err := coll.Find(ctx, filter, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}).SetLimit(proposalPreviewMax))
			if err != nil {
				return "", err
			}
			if err := cursor.All(ctx, &sample); err != nil {
				_ = cursor.Close(ctx)
				return "", err
			}
			_ = cursor.Close(ctx)
			rollbackable = false
			preview = map[string]any{
				"operation":        "copy_collection",
				"count":            count,
				"sourceConnection": connectionID,
				"sourceDatabase":   database,
				"sourceCollection": collection,
				"targetConnection": targetConnection,
				"targetDatabase":   targetDatabase,
				"targetCollection": targetCollection,
				"filter":           args["filter"],
				"dropTarget":       argBool(args, "dropTarget", false),
				"copyIndexes":      argBool(args, "copyIndexes", false),
				"sample":           sample,
				"rollbackable":     false,
			}
			summary = fmt.Sprintf("Copy %d document(s) from %s.%s to %s.%s", count, database, collection, targetDatabase, targetCollection)
		}
	}
	rawPreview, err := toJSON(preview)
	if err != nil {
		return "", err
	}
	proposalValue := Proposal{
		Tool:              tool,
		Operation:         operation,
		ConnectionID:      connectionID,
		Database:          database,
		Collection:        argStrDefault(args, "collection", ""),
		Summary:           summary,
		Count:             count,
		Matches:           matches,
		Rollbackable:      rollbackable,
		Preview:           rawPreview,
		CreatedBy:         createdBy,
		Args:              storedArgs,
		Snapshot:          snapshot,
		TargetID:          targetID,
		SampleHash:        sampleHash,
		CollectionOptions: collectionOptions,
		Indexes:           indexes,
	}
	encoded, err := bson.Marshal(proposalToDoc(&proposalValue))
	if err != nil {
		return "", fmt.Errorf("cannot encode proposal: %w", err)
	}
	if len(encoded) > proposalMaxDocBytes {
		return "", fmt.Errorf("proposal is too large to persist (%d bytes); reduce the documents or snapshot size", len(encoded))
	}
	proposal := s.proposals.create(&proposalValue)
	return jsonStd(map[string]any{
		"proposal": proposal,
		"message":  "Write preview created. An administrator must approve it before it can be applied.",
	})
}

func proposalOperation(tool string) string {
	switch tool {
	case "mongoui_insert":
		return "insert"
	case "mongoui_update":
		return "update"
	case "mongoui_delete":
		return "delete"
	case "mongoui_create_collection":
		return "create_collection"
	case "mongoui_drop_collection":
		return "drop_collection"
	case "mongoui_drop_database":
		return "drop_database"
	case "mongoui_create_index":
		return "create_index"
	case "mongoui_drop_index":
		return "drop_index"
	case "mongoui_aggregate":
		return "aggregate"
	case "mongoui_copy_collection":
		return "copy_collection"
	case "mongoui_submit_feedback":
		return "feedback"
	case "mongoui_update_memory":
		return "memory_update"
	default:
		return ""
	}
}
