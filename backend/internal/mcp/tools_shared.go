package mcp

import (
	"fmt"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

// --- shared helpers ---------------------------------------------------------

func target(s *Server, args map[string]any) (*mongo.Collection, error) {
	id, err := argStr(args, "connectionId")
	if err != nil {
		return nil, err
	}
	return targetFrom(s, id, args)
}

func targetFrom(s *Server, id string, args map[string]any) (*mongo.Collection, error) {
	db, err := argStr(args, "database")
	if err != nil {
		return nil, err
	}
	coll, err := argStr(args, "collection")
	if err != nil {
		return nil, err
	}
	client, err := s.client(id)
	if err != nil {
		return nil, err
	}
	return client.Database(db).Collection(coll), nil
}

func docsToAny(docs []bson.D) []any {
	out := make([]any, len(docs))
	for i, d := range docs {
		out[i] = d
	}
	return out
}

func hasUpdateOperator(update bson.D) bool {
	for _, e := range update {
		if strings.HasPrefix(e.Key, "$") {
			return true
		}
	}
	return false
}

func toolExplain(s *Server, args map[string]any) (string, error) {
	coll, err := target(s, args)
	if err != nil {
		return "", err
	}

	verbosity := "queryPlanner"
	if v := argStrDefault(args, "verbosity", ""); v != "" {
		switch v {
		case "queryPlanner", "executionStats", "allPlansExecution":
			verbosity = v
		default:
			return "", fmt.Errorf("verbosity must be queryPlanner, executionStats or allPlansExecution")
		}
	}

	queryType := "find"
	if v := argStrDefault(args, "type", ""); v != "" {
		queryType = strings.ToLower(v)
	}

	var plan bson.D
	switch queryType {
	case "find":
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
		plan = bson.D{{Key: "find", Value: coll.Name()}}
		if len(filter) > 0 {
			plan = append(plan, bson.E{Key: "filter", Value: filter})
		}
		if len(sortDoc) > 0 {
			plan = append(plan, bson.E{Key: "sort", Value: sortDoc})
		}
		if len(projection) > 0 {
			plan = append(plan, bson.E{Key: "projection", Value: projection})
		}
		if limit := argInt(args, "limit", 0); limit > 0 {
			plan = append(plan, bson.E{Key: "limit", Value: limit})
		}
	case "aggregate":
		rawStages, ok := args["pipeline"].([]any)
		if !ok || len(rawStages) == 0 {
			return "", fmt.Errorf("pipeline must be a non-empty array")
		}
		stages := make([]bson.D, 0, len(rawStages))
		for i, raw := range rawStages {
			stage, err := toBSON(raw)
			if err != nil {
				return "", fmt.Errorf("pipeline[%d]: %w", i, err)
			}
			stages = append(stages, stage)
		}
		plan = bson.D{
			{Key: "aggregate", Value: coll.Name()},
			{Key: "pipeline", Value: stages},
			{Key: "cursor", Value: bson.D{}},
		}
	default:
		return "", fmt.Errorf(`type must be "find" or "aggregate"`)
	}

	ctx, cancel := opCtx()
	defer cancel()

	var res bson.D
	cmd := bson.D{{Key: "explain", Value: plan}, {Key: "verbosity", Value: verbosity}}
	if err := coll.Database().RunCommand(ctx, cmd).Decode(&res); err != nil {
		return "", err
	}
	return jsonText(res)
}

// AgentAccess carries the effective permissions for MongoUI's built-in agent.
// It mirrors the PAT scope/connection checks used by MCP tools so the agent can
// never bypass account roles, read-only connections or connection allowlists.
