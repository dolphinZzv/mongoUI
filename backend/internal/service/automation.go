package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"

	"mongoui/internal/automation"
	"mongoui/internal/config"
)

type AlertView struct {
	config.AlertRule
	WebhookSecret    string `json:"webhookSecret,omitempty"`
	HasWebhookSecret bool   `json:"hasWebhookSecret"`
}

type ReportView struct {
	config.ReportRule
	WebhookSecret    string `json:"webhookSecret,omitempty"`
	HasWebhookSecret bool   `json:"hasWebhookSecret"`
}

type SMTPView struct {
	Enabled     bool   `json:"enabled"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	Username    string `json:"username"`
	From        string `json:"from"`
	HasPassword bool   `json:"hasPassword"`
}

type SMTPInput struct {
	Enabled  bool   `json:"enabled"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
	From     string `json:"from"`
}

// AutomationService owns alert/runbook/report validation, persistence and
// background-run dispatch independent of the HTTP layer.
type AutomationService struct {
	connections *config.Store
	store       *automation.Store
	manager     *automation.Manager
}

func NewAutomation(connections *config.Store, store *automation.Store, manager *automation.Manager) *AutomationService {
	if store == nil {
		if connections == nil {
			store = automation.NewStore(config.NewSettings(config.DefaultMCPSettings()), nil)
		} else {
			store = automation.NewStore(connectionsSettings(connections), nil)
		}
	}
	return &AutomationService{connections: connections, store: store, manager: manager}
}

func connectionsSettings(store *config.Store) *config.Settings {
	// Callers always provide an explicit store from API.New; this fallback is
	// only for unusually constructed tests.
	return config.NewSettings(config.DefaultMCPSettings())
}

func (s *AutomationService) GetAlerts() ([]AlertView, map[string]any, error) {
	rules, err := s.store.GetAlerts()
	if err != nil {
		return nil, nil, err
	}
	views := make([]AlertView, 0, len(rules))
	for _, rule := range rules {
		hasSecret := rule.WebhookSecret != ""
		rule.WebhookSecret = ""
		views = append(views, AlertView{AlertRule: rule, HasWebhookSecret: hasSecret})
	}
	statuses := map[string]any{}
	if s.manager != nil {
		statuses = toAnyMap(s.manager.AlertStates())
	}
	return views, statuses, nil
}

func pipelineHasTerminalWrite(pipeline []bson.D) bool {
	for _, stage := range pipeline {
		for _, e := range stage {
			if e.Key == "$out" || e.Key == "$merge" {
				return true
			}
		}
	}
	return false
}

func (s *AutomationService) UpdateAlerts(in []config.AlertRule) error {
	existing, _ := s.store.GetAlerts()
	secrets := map[string]string{}
	for _, rule := range existing {
		secrets[rule.ID] = rule.WebhookSecret
	}
	rules := make([]config.AlertRule, 0, len(in))
	for _, rule := range in {
		rule.ID = strings.TrimSpace(rule.ID)
		rule.Name = strings.TrimSpace(rule.Name)
		rule.ConnectionID = strings.TrimSpace(rule.ConnectionID)
		rule.Database = strings.TrimSpace(rule.Database)
		rule.Collection = strings.TrimSpace(rule.Collection)
		rule.Filter = strings.TrimSpace(rule.Filter)
		rule.Pipeline = strings.TrimSpace(rule.Pipeline)
		rule.ValueField = strings.TrimSpace(rule.ValueField)
		rule.WebhookURL = strings.TrimSpace(rule.WebhookURL)
		rule.EmailTo = strings.TrimSpace(rule.EmailTo)
		if rule.ID == "" || rule.Name == "" || rule.ConnectionID == "" || rule.Database == "" || rule.Collection == "" {
			return invalid(errors.New("alert id, name, connection, database and collection are required"))
		}
		if s.connections != nil {
			if _, ok := s.connections.Get(rule.ConnectionID); !ok {
				return invalid(errors.New("alert connection does not exist"))
			}
		}
		if rule.Metric != "value" {
			rule.Metric = "count"
		}
		if rule.Operator != "below" {
			rule.Operator = "above"
		}
		if rule.IntervalSeconds < 5 {
			rule.IntervalSeconds = 5
		}
		if rule.IntervalSeconds > 86400 {
			rule.IntervalSeconds = 86400
		}
		if rule.CooldownSeconds < 0 {
			rule.CooldownSeconds = 0
		}
		if rule.Filter != "" {
			var filter bson.D
			if err := bson.UnmarshalExtJSON([]byte(rule.Filter), false, &filter); err != nil {
				return invalid(errors.New("invalid alert filter: " + err.Error()))
			}
		}
		if rule.Pipeline != "" {
			var pipeline []bson.D
			if err := bson.UnmarshalExtJSON([]byte(rule.Pipeline), false, &pipeline); err != nil {
				return invalid(errors.New("invalid alert pipeline: " + err.Error()))
			}
			if pipelineHasTerminalWrite(pipeline) {
				return invalid(errors.New("alerts are read-only; $out and $merge are not allowed"))
			}
		}
		if rule.WebhookSecret == "" {
			rule.WebhookSecret = secrets[rule.ID]
		}
		rules = append(rules, rule)
	}
	return s.store.SetAlerts(rules)
}

func (s *AutomationService) TestAlert(ctx context.Context, rule config.AlertRule) error {
	if s.manager == nil {
		return errors.New("automation is not running")
	}
	callCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	return s.manager.Test(callCtx, rule)
}

func (s *AutomationService) GetRunbooks() ([]config.Runbook, map[string]any) {
	statuses := map[string]any{}
	if s.manager != nil {
		statuses = toAnyMap(s.manager.RunbookStates())
	}
	return s.store.GetRunbooks(), statuses
}

func (s *AutomationService) UpdateRunbooks(in []config.Runbook) error {
	runbooks := make([]config.Runbook, 0, len(in))
	for _, runbook := range in {
		runbook.ID = strings.TrimSpace(runbook.ID)
		runbook.Name = strings.TrimSpace(runbook.Name)
		runbook.ConnectionID = strings.TrimSpace(runbook.ConnectionID)
		runbook.Database = strings.TrimSpace(runbook.Database)
		if runbook.ID == "" || runbook.Name == "" || runbook.ConnectionID == "" || runbook.Database == "" {
			return invalid(errors.New("runbook id, name, connection and database are required"))
		}
		if s.connections != nil {
			if _, ok := s.connections.Get(runbook.ConnectionID); !ok {
				return invalid(errors.New("runbook connection does not exist"))
			}
		}
		if strings.TrimSpace(runbook.Script) == "" {
			return invalid(errors.New("runbook script is required"))
		}
		if runbook.IntervalSeconds < 5 {
			runbook.IntervalSeconds = 5
		}
		if runbook.IntervalSeconds > 86400 {
			runbook.IntervalSeconds = 86400
		}
		if runbook.TimeoutSeconds <= 0 {
			runbook.TimeoutSeconds = 60
		}
		if runbook.TimeoutSeconds > 3600 {
			runbook.TimeoutSeconds = 3600
		}
		runbooks = append(runbooks, runbook)
	}
	return s.store.SetRunbooks(runbooks)
}

func (s *AutomationService) RunRunbookNow(id string) error {
	if s.manager == nil {
		return errors.New("automation is not running")
	}
	for _, runbook := range s.store.GetRunbooks() {
		if runbook.ID != id {
			continue
		}
		go func(runbook config.Runbook) {
			ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
			defer cancel()
			s.manager.RunRunbook(ctx, runbook)
		}(runbook)
		return nil
	}
	return &NotFoundError{Err: errors.New("runbook not found")}
}

func (s *AutomationService) GetReports() ([]ReportView, map[string]any, error) {
	reports, err := s.store.GetReports()
	if err != nil {
		return nil, nil, err
	}
	views := make([]ReportView, 0, len(reports))
	for _, report := range reports {
		hasSecret := report.WebhookSecret != ""
		report.WebhookSecret = ""
		views = append(views, ReportView{ReportRule: report, HasWebhookSecret: hasSecret})
	}
	statuses := map[string]any{}
	if s.manager != nil {
		statuses = toAnyMap(s.manager.ReportStates())
	}
	return views, statuses, nil
}

func (s *AutomationService) UpdateReports(in []config.ReportRule) error {
	existing, _ := s.store.GetReports()
	secrets := map[string]string{}
	for _, report := range existing {
		secrets[report.ID] = report.WebhookSecret
	}
	reports := make([]config.ReportRule, 0, len(in))
	for _, report := range in {
		report.ID = strings.TrimSpace(report.ID)
		report.Name = strings.TrimSpace(report.Name)
		report.ConnectionID = strings.TrimSpace(report.ConnectionID)
		report.Database = strings.TrimSpace(report.Database)
		report.Collection = strings.TrimSpace(report.Collection)
		report.Filter = strings.TrimSpace(report.Filter)
		report.Pipeline = strings.TrimSpace(report.Pipeline)
		report.WebhookURL = strings.TrimSpace(report.WebhookURL)
		report.EmailTo = strings.TrimSpace(report.EmailTo)
		if report.ID == "" || report.Name == "" || report.ConnectionID == "" || report.Database == "" || report.Collection == "" {
			return invalid(errors.New("report id, name, connection, database and collection are required"))
		}
		if s.connections != nil {
			if _, ok := s.connections.Get(report.ConnectionID); !ok {
				return invalid(errors.New("report connection does not exist"))
			}
		}
		if report.IntervalSeconds < 5 {
			report.IntervalSeconds = 5
		}
		if report.IntervalSeconds > 86400 {
			report.IntervalSeconds = 86400
		}
		if report.Limit <= 0 {
			report.Limit = 50
		}
		if report.Limit > 500 {
			report.Limit = 500
		}
		if report.Filter != "" {
			var filter bson.D
			if err := bson.UnmarshalExtJSON([]byte(report.Filter), false, &filter); err != nil {
				return invalid(errors.New("invalid report filter: " + err.Error()))
			}
		}
		if report.Pipeline != "" {
			var pipeline []bson.D
			if err := bson.UnmarshalExtJSON([]byte(report.Pipeline), false, &pipeline); err != nil {
				return invalid(errors.New("invalid report pipeline: " + err.Error()))
			}
			if pipelineHasTerminalWrite(pipeline) {
				return invalid(errors.New("reports are read-only; $out and $merge are not allowed"))
			}
		}
		if report.WebhookURL == "" && report.EmailTo == "" {
			return invalid(errors.New("report needs a webhookUrl or emailTo destination"))
		}
		if report.WebhookSecret == "" {
			report.WebhookSecret = secrets[report.ID]
		}
		reports = append(reports, report)
	}
	return s.store.SetReports(reports)
}

func (s *AutomationService) RunReportNow(id string) error {
	if s.manager == nil {
		return errors.New("automation is not running")
	}
	reports, err := s.store.GetReports()
	if err != nil {
		return err
	}
	for _, report := range reports {
		if report.ID != id {
			continue
		}
		go func(report config.ReportRule) {
			ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
			defer cancel()
			s.manager.RunReportNow(ctx, report)
		}(report)
		return nil
	}
	return &NotFoundError{Err: errors.New("report not found")}
}

func (s *AutomationService) GetSMTP() (SMTPView, error) {
	cfg, err := s.store.GetSMTP()
	if err != nil {
		return SMTPView{}, err
	}
	return SMTPView{
		Enabled:     cfg.Enabled,
		Host:        cfg.Host,
		Port:        cfg.Port,
		Username:    cfg.Username,
		From:        cfg.From,
		HasPassword: cfg.Password != "",
	}, nil
}

func (s *AutomationService) UpdateSMTP(in SMTPInput) (SMTPView, error) {
	current, _ := s.store.GetSMTP()
	password := strings.TrimSpace(in.Password)
	if password == "" {
		password = current.Password
	}
	cfg := config.SMTPSettings{
		Enabled:  in.Enabled,
		Host:     strings.TrimSpace(in.Host),
		Port:     in.Port,
		Username: strings.TrimSpace(in.Username),
		Password: password,
		From:     strings.TrimSpace(in.From),
	}
	if cfg.Port <= 0 {
		cfg.Port = 587
	}
	if err := s.store.SetSMTP(cfg); err != nil {
		return SMTPView{}, err
	}
	return s.GetSMTP()
}

func toAnyMap[T any](in map[string]T) map[string]any {
	out := make(map[string]any, len(in))
	for key, value := range in {
		out[key] = value
	}
	return out
}

var _ = fmt.Sprintf
