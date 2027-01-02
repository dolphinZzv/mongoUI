package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"go.mongodb.org/mongo-driver/mongo"

	"mongoui/internal/mongoscript"
)

const (
	scriptMaxBytes       = 256 << 10
	maxScriptResultBytes = 8 << 20
)

type scriptRequest struct {
	Script string `json:"script"`
	// Limit optionally caps the documents returned by find/aggregate.
	Limit int64 `json:"limit"`
}

// runScript parses and executes a mongosh-style script against the database in
// the URL. Scripts that only read are allowed everywhere; scripts containing a
// write require a writable connection and account.
func (a *API) runScript(w http.ResponseWriter, r *http.Request) {
	client, err := a.client(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}

	var req scriptRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	if strings.TrimSpace(req.Script) == "" {
		badRequest(w, errors.New("script is required"))
		return
	}
	if len(req.Script) > scriptMaxBytes {
		badRequest(w, fmt.Errorf("script must be at most %d KiB", scriptMaxBytes>>10))
		return
	}

	stmts, err := mongoscript.Parse(req.Script)
	if err != nil {
		badRequest(w, err)
		return
	}
	if len(stmts) == 0 {
		badRequest(w, errors.New("script is empty"))
		return
	}

	wrote := mongoscript.IsWrite(stmts)
	if wrote && !a.requireWrite(w, r) {
		return
	}
	readOnly := false
	if a.auth != nil {
		readOnly = !a.auth.CanWrite(r) ||
			!a.auth.CanWriteConnection(r, chi.URLParam(r, "id"))
	}
	if err := a.ensureWritable(r); err != nil {
		readOnly = true
	}

	limit := req.Limit
	if limit <= 0 {
		limit = defaultLimit
	}
	if limit > maxLimit {
		limit = maxLimit
	}

	ctx, cancel := withTimeout(r)
	defer cancel()
	payload, err := executeScriptStatements(ctx, client, chi.URLParam(r, "db"), stmts, limit, readOnly)
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, payload)
}

// executeScriptStatements runs parsed mongosh statements and returns the same
// response payload used by the script console and the AI script tool.
func executeScriptStatements(ctx context.Context, client *mongo.Client, database string, stmts []mongoscript.Statement, limit int64, readOnly bool) (map[string]any, error) {
	runner := &mongoscript.Runner{
		DB:           client.Database(database),
		DefaultLimit: limit,
		MaxLimit:     maxLimit,
		ReadOnly:     readOnly,
	}
	results := runner.Run(ctx, stmts)

	payload := make([]map[string]any, 0, len(results))
	for _, res := range results {
		item := map[string]any{
			"statement": res.Statement,
			"ok":        res.OK,
			"kind":      res.Kind,
		}
		if res.Error != "" {
			item["error"] = res.Error
		}
		switch res.Kind {
		case "documents":
			raw, err := toExtJSON(res.Documents)
			if err != nil {
				return nil, err
			}
			item["documents"] = raw
			item["count"] = res.Count
		case "value", "write", "ack":
			raw, err := toExtJSON(res.Value)
			if err != nil {
				return nil, err
			}
			item["value"] = raw
		}
		payload = append(payload, item)
	}

	response := map[string]any{
		"results": payload,
		"summary": mongoscript.Summary(stmts),
		"wrote":   mongoscript.IsWrite(stmts),
		"stdout":  runner.Stdout,
	}
	raw, err := json.Marshal(response)
	if err == nil && len(raw) > maxScriptResultBytes {
		return nil, fmt.Errorf("script result exceeded %d MiB; reduce limit/projection or narrow the query", maxScriptResultBytes>>20)
	}
	return response, nil
}
