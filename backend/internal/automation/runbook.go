package automation

import (
	"context"
	"log"
	"mongoui/internal/config"
	"mongoui/internal/mongoscript"
	"time"
)

func (m *Manager) runRunbook(ctx context.Context, runbook config.Runbook) {
	defer m.release("r:" + runbook.ID)
	start := time.Now()
	status := RunbookRun{At: start.UTC().Format(time.RFC3339), Status: "success"}
	stmts, err := mongoscript.Parse(runbook.Script)
	if err != nil {
		status.Status = "error"
		status.Error = err.Error()
		m.appendRunbook(runbook.ID, status)
		return
	}
	connection, found := m.store.Get(runbook.ConnectionID)
	if !found {
		status.Status = "error"
		status.Error = "connection not found"
		m.appendRunbook(runbook.ID, status)
		return
	}
	if connection.ReadOnly && mongoscript.IsWrite(stmts) {
		status.Status = "error"
		status.Error = "connection is read-only; runbook write statements are disabled"
		m.appendRunbook(runbook.ID, status)
		return
	}
	client, err := m.clientFor(ctx, runbook.ConnectionID)
	if err != nil {
		status.Status = "error"
		status.Error = err.Error()
		m.appendRunbook(runbook.ID, status)
		return
	}
	timeout := time.Duration(runbook.TimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	runner := &mongoscript.Runner{
		DB:           client.Database(runbook.Database),
		DefaultLimit: 100,
		MaxLimit:     1000,
		ReadOnly:     connection.ReadOnly,
	}
	results := runner.Run(runCtx, stmts)
	for _, result := range results {
		if !result.OK {
			status.Status = "error"
			status.Error = result.Error
			break
		}
	}
	status.DurationMs = time.Since(start).Milliseconds()
	m.appendRunbook(runbook.ID, status)
}

func (m *Manager) appendRunbook(id string, run RunbookRun) {
	m.mu.Lock()
	defer m.mu.Unlock()
	state := m.runbooks[id]
	state.LastRun = run.At
	state.LastStatus = run.Status
	state.LastError = run.Error
	state.History = append([]RunbookRun{run}, state.History...)
	if len(state.History) > 20 {
		state.History = state.History[:20]
	}
	m.runbooks[id] = state
}

// RunRunbook executes a runbook immediately (manual run).
func (m *Manager) RunRunbook(ctx context.Context, runbook config.Runbook) {
	m.claim("r:" + runbook.ID)
	m.runRunbook(ctx, runbook)
}

// Test sends a test notification for a rule without evaluating it.
func (m *Manager) Test(ctx context.Context, rule config.AlertRule) error {
	return m.notify(ctx, rule, rule.Threshold)
}

// LogStartup records the automation manager start for operators.
func LogStartup(leaderElection bool) {
	if leaderElection {
		log.Printf("automation scheduler started with Mongo lease (tick %s)", tickInterval)
		return
	}
	log.Printf("automation scheduler started in single-instance mode (tick %s)", tickInterval)
}
