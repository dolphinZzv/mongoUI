package mcp

import (
	"context"
	"fmt"
	"sort"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// --- tool implementations ---------------------------------------------------

func (s *Server) recordAudit(tool string, args map[string]any, meta auditMeta, err error) {
	if s.auditSink == nil {
		return
	}
	connectionID := argStrDefault(args, "connectionId", "")
	database := argStrDefault(args, "database", "")
	collection := argStrDefault(args, "collection", "")
	if (tool == "mongoui_apply_proposal" || tool == "mongoui_rollback_proposal") && connectionID == "" {
		if id := argStrDefault(args, "proposalId", ""); id != "" {
			if p, ok := s.proposals.get(id); ok {
				connectionID, database, collection = p.ConnectionID, p.Database, p.Collection
			}
		}
	}
	status := "ok"
	errText := ""
	if err != nil {
		status = "error"
		errText = err.Error()
	}
	s.auditSink.RecordMCP(AuditEvent{
		Actor: meta.Actor, TokenID: meta.TokenID, IP: meta.IP, Tool: tool,
		ConnectionID: connectionID, Database: database, Collection: collection,
		Status: status, Error: errText,
	})
}

func toolListConnections(s *Server, args map[string]any) (string, error) {
	conns := s.store.List()
	allowed, _ := args["_allowedConnections"].([]string)
	out := make([]map[string]any, 0, len(conns))
	for _, c := range conns {
		if !connectionAllowed(allowed, c.ID) {
			continue
		}
		out = append(out, map[string]any{
			"id":        c.ID,
			"name":      c.Name,
			"color":     c.Color,
			"readOnly":  c.ReadOnly,
			"connected": s.mgr.IsConnected(c.ID),
			"ssh":       c.SSH != nil && c.SSH.Enabled,
		})
	}
	return jsonText(out)
}

func toolConnect(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	c, err := s.connection(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := s.mgr.Connect(ctx, c.ID, c.URI, c.SSH); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"connected": true, "id": c.ID, "name": c.Name})
}

func toolDisconnect(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	if _, err := s.connection(id); err != nil {
		return "", err
	}
	s.mgr.Disconnect(id)
	return jsonText(map[string]any{"connected": false, "id": id})
}

func toolServerInfo(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	client, err := s.client(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()
	var res bson.M
	if err := client.Database("admin").RunCommand(ctx, bson.D{{Key: "buildInfo"}}).Decode(&res); err != nil {
		return "", err
	}
	return jsonText(res)
}

func toolListDatabases(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return "", err
	}
	client, err := s.client(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()

	var res struct {
		Databases []struct {
			Name       string `bson:"name"`
			SizeOnDisk int64  `bson:"sizeOnDisk"`
			Empty      bool   `bson:"empty"`
		} `bson:"databases"`
		TotalSize int64 `bson:"totalSize"`
	}
	cmd := bson.D{{Key: "listDatabases"}, {Key: "nameOnly", Value: false}}
	if err := client.Database("admin").RunCommand(ctx, cmd).Decode(&res); err != nil {
		return "", err
	}
	out := make([]map[string]any, 0, len(res.Databases))
	for _, d := range res.Databases {
		out = append(out, map[string]any{"name": d.Name, "sizeOnDisk": d.SizeOnDisk, "empty": d.Empty})
	}
	return jsonText(map[string]any{"databases": out, "totalSize": res.TotalSize})
}

func toolListCollections(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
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
	names, err := client.Database(db).ListCollectionNames(ctx, bson.D{})
	if err != nil {
		return "", err
	}
	sort.Strings(names)
	return jsonText(map[string]any{"collections": names, "count": len(names)})
}

func toolCollectionStats(s *Server, args map[string]any) (string, error) {
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()
	var res bson.M
	cmd := bson.D{{Key: "collStats", Value: coll.Name()}}
	if err := coll.Database().RunCommand(ctx, cmd).Decode(&res); err != nil {
		return "", err
	}
	return jsonText(res)
}

func toolCollectionSchema(s *Server, args map[string]any) (string, error) {
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}
	ctx, cancel := opCtx()
	defer cancel()

	cursor, err := coll.Find(ctx, bson.D{}, options.Find().SetLimit(200))
	if err != nil {
		return "", err
	}
	defer cursor.Close(ctx)
	var docs []bson.Raw
	if err := cursor.All(ctx, &docs); err != nil {
		return "", err
	}

	stats := map[string]*fieldStat{}
	for _, doc := range docs {
		seen := map[string]bool{}
		collectMCPFieldStats(doc, "", stats, seen, 0)
	}
	fields := make([]map[string]any, 0, len(stats))
	for name, st := range stats {
		fields = append(fields, map[string]any{"name": name, "count": st.count, "types": st.types})
	}
	sort.Slice(fields, func(i, j int) bool {
		ci, cj := fields[i]["count"].(int), fields[j]["count"].(int)
		if ci != cj {
			return ci > cj
		}
		return fields[i]["name"].(string) < fields[j]["name"].(string)
	})
	return jsonText(map[string]any{"sampled": len(docs), "fields": fields})
}

type fieldStat struct {
	count int
	types map[string]int
}

const (
	mcpSchemaMaxFields = 500
	mcpSchemaMaxDepth  = 6
)

func collectMCPFieldStats(doc bson.Raw, prefix string, stats map[string]*fieldStat, seen map[string]bool, depth int) {
	if depth > mcpSchemaMaxDepth {
		return
	}
	elems, err := doc.Elements()
	if err != nil {
		return
	}
	for _, e := range elems {
		key := e.Key()
		if key == "" {
			continue
		}
		name := key
		if prefix != "" {
			name = prefix + "." + key
		}
		st := stats[name]
		if st == nil {
			if len(stats) >= mcpSchemaMaxFields {
				continue
			}
			st = &fieldStat{types: map[string]int{}}
			stats[name] = st
		}
		if !seen[name] {
			seen[name] = true
			st.count++
			st.types[e.Value().Type.String()]++
		}
		if depth < mcpSchemaMaxDepth {
			collectMCPNestedStats(e.Value(), name, stats, seen, depth+1)
		}
	}
}

func collectMCPNestedStats(value bson.RawValue, prefix string, stats map[string]*fieldStat, seen map[string]bool, depth int) {
	if depth > mcpSchemaMaxDepth {
		return
	}
	if nested, ok := value.DocumentOK(); ok {
		collectMCPFieldStats(nested, prefix, stats, seen, depth)
		return
	}
	arr, ok := value.ArrayOK()
	if !ok {
		return
	}
	elems, err := arr.Elements()
	if err != nil {
		return
	}
	for _, elem := range elems {
		if nested, ok := elem.Value().DocumentOK(); ok {
			collectMCPFieldStats(nested, prefix, stats, seen, depth)
		} else if _, ok := elem.Value().ArrayOK(); ok {
			collectMCPNestedStats(elem.Value(), prefix, stats, seen, depth)
		}
	}
}

func toolCount(s *Server, args map[string]any) (string, error) {
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}
	filter := bson.D{}
	if raw, ok := argObject(args, "filter"); ok {
		if filter, err = toBSON(raw); err != nil {
			return "", err
		}
	}
	ctx, cancel := opCtx()
	defer cancel()
	if len(filter) == 0 {
		count, err := coll.EstimatedDocumentCount(ctx)
		if err != nil {
			return "", err
		}
		return jsonText(map[string]any{"count": count, "estimated": true})
	}
	count, err := coll.CountDocuments(ctx, filter)
	if err != nil {
		return "", err
	}
	return jsonText(map[string]any{"count": count, "estimated": false})
}

func toolDatabaseStats(s *Server, args map[string]any) (string, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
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
	var res bson.M
	if err := client.Database(db).RunCommand(ctx, bson.D{{Key: "dbStats", Value: 1}}).Decode(&res); err != nil {
		return "", err
	}
	return jsonText(res)
}

func toolFind(s *Server, args map[string]any) (string, error) {
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}
	filter := bson.D{}
	if raw, ok := argObject(args, "filter"); ok {
		if filter, err = toBSON(raw); err != nil {
			return "", err
		}
	}
	sortDoc := bson.D{}
	if raw, ok := argObject(args, "sort"); ok {
		if sortDoc, err = toBSON(raw); err != nil {
			return "", err
		}
	}
	projection := bson.D{}
	if raw, ok := argObject(args, "projection"); ok {
		if projection, err = toBSON(raw); err != nil {
			return "", err
		}
	}
	skip := argInt(args, "skip", 0)
	if skip < 0 {
		skip = 0
	}
	limit := clampLimit(argInt(args, "limit", 0), 50, 1000)

	ctx, cancel := opCtx()
	defer cancel()

	includeTotal := argBool(args, "includeTotal", true)
	var total int64
	if includeTotal {
		total, err = coll.CountDocuments(ctx, filter)
		if err != nil {
			return "", err
		}
	}
	opts := options.Find().SetSkip(skip).SetLimit(limit)
	if len(sortDoc) > 0 {
		opts.SetSort(sortDoc)
	}
	if len(projection) > 0 {
		opts.SetProjection(projection)
	}
	cursor, err := coll.Find(ctx, filter, opts)
	if err != nil {
		return "", err
	}
	defer cursor.Close(ctx)
	var docs []bson.D
	if err := cursor.All(ctx, &docs); err != nil {
		return "", err
	}
	out := map[string]any{
		"documents": docs, "count": len(docs), "skip": skip, "limit": limit,
	}
	if includeTotal {
		out["total"] = total
	}
	return jsonText(out)
}

func toolAggregate(s *Server, args map[string]any) (string, error) {
	if argBool(args, "propose", false) {
		if !pipelineWrites(args) {
			return "", fmt.Errorf("propose=true is only supported for pipelines with $out or $merge")
		}
		return s.createProposal("mongoui_aggregate", args)
	}
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}
	rawStages, ok := args["pipeline"].([]any)
	if !ok || len(rawStages) == 0 {
		return "", fmt.Errorf("pipeline must be a non-empty array")
	}
	pipeline := make([]bson.D, 0, len(rawStages)+1)
	for i, raw := range rawStages {
		stage, err := toBSON(raw)
		if err != nil {
			return "", fmt.Errorf("pipeline[%d]: %w", i, err)
		}
		if !s.groupEnabled(writeGroup) {
			for _, e := range stage {
				if e.Key == "$out" || e.Key == "$merge" {
					return "", fmt.Errorf("$out and $merge are disabled while the MCP write group is off")
				}
			}
		}
		pipeline = append(pipeline, stage)
	}
	limit := clampLimit(argInt(args, "limit", 0), 1000, 1000)
	pipeline = boundAggregatePipeline(pipeline, limit)

	ctx, cancel := opCtx()
	defer cancel()
	cursor, err := coll.Aggregate(ctx, pipeline)
	if err != nil {
		return "", err
	}
	defer cursor.Close(ctx)
	var docs []bson.D
	if err := cursor.All(ctx, &docs); err != nil {
		return "", err
	}
	return jsonText(map[string]any{"documents": docs, "count": len(docs)})
}
