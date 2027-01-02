package api

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"mongoui/internal/config"
)

const (
	dashboardsMax         = 20
	dashboardIDMax        = 80
	dashboardNameMax      = 60
	dashboardKeysMax      = 500
	dashboardFilterMax    = 8000
	dashboardRangeMax     = 10080
	dashboardUpdatedAtFmt = time.RFC3339
)

type dashboardsInput struct {
	Version    *int64                   `json:"version"`
	Dashboards []config.DashboardConfig `json:"dashboards"`
}

// getDashboards lists the team-shared dashboard definitions.
func (a *API) getDashboards(w http.ResponseWriter, _ *http.Request) {
	dashboards, version := a.settings.GetDashboards()
	ok(w, map[string]any{"version": version, "dashboards": dashboards})
}

// updateDashboards replaces the shared dashboard list. It is a team-level
// setting, so any account with write scope may edit it (read-only accounts may
// only read).
func (a *API) updateDashboards(w http.ResponseWriter, r *http.Request) {
	if !a.requireAccountWrite(w, r) {
		return
	}
	var in dashboardsInput
	if err := decodeJSON(r, &in); err != nil {
		badRequest(w, err)
		return
	}
	if len(in.Dashboards) > dashboardsMax {
		badRequest(w, errors.New("at most 20 dashboards are allowed"))
		return
	}

	seen := make(map[string]bool, len(in.Dashboards))
	out := make([]config.DashboardConfig, 0, len(in.Dashboards))
	now := time.Now().UTC().Format(dashboardUpdatedAtFmt)
	for _, dashboard := range in.Dashboards {
		dashboard.ID = strings.TrimSpace(dashboard.ID)
		dashboard.Name = strings.TrimSpace(dashboard.Name)
		if dashboard.ID == "" || utf8.RuneCountInString(dashboard.ID) > dashboardIDMax {
			badRequest(w, errors.New("dashboard id must be 1-80 characters"))
			return
		}
		if seen[dashboard.ID] {
			badRequest(w, errors.New("dashboard ids must be unique"))
			return
		}
		seen[dashboard.ID] = true
		if dashboard.Name == "" || utf8.RuneCountInString(dashboard.Name) > dashboardNameMax {
			badRequest(w, errors.New("dashboard name must be 1-60 characters"))
			return
		}
		if len(dashboard.Order) > dashboardKeysMax || len(dashboard.Hidden) > dashboardKeysMax {
			badRequest(w, errors.New("dashboard layout is too large"))
			return
		}
		if len(dashboard.Spans) > dashboardKeysMax || len(dashboard.RowSpans) > dashboardKeysMax {
			badRequest(w, errors.New("dashboard layout is too large"))
			return
		}
		for _, span := range dashboard.Spans {
			if span < 1 || span > 6 {
				badRequest(w, errors.New("dashboard spans must be between 1 and 6"))
				return
			}
		}
		for _, rows := range dashboard.RowSpans {
			if rows < 1 || rows > 6 {
				badRequest(w, errors.New("dashboard rowSpans must be between 1 and 6"))
				return
			}
		}
		if invalidDashboardColumns(dashboard.Columns) {
			badRequest(w, errors.New("dashboard columns must be between 0 and 6"))
			return
		}
		if utf8.RuneCountInString(dashboard.Filter) > dashboardFilterMax {
			badRequest(w, errors.New("dashboard filter is too long"))
			return
		}
		if dashboard.Refresh != 0 && dashboard.Refresh != 30 && dashboard.Refresh != 60 && dashboard.Refresh != 300 {
			badRequest(w, errors.New("dashboard refresh must be 0, 30, 60 or 300 seconds"))
			return
		}
		if dashboard.Range != nil && (*dashboard.Range < 0 || *dashboard.Range > dashboardRangeMax) {
			badRequest(w, errors.New("dashboard range must be between 0 and 10080 minutes"))
			return
		}
		dashboard.Order = cleanDashboardKeys(dashboard.Order)
		dashboard.Hidden = cleanDashboardKeys(dashboard.Hidden)
		dashboard.Spans = cleanDashboardSpans(dashboard.Spans)
		dashboard.RowSpans = cleanDashboardSpans(dashboard.RowSpans)
		dashboard.UpdatedAt = now
		dashboard.UpdatedBy = ""
		if a.auth != nil {
			if user, found := a.auth.Current(r); found {
				dashboard.UpdatedBy = user.Username
			}
		}
		out = append(out, dashboard)
	}

	version, err := a.settings.SetDashboards(out, in.Version)
	if errors.Is(err, config.ErrDashboardsConflict) {
		fail(w, http.StatusConflict, err)
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, map[string]any{"version": version, "dashboards": out})
}

func invalidDashboardColumns(columns int) bool {
	return columns < 0 || columns > 6
}

func cleanDashboardKeys(values []string) []string {
	out := make([]string, 0, len(values))
	seen := make(map[string]bool, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}

func cleanDashboardSpans(spans map[string]int) map[string]int {
	if len(spans) == 0 {
		return nil
	}
	out := make(map[string]int, len(spans))
	for key, value := range spans {
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		out[key] = value
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
