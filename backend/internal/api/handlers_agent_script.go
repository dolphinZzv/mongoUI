package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mongoui/internal/agent"
	"mongoui/internal/mcp"
	"mongoui/internal/mongoscript"
)

const agentScriptMaxBytes = 64 << 10

func agentConnectionAllowed(access mcp.AgentAccess, id string) bool {
	if len(access.Connections) == 0 {
		return true
	}
	for _, allowed := range access.Connections {
		if allowed == id {
			return true
		}
	}
	return false
}

func agentConnectionWritable(access mcp.AgentAccess, id string) bool {
	if access.Writable == nil {
		return true
	}
	for _, allowed := range access.Writable {
		if allowed == id {
			return true
		}
	}
	return false
}

func agentHasScope(access mcp.AgentAccess, scope string) bool {
	for _, item := range access.Scopes {
		if item == scope {
			return true
		}
	}
	return false
}

func (a *API) recordAgentScriptAudit(access mcp.AgentAccess, connectionID, database string, err error) {
	if a.audit == nil {
		return
	}
	status := http.StatusOK
	errText := ""
	if err != nil {
		status = http.StatusInternalServerError
		errText = err.Error()
	}
	a.audit.add(auditEntry{
		Actor:        access.Actor,
		TokenID:      access.TokenID,
		IP:           access.IP,
		ConnectionID: connectionID,
		Database:     database,
		Method:       "AI",
		Operation:    "run_script",
		Path:         "/api/ai/agent/chat",
		Status:       status,
		Error:        errText,
	})
}

// agentScriptTool exposes mongosh-style JS execution to the built-in assistant
// only when the account explicitly enables the dangerous direct-script setting.
// It reuses the script console parser/runner and enforces the same connection,
// read-only, role and PAT-scope checks before executing anything.
func (a *API) agentScriptTool(access mcp.AgentAccess, timeout time.Duration) agent.Tool {
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	return agent.Tool{
		Name: "mongoui_run_script",
		Description: "Execute a mongosh-style MongoDB JavaScript script directly against a database. " +
			"Supports const/let/var bindings, if/else, for...of, while, break/continue, print/printjson, " +
			"expressions, BSON constructors (ObjectId/ISODate/NumberLong/...), and collection methods such as " +
			"find/findOne/aggregate/countDocuments/distinct/insertOne/insertMany/updateOne/updateMany/replaceOne/deleteOne/deleteMany/" +
			"findOneAndUpdate/findOneAndReplace/findOneAndDelete/createIndex/createIndexes/dropIndex/drop/bulkWrite, plus db.getCollectionNames/" +
			"getCollectionInfos/stats/version/createCollection/dropDatabase/runCommand, use <db> and cursor chains (sort/skip/limit/projection/toArray/count/explain). " +
			"Function and class definitions are NOT supported. " +
			"When the account has enabled direct script execution, write statements run immediately without approval or automatic rollback. " +
			"The connection must already be open (call mongoui_connect first).",
		Parameters: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"connectionId": map[string]any{"type": "string", "description": "Connection id from mongoui_list_connections"},
				"database":     map[string]any{"type": "string", "description": "Database to run the script against"},
				"script":       map[string]any{"type": "string", "description": "mongosh-style script to execute"},
				"limit":        map[string]any{"type": "number", "description": "Optional max documents returned by find/aggregate (default 50, max 1000)"},
			},
			"required": []string{"connectionId", "database", "script"},
		},
		Run: func(ctx context.Context, args map[string]any) (resultText string, runErr error) {
			connectionID, _ := args["connectionId"].(string)
			connectionID = strings.TrimSpace(connectionID)
			database, _ := args["database"].(string)
			database = strings.TrimSpace(database)
			script, _ := args["script"].(string)
			if connectionID == "" || database == "" || strings.TrimSpace(script) == "" {
				return "", errors.New("connectionId, database and script are required")
			}
			if len(script) > agentScriptMaxBytes {
				return "", fmt.Errorf("script must be at most %d KiB", agentScriptMaxBytes>>10)
			}
			if !agentHasScope(access, "read") {
				return "", errors.New("script execution requires read permission")
			}
			if !agentConnectionAllowed(access, connectionID) {
				return "", fmt.Errorf("account is not allowed to access connection %q", connectionID)
			}
			connection, found := a.store.Get(connectionID)
			if !found {
				return "", fmt.Errorf("unknown connection %q (use mongoui_list_connections)", connectionID)
			}
			defer func() {
				a.recordAgentScriptAudit(access, connectionID, database, runErr)
			}()
			stmts, err := mongoscript.Parse(script)
			if err != nil {
				return "", err
			}
			if len(stmts) == 0 {
				return "", errors.New("script is empty")
			}
			wrote := mongoscript.IsWrite(stmts)
			if wrote {
				if !agentHasScope(access, "write") {
					return "", errors.New("script contains write operations and requires write permission")
				}
				if !agentConnectionWritable(access, connectionID) {
					return "", fmt.Errorf("connection %q is read-only for this account", connectionID)
				}
				if connection.ReadOnly {
					return "", fmt.Errorf("connection %q is marked read-only; write operations are disabled", connection.Name)
				}
			}
			client, err := a.mgr.Get(connectionID)
			if err != nil {
				return "", fmt.Errorf("connection is not active; call mongoui_connect first: %w", err)
			}
			limit := int64(defaultLimit)
			if raw, ok := args["limit"].(float64); ok && raw > 0 {
				limit = int64(raw)
			}
			if limit > maxLimit {
				limit = maxLimit
			}
			execCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			payload, err := executeScriptStatements(execCtx, client, database, stmts, limit)
			if err != nil {
				return "", err
			}
			raw, err := json.Marshal(payload)
			if err != nil {
				return "", err
			}
			return string(raw), nil
		},
	}
}
