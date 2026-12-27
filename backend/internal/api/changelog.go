package api

import (
	"net/http"
	"strconv"
)

type changelogChange struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type changelogEntry struct {
	Version string            `json:"version"`
	Date    string            `json:"date"`
	Title   string            `json:"title"`
	Changes []changelogChange `json:"changes"`
}

// changelogEntries is the structured, user-facing release history embedded in
// the binary. New releases should prepend an entry here so the UI and semantic
// commands work without network access.
var changelogEntries = []changelogEntry{
	{
		Version: "0.2.92",
		Date:    "2026-12-26",
		Title:   "AI feedback workflow and streaming polish",
		Changes: []changelogChange{
			{Kind: "feature", Text: "Approval-gated feedback tool that can create GitHub issues from the assistant."},
			{Kind: "fix", Text: "Guard global shortcuts against editable fields and modals."},
			{Kind: "fix", Text: "Fix lock-screen input handling."},
		},
	},
	{
		Version: "0.2.91",
		Date:    "2026-12-25",
		Title:   "UX and workflow upgrades",
		Changes: []changelogChange{
			{Kind: "feature", Text: "Document drawer, result tabs, proposal diff, permission matrix and schema graph."},
			{Kind: "feature", Text: "Dashboard drag layout, onboarding, validation and offline/search polish."},
			{Kind: "improvement", Text: "Streaming AI replies and smoother large result interactions."},
			{Kind: "fix", Text: "Keep model auto-load failures quiet in AI settings."},
		},
	},
	{
		Version: "0.2.90",
		Date:    "2026-12-24",
		Title:   "More AI providers",
		Changes: []changelogChange{
			{Kind: "feature", Text: "OpenCode provider with session headers and Anthropic native provider."},
			{Kind: "feature", Text: "Domestic provider presets and model listing."},
			{Kind: "improvement", Text: "Expose remaining agent and handoff limits in settings."},
		},
	},
	{
		Version: "0.2.87",
		Date:    "2026-12-21",
		Title:   "Cell renderers and issue fixes",
		Changes: []changelogChange{
			{Kind: "feature", Text: "Document cell rendering modes including link, image/HTML and QR code."},
			{Kind: "feature", Text: "Copy as insert context menu action and result size indicators."},
			{Kind: "improvement", Text: "Projection and sort controls moved into the overflow menu."},
		},
	},
}

func (a *API) getChangelog(w http.ResponseWriter, r *http.Request) {
	limit := 20
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			if parsed < 1 {
				parsed = 1
			}
			if parsed > 50 {
				parsed = 50
			}
			limit = parsed
		}
	}
	entries := changelogEntries
	if len(entries) > limit {
		entries = entries[:limit]
	}
	ok(w, map[string]any{
		"currentVersion": a.version,
		"entries":        entries,
	})
}
