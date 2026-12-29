package api

import (
	"net/http"
	"strconv"
)

type changelogChange struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type changelogScreenshot struct {
	URL     string `json:"url"`
	Alt     string `json:"alt"`
	Caption string `json:"caption,omitempty"`
}

type changelogEntry struct {
	Version     string                `json:"version"`
	Date        string                `json:"date"`
	Title       string                `json:"title"`
	Changes     []changelogChange     `json:"changes"`
	Screenshots []changelogScreenshot `json:"screenshots,omitempty"`
}

// changelogEntries is the structured, user-facing release history embedded in
// the binary. New releases should prepend an entry here so the UI and semantic
// commands work without network access.
var changelogEntries = []changelogEntry{
	{
		Version: "0.2.95",
		Date:    "2026-12-30",
		Title:   "Product-ready mongosh script console",
		Changes: []changelogChange{
			{Kind: "feature", Text: "mongosh console supports variables, expressions, if/else, for/for...of, while, break/continue, print/printjson and JSON/Math builtins."},
			{Kind: "feature", Text: "Expanded collection/database methods and options: cursor explain chains, findOneAnd*, pipeline updates, bulkWrite, createIndexes, runCommand and more."},
			{Kind: "improvement", Text: "Syntax-highlighted editor with stop/cancel, print output panel, result export, plus step/size/result-byte guards."},
			{Kind: "fix", Text: "Write detection now walks nested control flow and conservatively treats dynamic aggregate pipelines as writes."},
		},
		Screenshots: []changelogScreenshot{
			{
				URL:     "/changelog/mongosh.webp",
				Alt:     "MongoDB script console running a mongosh script with syntax highlighting and print output",
				Caption: "Expanded mongosh console with variables, loops and stdout.",
			},
		},
	},
	{
		Version: "0.2.94",
		Date:    "2026-12-27",
		Title:   "Automatic QR codes for URLs in assistant messages",
		Changes: []changelogChange{
			{Kind: "fix", Text: "Assistant messages now render a scannable QR code automatically for URLs, even without an explicit qrcode code fence."},
		},
		Screenshots: []changelogScreenshot{
			{
				URL:     "/changelog/qr-chat.webp",
				Alt:     "AI assistant chat showing a message with a URL and its rendered QR code",
				Caption: "Chat assistant renders a QR code for a URL in the reply.",
			},
		},
	},
	{
		Version: "0.2.93",
		Date:    "2026-12-27",
		Title:   "AI streaming, chat QR, dashboard automation and multi-key profiles",
		Changes: []changelogChange{
			{Kind: "feature", Text: "Chat assistant renders QR codes, highlights SQL/Mongo queries by tool type and has explicit stream completion with heartbeats."},
			{Kind: "feature", Text: "Dashboard drag-resize and semantic commands for reordering, resizing, pinning and inspecting dashboards/charts."},
			{Kind: "feature", Text: "Multiple encrypted BYOK profiles with list/add/select/delete commands and settings UI."},
			{Kind: "feature", Text: "Multi-session assistant commands (list/new/switch/rename/delete/export) and a built-in changelog."},
			{Kind: "fix", Text: "Streaming responses no longer stay stuck on “Thinking…” after long tool calls or missing terminal events."},
		},
		Screenshots: []changelogScreenshot{
			{
				URL:     "/changelog/dashboard.webp",
				Alt:     "MongoUI dashboard with pinned chart cards",
				Caption: "Dashboard layout, resizing and semantic chart/dashboard commands.",
			},
			{
				URL:     "/changelog/agent-dock.webp",
				Alt:     "MongoUI AI assistant dock with markdown-rendered reply",
				Caption: "AI assistant: QR rendering, query highlighting and multi-session history.",
			},
		},
	},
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
