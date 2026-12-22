// Package automation runs server-side alert rules and scheduled runbooks.
package automation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

const tickInterval = 15 * time.Second

// AlertState is the in-memory runtime state of one alert rule.
type AlertState struct {
	LastRun       string `json:"lastRun,omitempty"`
	LastValue     string `json:"lastValue,omitempty"`
	LastError     string `json:"lastError,omitempty"`
	LastTriggered string `json:"lastTriggered,omitempty"`
	Triggered     bool   `json:"triggered"`
}

// RunbookRun is one execution entry in the runbook history.
type RunbookRun struct {
	At         string `json:"at"`
	Status     string `json:"status"`
	DurationMs int64  `json:"durationMs"`
	Error      string `json:"error,omitempty"`
}

// RunbookState is the in-memory runtime state of one runbook.
type RunbookState struct {
	LastRun    string       `json:"lastRun,omitempty"`
	LastStatus string       `json:"lastStatus,omitempty"`
	LastError  string       `json:"lastError,omitempty"`
	History    []RunbookRun `json:"history,omitempty"`
}

// ReportState is the latest execution status of a scheduled report.
type ReportState struct {
	LastRun    string `json:"lastRun,omitempty"`
	LastStatus string `json:"lastStatus,omitempty"`
	LastError  string `json:"lastError,omitempty"`
	LastCount  int    `json:"lastCount,omitempty"`
}

// Manager evaluates alert rules and runbooks on a fixed tick.
type Manager struct {
	settings *config.Settings
	store    *config.Store
	config   *Store
	mgr      *mongoclient.Manager
	client   *http.Client
	lease    *Lease

	mu       sync.Mutex
	lastRun  map[string]time.Time
	alerts   map[string]AlertState
	runbooks map[string]RunbookState
	reports  map[string]ReportState
	running  map[string]bool
}

func New(settings *config.Settings, store *config.Store, mgr *mongoclient.Manager, lease *Lease, automationStore *Store) *Manager {
	if automationStore == nil {
		automationStore = NewStore(settings, lease)
	}
	return &Manager{
		lease:    lease,
		settings: settings,
		store:    store,
		config:   automationStore,
		mgr:      mgr,
		client:   &http.Client{Timeout: 10 * time.Second},
		lastRun:  map[string]time.Time{},
		alerts:   map[string]AlertState{},
		runbooks: map[string]RunbookState{},
		reports:  map[string]ReportState{},
		running:  map[string]bool{},
	}
}

func (m *Manager) Start(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(tickInterval)
		defer ticker.Stop()
		m.tick(ctx)
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				m.tick(ctx)
			}
		}
	}()
}

func (m *Manager) tick(ctx context.Context) {
	if m.lease != nil && !m.lease.Acquire(ctx) {
		return
	}
	alerts, err := m.config.GetAlerts()
	if err == nil {
		for _, rule := range alerts {
			if !rule.Enabled || rule.IntervalSeconds <= 0 {
				continue
			}
			if !m.due("a:"+rule.ID, rule.IntervalSeconds) {
				continue
			}
			m.claim("a:" + rule.ID)
			go m.runAlert(ctx, rule)
		}
	}
	for _, runbook := range m.config.GetRunbooks() {
		if !runbook.Enabled || runbook.IntervalSeconds <= 0 {
			continue
		}
		if !m.due("r:"+runbook.ID, runbook.IntervalSeconds) {
			continue
		}
		m.claim("r:" + runbook.ID)
		go m.runRunbook(ctx, runbook)
	}
	reports, err := m.config.GetReports()
	if err == nil {
		for _, report := range reports {
			if !report.Enabled || report.IntervalSeconds <= 0 {
				continue
			}
			if !m.due("p:"+report.ID, report.IntervalSeconds) {
				continue
			}
			m.claim("p:" + report.ID)
			go m.runReport(ctx, report)
		}
	}
}

func (m *Manager) due(id string, interval int) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.running[id] {
		return false
	}
	last, ok := m.lastRun[id]
	return !ok || time.Since(last) >= time.Duration(interval)*time.Second
}

func (m *Manager) claim(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.lastRun[id] = time.Now()
	m.running[id] = true
}

func (m *Manager) release(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.running, id)
}

// AcquireNamed lets other background jobs (e.g. scheduled backups) share the
// same leader election. Without a lease it always returns true.
func (m *Manager) AcquireNamed(ctx context.Context, name string) bool {
	if m.lease == nil {
		return true
	}
	return m.lease.AcquireNamed(ctx, name)
}

// AlertStates returns a snapshot for the API.
func (m *Manager) AlertStates() map[string]AlertState {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]AlertState, len(m.alerts))
	for key, value := range m.alerts {
		out[key] = value
	}
	return out
}

// RunbookStates returns a snapshot for the API.
func (m *Manager) RunbookStates() map[string]RunbookState {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]RunbookState, len(m.runbooks))
	for key, value := range m.runbooks {
		value.History = append([]RunbookRun(nil), value.History...)
		out[key] = value
	}
	return out
}

// ReportStates returns a snapshot for the API.
func (m *Manager) ReportStates() map[string]ReportState {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]ReportState, len(m.reports))
	for key, value := range m.reports {
		out[key] = value
	}
	return out
}

func (m *Manager) setReportState(id string, state ReportState) {
	m.mu.Lock()
	m.reports[id] = state
	m.mu.Unlock()
}

// RunReportNow executes a report immediately (used by the admin API).
func (m *Manager) RunReportNow(ctx context.Context, report config.ReportRule) {
	m.runReport(ctx, report)
}

func (m *Manager) clientFor(ctx context.Context, connectionID string) (*mongo.Client, error) {
	if client, err := m.mgr.Get(connectionID); err == nil {
		return client, nil
	}
	connection, ok := m.store.Get(connectionID)
	if !ok {
		return nil, fmt.Errorf("connection %q not found", connectionID)
	}
	if err := m.mgr.Connect(ctx, connection.ID, connection.URI, connection.SSH); err != nil {
		return nil, err
	}
	return m.mgr.Get(connectionID)
}

func (m *Manager) runAlert(ctx context.Context, rule config.AlertRule) {
	defer m.release("a:" + rule.ID)
	state := AlertState{LastRun: time.Now().UTC().Format(time.RFC3339)}
	client, err := m.clientFor(ctx, rule.ConnectionID)
	if err != nil {
		state.LastError = err.Error()
		m.setAlertState(rule.ID, state)
		return
	}
	runCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	value, err := evaluateAlert(runCtx, client, rule)
	if err != nil {
		state.LastError = err.Error()
		m.setAlertState(rule.ID, state)
		return
	}
	state.LastValue = fmt.Sprintf("%.6g", value)
	triggered := (rule.Operator == "below" && value < rule.Threshold) ||
		(rule.Operator != "below" && value > rule.Threshold)
	state.Triggered = triggered
	if !triggered {
		m.setAlertState(rule.ID, state)
		return
	}

	m.mu.Lock()
	previous := m.alerts[rule.ID]
	m.mu.Unlock()
	cooldown := time.Duration(rule.CooldownSeconds) * time.Second
	shouldNotify := !previous.Triggered
	if previous.LastTriggered != "" && cooldown > 0 {
		if at, err := time.Parse(time.RFC3339, previous.LastTriggered); err == nil {
			shouldNotify = shouldNotify || time.Since(at) >= cooldown
		}
	}
	if shouldNotify {
		state.LastTriggered = state.LastRun
		if err := m.notify(ctx, rule, value); err != nil {
			state.LastError = err.Error()
		}
	} else {
		state.LastTriggered = previous.LastTriggered
	}
	m.setAlertState(rule.ID, state)
}

func (m *Manager) setAlertState(id string, state AlertState) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.alerts[id] = state
}

// pipelineHasTerminalWrite reports whether an aggregation pipeline writes into
// another collection. Alerts are read-only and must never do this.
func pipelineHasTerminalWrite(stages []bson.D) bool {
	for _, stage := range stages {
		for _, e := range stage {
			if e.Key == "$out" || e.Key == "$merge" {
				return true
			}
		}
	}
	return false
}

func evaluateAlert(ctx context.Context, client *mongo.Client, rule config.AlertRule) (float64, error) {
	coll := client.Database(rule.Database).Collection(rule.Collection)
	filter := bson.D{}
	if strings.TrimSpace(rule.Filter) != "" {
		if err := bson.UnmarshalExtJSON([]byte(rule.Filter), false, &filter); err != nil {
			return 0, fmt.Errorf("invalid filter: %w", err)
		}
	}
	if rule.Metric == "value" {
		stages := []bson.D{}
		if strings.TrimSpace(rule.Pipeline) != "" {
			if err := bson.UnmarshalExtJSON([]byte(rule.Pipeline), false, &stages); err != nil {
				return 0, fmt.Errorf("invalid pipeline: %w", err)
			}
		}
		cursor, err := coll.Aggregate(ctx, mongo.Pipeline(stages))
		if err != nil {
			return 0, err
		}
		defer cursor.Close(ctx)
		var doc bson.M
		if !cursor.Next(ctx) {
			return 0, errors.New("aggregation returned no rows")
		}
		if err := cursor.Decode(&doc); err != nil {
			return 0, err
		}
		value, ok := numericValue(doc[rule.ValueField])
		if !ok {
			return 0, fmt.Errorf("value field %q is not numeric", rule.ValueField)
		}
		return value, nil
	}
	count, err := coll.CountDocuments(ctx, filter)
	if err != nil {
		return 0, err
	}
	return float64(count), nil
}

func numericValue(value any) (float64, bool) {
	switch v := value.(type) {
	case int32:
		return float64(v), true
	case int64:
		return float64(v), true
	case float64:
		return v, true
	case float32:
		return float64(v), true
	default:
		return 0, false
	}
}

func (m *Manager) notify(ctx context.Context, rule config.AlertRule, value float64) error {
	payload := map[string]any{
		"rule":       rule.Name,
		"id":         rule.ID,
		"connection": rule.ConnectionID,
		"database":   rule.Database,
		"collection": rule.Collection,
		"value":      value,
		"operator":   rule.Operator,
		"threshold":  rule.Threshold,
		"at":         time.Now().UTC().Format(time.RFC3339),
	}
	var failures []string
	if strings.TrimSpace(rule.WebhookURL) != "" {
		if err := m.sendWebhook(ctx, rule, payload); err != nil {
			failures = append(failures, "webhook: "+err.Error())
		}
	}
	if strings.TrimSpace(rule.EmailTo) != "" {
		if err := m.sendEmail(ctx, rule, value); err != nil {
			failures = append(failures, "email: "+err.Error())
		}
	}
	if len(failures) > 0 {
		return errors.New(strings.Join(failures, "; "))
	}
	return nil
}

func (m *Manager) runReport(ctx context.Context, report config.ReportRule) {
	defer m.release("p:" + report.ID)
	state := ReportState{LastRun: time.Now().UTC().Format(time.RFC3339)}
	client, err := m.clientFor(ctx, report.ConnectionID)
	if err != nil {
		state.LastStatus = "error"
		state.LastError = err.Error()
		m.setReportState(report.ID, state)
		return
	}
	runCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	docs, err := buildReportDocuments(runCtx, client, report)
	if err != nil {
		state.LastStatus = "error"
		state.LastError = err.Error()
		m.setReportState(report.ID, state)
		return
	}
	rawDocs, err := extJSONDocs(docs)
	if err != nil {
		state.LastStatus = "error"
		state.LastError = err.Error()
		m.setReportState(report.ID, state)
		return
	}
	state.LastCount = len(docs)
	payload := map[string]any{
		"report":     report.Name,
		"id":         report.ID,
		"connection": report.ConnectionID,
		"database":   report.Database,
		"collection": report.Collection,
		"at":         time.Now().UTC().Format(time.RFC3339),
		"count":      len(docs),
		"documents":  rawDocs,
	}
	var failures []string
	if strings.TrimSpace(report.WebhookURL) != "" {
		if err := m.postWebhook(ctx, report.WebhookURL, report.WebhookSecret, payload); err != nil {
			failures = append(failures, "webhook: "+err.Error())
		}
	}
	if strings.TrimSpace(report.EmailTo) != "" {
		body, err := json.MarshalIndent(payload, "", "  ")
		if err != nil {
			failures = append(failures, "email body: "+err.Error())
		} else {
			text := truncateReport(string(body), 100<<10)
			if err := m.sendMail(ctx, report.EmailTo, "[MongoUI] "+report.Name+" report", text); err != nil {
				failures = append(failures, "email: "+err.Error())
			}
		}
	}
	if len(failures) == 0 {
		state.LastStatus = "ok"
	} else {
		state.LastStatus = "error"
		state.LastError = strings.Join(failures, "; ")
	}
	m.setReportState(report.ID, state)
}

func buildReportDocuments(ctx context.Context, client *mongo.Client, report config.ReportRule) ([]bson.D, error) {
	filter := bson.D{}
	if strings.TrimSpace(report.Filter) != "" {
		if err := bson.UnmarshalExtJSON([]byte(report.Filter), false, &filter); err != nil {
			return nil, fmt.Errorf("invalid filter: %w", err)
		}
	}
	limit := report.Limit
	if limit <= 0 {
		limit = 50
	}
	if limit > 500 {
		limit = 500
	}
	coll := client.Database(report.Database).Collection(report.Collection)
	var docs []bson.D
	if strings.TrimSpace(report.Pipeline) != "" {
		var pipeline []bson.D
		if err := bson.UnmarshalExtJSON([]byte(report.Pipeline), false, &pipeline); err != nil {
			return nil, fmt.Errorf("invalid pipeline: %w", err)
		}
		for _, stage := range pipeline {
			for _, e := range stage {
				if e.Key == "$out" || e.Key == "$merge" {
					return nil, errors.New("reports are read-only; $out and $merge are not allowed")
				}
			}
		}
		if len(filter) > 0 {
			pipeline = append([]bson.D{{{Key: "$match", Value: filter}}}, pipeline...)
		}
		pipeline = append(pipeline, bson.D{{Key: "$limit", Value: limit}})
		cursor, err := coll.Aggregate(ctx, pipeline)
		if err != nil {
			return nil, err
		}
		defer cursor.Close(ctx)
		if err := cursor.All(ctx, &docs); err != nil {
			return nil, err
		}
		return docs, nil
	}
	cursor, err := coll.Find(ctx, filter, options.Find().SetLimit(int64(limit)))
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)
	if err := cursor.All(ctx, &docs); err != nil {
		return nil, err
	}
	return docs, nil
}

func extJSONDocs(docs []bson.D) ([]json.RawMessage, error) {
	out := make([]json.RawMessage, len(docs))
	for i, doc := range docs {
		raw, err := bson.MarshalExtJSON(doc, false, false)
		if err != nil {
			return nil, err
		}
		out[i] = raw
	}
	return out, nil
}

func truncateReport(text string, max int) string {
	if len(text) <= max {
		return text
	}
	return text[:max] + "\n… (truncated)"
}
