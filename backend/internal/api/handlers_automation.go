package api

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"mongoui/internal/config"
	"mongoui/internal/service"
)

type alertView = service.AlertView
type alertsInput struct {
	Rules []config.AlertRule `json:"rules"`
}
type runbooksInput struct {
	Runbooks []config.Runbook `json:"runbooks"`
}
type smtpView = service.SMTPView
type smtpInput = service.SMTPInput
type reportView = service.ReportView
type reportsInput struct {
	Reports []config.ReportRule `json:"reports"`
}

func (a *API) automationService() *service.AutomationService {
	if a.automationSvc == nil {
		a.automationSvc = service.NewAutomation(a.store, a.automationStore, a.automation)
	}
	return a.automationSvc
}

func writeAutomationError(w http.ResponseWriter, err error) {
	var validation *service.ValidationError
	if errors.As(err, &validation) {
		badRequest(w, validation.Err)
		return
	}
	var missing *service.NotFoundError
	if errors.As(err, &missing) {
		fail(w, http.StatusNotFound, missing.Err)
		return
	}
	serverError(w, err)
}

func (a *API) getAlerts(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	rules, statuses, err := a.automationService().GetAlerts()
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	ok(w, map[string]any{"rules": rules, "statuses": statuses})
}

func (a *API) updateAlerts(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var in alertsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	if err := a.automationService().UpdateAlerts(in.Rules); err != nil {
		writeAutomationError(w, err)
		return
	}
	a.getAlerts(w, r)
}

func (a *API) testAlert(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var rule config.AlertRule
	if err := decodeJSON(r, &rule); err != nil {
		badRequest(w, err)
		return
	}
	if err := a.automationService().TestAlert(r.Context(), rule); err != nil {
		if strings.Contains(err.Error(), "automation is not running") {
			serverError(w, err)
			return
		}
		fail(w, http.StatusBadGateway, err)
		return
	}
	ok(w, map[string]any{"sent": true})
}

func (a *API) getRunbooks(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	runbooks, statuses := a.automationService().GetRunbooks()
	ok(w, map[string]any{"runbooks": runbooks, "statuses": statuses})
}

func (a *API) updateRunbooks(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var in runbooksInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	if err := a.automationService().UpdateRunbooks(in.Runbooks); err != nil {
		writeAutomationError(w, err)
		return
	}
	a.getRunbooks(w, r)
}

func (a *API) runRunbookNow(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	if err := a.automationService().RunRunbookNow(chi.URLParam(r, "id")); err != nil {
		writeAutomationError(w, err)
		return
	}
	ok(w, map[string]any{"started": true})
}

func (a *API) getSMTP(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	view, err := a.automationService().GetSMTP()
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) updateSMTP(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var in smtpInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	view, err := a.automationService().UpdateSMTP(in)
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, view)
}

func (a *API) getReports(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	reports, statuses, err := a.automationService().GetReports()
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	ok(w, map[string]any{"reports": reports, "statuses": statuses})
}

func (a *API) updateReports(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var in reportsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	if err := a.automationService().UpdateReports(in.Reports); err != nil {
		writeAutomationError(w, err)
		return
	}
	a.getReports(w, r)
}

func (a *API) runReportNow(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	if err := a.automationService().RunReportNow(chi.URLParam(r, "id")); err != nil {
		writeAutomationError(w, err)
		return
	}
	ok(w, map[string]any{"started": true})
}
