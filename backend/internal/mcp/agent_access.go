package mcp

import "fmt"

type AgentAccess struct {
	Scopes      []string
	Connections []string
	Writable    []string
	Actor       string
	TokenID     string
	IP          string
}

func agentToolHidden(name string) bool {
	switch name {
	case "mongoui_apply_proposal", "mongoui_rollback_proposal", "mongoui_list_proposals":
		return true
	default:
		return false
	}
}

// AgentToolDefs returns tool definitions available to the built-in agent. It
// intentionally ignores the global MCP enable switch: the in-app assistant is
// independent from exposing the external MCP endpoint.
func (s *Server) AgentToolDefs(access AgentAccess) []map[string]any {
	defs := make([]map[string]any, 0, len(tools))
	for _, t := range tools {
		if agentToolHidden(t.name) {
			continue
		}
		group := t.toolGroup()
		if group == readGroup && !hasScope(access.Scopes, scopeRead) {
			continue
		}
		if group == writeGroup && !hasScope(access.Scopes, scopeWrite) {
			continue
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

// CallAgentTool executes a tool for the built-in agent with the same permission
// checks as MCP. Write tools are forced into proposal mode so the agent cannot
// mutate data without administrator approval.
func (s *Server) CallAgentTool(access AgentAccess, name string, input map[string]any) (string, error) {
	if agentToolHidden(name) {
		return "", fmt.Errorf("tool %q is not available to the built-in agent", name)
	}
	args := cloneMap(input)
	if args == nil {
		args = map[string]any{}
	}
	for _, t := range tools {
		if t.name != name {
			continue
		}
		group := t.toolGroup()
		if group == writeGroup && !hasScope(access.Scopes, scopeWrite) {
			return "", fmt.Errorf("tool %q requires write permission", name)
		}
		if group == readGroup && !hasScope(access.Scopes, scopeRead) {
			return "", fmt.Errorf("tool %q requires read permission", name)
		}
		if name == "mongoui_aggregate" && pipelineWrites(args) {
			if !hasScope(access.Scopes, scopeWrite) {
				return "", fmt.Errorf("tool %q requires write permission for $out/$merge", name)
			}
			args["propose"] = true
		}
		if group == writeGroup {
			args["propose"] = true
		}
		audit := auditMeta{Actor: access.Actor, TokenID: access.TokenID, IP: access.IP}
		args["_actor"] = audit.Actor
		targetConnection := ""
		if raw, ok := args["connectionId"]; ok {
			id, _ := raw.(string)
			targetConnection = id
			if id != "" && !connectionAllowed(access.Connections, id) {
				return "", fmt.Errorf("account is not allowed to access connection %q", id)
			}
		}
		if group == writeGroup && targetConnection != "" && !writableAllowed(access.Writable, targetConnection) {
			return "", fmt.Errorf("connection %q is read-only for this account", targetConnection)
		}
		if raw, ok := args["targetConnectionId"]; ok {
			if id, _ := raw.(string); id != "" {
				if !connectionAllowed(access.Connections, id) {
					return "", fmt.Errorf("account is not allowed to access connection %q", id)
				}
				if group == writeGroup && !writableAllowed(access.Writable, id) {
					return "", fmt.Errorf("connection %q is read-only for this account", id)
				}
			}
		}
		if name == "mongoui_list_connections" {
			args["_allowedConnections"] = access.Connections
		}
		text, err := t.run(s, args)
		if group == writeGroup {
			s.recordAudit(t.name, args, audit, err)
		}
		return text, err
	}
	return "", fmt.Errorf("unknown tool: %s", name)
}
