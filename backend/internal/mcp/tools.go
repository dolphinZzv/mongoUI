package mcp

import (
	"fmt"

	"go.mongodb.org/mongo-driver/bson"
)

// toolGroup identifies the read/write group a tool belongs to. Groups can be
// enabled or disabled independently (see config.MCPSettings).
type toolGroup string

const (
	readGroup  toolGroup = "read"
	writeGroup toolGroup = "write"
)

type tool struct {
	name        string
	description string
	inputSchema map[string]any
	group       toolGroup
	run         func(*Server, map[string]any) (string, error)
}

// toolGroup returns the group a tool belongs to. Tools default to the read
// group; only write tools set the field explicitly.
func (t tool) toolGroup() toolGroup {
	if t.group == writeGroup {
		return writeGroup
	}
	return readGroup
}

func writableAllowed(ids []string, connectionID string) bool {
	if ids == nil {
		return true
	}
	for _, id := range ids {
		if id == connectionID {
			return true
		}
	}
	return false
}

func connectionAllowed(ids []string, connectionID string) bool {
	if len(ids) == 0 {
		return true
	}
	for _, id := range ids {
		if id == connectionID {
			return true
		}
	}
	return false
}

func hasScope(scopes []string, want string) bool {
	for _, scope := range scopes {
		if scope == want {
			return true
		}
	}
	return false
}

// hasTerminalStage reports whether a stage writes to another collection.
// MongoDB requires $out/$merge to be the final stage, so callers must not append
// a $limit after one.
func hasTerminalStage(stage bson.D) bool {
	for _, e := range stage {
		if e.Key == "$out" || e.Key == "$merge" {
			return true
		}
	}
	return false
}

// boundAggregatePipeline appends a defensive $limit unless the pipeline already
// ends in a terminal write stage. Appending after $out/$merge would make an
// otherwise valid write pipeline fail.
func boundAggregatePipeline(pipeline []bson.D, limit int64) []bson.D {
	for _, stage := range pipeline {
		if hasTerminalStage(stage) {
			return pipeline
		}
	}
	return append(pipeline, bson.D{{Key: "$limit", Value: limit}})
}

// pipelineWrites reports whether an aggregation pipeline contains a terminal
// write stage. It accepts both JSON-decoded []any and typed stage slices.
func pipelineWrites(args map[string]any) bool {
	raw, ok := args["pipeline"]
	if !ok {
		return false
	}
	var stages []any
	switch value := raw.(type) {
	case []any:
		stages = value
	case []map[string]any:
		for _, stage := range value {
			stages = append(stages, stage)
		}
	default:
		return false
	}
	for _, rawStage := range stages {
		stage, ok := rawStage.(map[string]any)
		if !ok {
			continue
		}
		if _, found := stage["$out"]; found {
			return true
		}
		if _, found := stage["$merge"]; found {
			return true
		}
	}
	return false
}

// callTool dispatches a tool with full local access (stdio transport).
func (s *Server) callTool(name string, args map[string]any) (string, error) {
	return s.callToolWithScopes(name, args, allScopes, nil, nil, auditMeta{Actor: "stdio"})
}

// callToolWithScopes rejects tools whose group is disabled or not granted to
// the PAT that authorized the HTTP request.
func (s *Server) callToolWithScopes(name string, args map[string]any, scopes, connections, writable []string, audit auditMeta) (string, error) {
	for _, t := range tools {
		if t.name != name {
			continue
		}
		group := t.toolGroup()
		if !s.groupEnabled(group) {
			return "", fmt.Errorf("tool %q is disabled: the MCP %s group is turned off", name, group)
		}
		if group == writeGroup && !hasScope(scopes, scopeWrite) {
			return "", fmt.Errorf("tool %q requires a token with the %s scope", name, scopeWrite)
		}
		if group == readGroup && !hasScope(scopes, scopeRead) {
			return "", fmt.Errorf("tool %q requires a token with the %s scope", name, scopeRead)
		}
		// Aggregation is a read-group tool but $out/$merge mutate data. A
		// read-scoped PAT must not be able to write through this side door.
		if t.name == "mongoui_aggregate" && !hasScope(scopes, scopeWrite) && pipelineWrites(args) {
			return "", fmt.Errorf("tool %q requires a token with the %s scope when the pipeline contains $out or $merge", name, scopeWrite)
		}
		if args == nil {
			args = map[string]any{}
		}
		// Internal metadata used by proposal creation. It is never exposed to
		// clients and is removed before persisting proposal arguments.
		args["_actor"] = audit.Actor
		targetConnection := ""
		if raw, ok := args["connectionId"]; ok {
			id, _ := raw.(string)
			targetConnection = id
			if id != "" && !connectionAllowed(connections, id) {
				return "", fmt.Errorf("token is not allowed to access connection %q", id)
			}
		}
		if t.name == "mongoui_apply_proposal" || t.name == "mongoui_rollback_proposal" {
			if raw, ok := args["proposalId"]; ok {
				id, _ := raw.(string)
				if proposal, found := s.proposals.get(id); found && !connectionAllowed(connections, proposal.ConnectionID) {
					return "", fmt.Errorf("token is not allowed to access connection %q", proposal.ConnectionID)
				}
			}
		}
		if targetConnection == "" && (t.name == "mongoui_apply_proposal" || t.name == "mongoui_rollback_proposal") {
			if id := argStrDefault(args, "proposalId", ""); id != "" {
				if proposal, found := s.proposals.get(id); found {
					targetConnection = proposal.ConnectionID
				}
			}
		}
		if group == writeGroup && targetConnection != "" && !writableAllowed(writable, targetConnection) {
			return "", fmt.Errorf("token is read-only for connection %q", targetConnection)
		}
		if t.name == "mongoui_list_connections" || t.name == "mongoui_list_proposals" {
			args["_allowedConnections"] = connections
		}
		text, err := t.run(s, args)
		if group == writeGroup {
			s.recordAudit(t.name, args, audit, err)
		}
		return text, err
	}
	return "", fmt.Errorf("unknown tool: %s", name)
}

// toolDefs returns the advertised tools with full local access.
func (s *Server) toolDefs() []map[string]any {
	return s.toolDefsForScopes(allScopes)
}

// toolDefsForScopes hides groups that are disabled globally or not granted to
// the caller's PAT. Each definition carries its group (and the standard
// readOnlyHint annotation) so clients can reason about read vs write tools.
func (s *Server) toolDefsForScopes(scopes []string) []map[string]any {
	cfg := s.settings.GetMCP()
	defs := make([]map[string]any, 0, len(tools))
	for _, t := range tools {
		group := t.toolGroup()
		switch group {
		case readGroup:
			if !cfg.Read || !hasScope(scopes, scopeRead) {
				continue
			}
		case writeGroup:
			if !cfg.Write || !hasScope(scopes, scopeWrite) {
				continue
			}
		}
		defs = append(defs, map[string]any{
			"name":        t.name,
			"description": t.description,
			"inputSchema": t.inputSchema,
			"group":       string(group),
			"annotations": map[string]any{"readOnlyHint": group == readGroup},
		})
	}
	return defs
}
