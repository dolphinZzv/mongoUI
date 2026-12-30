package api

import (
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"go.mongodb.org/mongo-driver/mongo"

	"mongoui/internal/agent"
	"mongoui/internal/auth"
	"mongoui/internal/automation"
	"mongoui/internal/autoupdate"
	"mongoui/internal/config"
	"mongoui/internal/mcp"
	"mongoui/internal/mongoclient"
	"mongoui/internal/service"
)

// API holds shared dependencies for all HTTP handlers.
type API struct {
	store           *config.Store
	mgr             *mongoclient.Manager
	uiEmbedded      bool
	version         string
	mcpHandler      http.Handler
	mcpServer       *mcp.Server
	auth            *auth.Manager
	settings        *config.Settings
	updater         *autoupdate.Updater
	audit           *auditLog
	backups         *service.BackupService
	automation      *automation.Manager
	automationStore *automation.Store
	automationSvc   *service.AutomationService
	agentManager    *agent.Manager
	aiSvc           *service.AIService
	agentSvc        *service.AgentService

	feedbackMu   sync.Mutex
	feedbackLast map[string]time.Time

	schemaCacheMu sync.Mutex
	schemaCache   map[string]apiCacheEntry
	statsCacheMu  sync.Mutex
	statsCache    map[string]apiCacheEntry
}

// New builds an API instance. mcpHandler, when non-nil, is mounted at /mcp;
// authManager, when non-nil, guards the data API with TOTP sessions. settings
// holds the server-wide MCP preferences exposed by /api/mcp.
func New(store *config.Store, mgr *mongoclient.Manager, uiEmbedded bool, version string, mcpHandler http.Handler, authManager *auth.Manager, settings ...*config.Settings) *API {
	var s *config.Settings
	if len(settings) > 0 && settings[0] != nil {
		s = settings[0]
	} else {
		s = config.NewSettings(config.DefaultMCPSettings())
	}
	dataDir := ""
	if store != nil {
		dataDir = store.Dir()
	}
	agentManager := agent.NewManager()
	if dataDir != "" {
		var cipher *config.Cipher
		if store != nil {
			cipher = store.Cipher()
		}
		agentManager.ConfigureLocal(filepath.Join(dataDir, "agent_conversations.json"), cipher)
	}
	api := &API{store: store, mgr: mgr, uiEmbedded: uiEmbedded, version: version, mcpHandler: mcpHandler, auth: authManager, settings: s, audit: newAuditLog(dataDir), feedbackLast: map[string]time.Time{}, agentManager: agentManager, aiSvc: service.NewAI(s), schemaCache: map[string]apiCacheEntry{}, statsCache: map[string]apiCacheEntry{}}
	api.automationStore = automation.NewStore(s, nil)
	api.automationSvc = service.NewAutomation(store, api.automationStore, nil)
	api.backups = service.NewBackupService(dataDir, mgr, store, nil)
	return api
}

// SetAutomation attaches the background automation manager used by the alert
// and runbook endpoints.
func (a *API) SetAutomation(m *automation.Manager, store *automation.Store) {
	a.automation = m
	if a.backups != nil && m != nil {
		a.backups.SetLeaser(m)
	}
	if store != nil {
		a.automationStore = store
	}
	a.automationSvc = service.NewAutomation(a.store, a.automationStore, m)
}

// SetSharedSettingsCollection switches team dashboards and chart views to the
// coordination collection so multiple instances share them.
func (a *API) SetSharedSettingsCollection(coll *mongo.Collection) {
	if a.settings != nil {
		a.settings.SetCoordinationCollection(coll)
	}
}

// SetAgentConversationCollection switches AI conversation persistence to the
// coordination collection so multiple instances share transcripts and revisions.
func (a *API) SetAgentConversationCollection(coll *mongo.Collection) {
	if a.agentManager != nil {
		a.agentManager.SetCollection(coll)
	}
}

// SetMCP attaches the live MCP server so admin approval endpoints can inspect
// and apply queued AI write proposals.
func (a *API) SetMCP(server *mcp.Server) {
	a.mcpServer = server
	if a.agentSvc != nil {
		a.agentSvc.SetMCP(server)
	}
	if server != nil {
		server.SetFeedbackCreator(a.createAIFeedbackIssue)
	}
}

// SetUpdater attaches the self-updater so the update endpoints can report and
// trigger it. It may be nil (e.g. in tests), in which case those endpoints
// report that the updater is unavailable.
func (a *API) SetUpdater(u *autoupdate.Updater) {
	a.updater = u
}

// Router returns the fully configured HTTP handler.
func (a *API) Router(webHandler http.Handler) http.Handler {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	r.Use(securityHeaders)
	r.Use(gzipMiddleware)
	// Reject cross-site state-changing requests. CORS only controls which
	// responses a browser may read; it does not stop a malicious page from
	// sending a simple text/plain POST to a local, auth-disabled instance.
	r.Use(csrfGuard)
	// Cross-origin access is opt-in. Without MONGOUI_ALLOW_ORIGIN the API is
	// same-origin only (no CORS headers), which stops a random website from
	// reading or writing this server through the user's browser.
	if origins := allowOrigins(); len(origins) > 0 {
		r.Use(cors.Handler(cors.Options{
			AllowedOrigins:   origins,
			AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
			AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-Requested-With"},
			ExposedHeaders:   []string{"Link", "Mcp-Session-Id", "Content-Disposition", "X-Mongoui-Export-Count"},
			AllowCredentials: false,
			MaxAge:           300,
		}))
	}

	r.Route("/api", func(r chi.Router) {
		r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
			ok(w, map[string]any{
				"status":     "ok",
				"version":    a.version,
				"uiEmbedded": a.uiEmbedded,
			})
		})
		r.Get("/telemetry", a.getTelemetrySettings)
		r.Get("/changelog", a.getChangelog)

		if a.auth != nil {
			// Audit auth writes too: failed logins, password changes and token
			// creation are security-relevant even though they are not data writes.
			r.Mount("/auth", a.auditMiddleware(a.auth.Routes()))
		}

		r.Group(func(r chi.Router) {
			if a.auth != nil {
				r.Use(a.auth.Middleware)
			}
			r.Use(a.connectionAccessMiddleware)
			r.Use(a.auditMiddleware)

			r.Get("/audit", a.listAudit)
			r.Get("/audit/export", a.exportAudit)
			r.Get("/ai/proposals", a.listAIProposals)
			r.Post("/ai/proposals/{id}/approve", a.approveAIProposal)
			r.Post("/ai/proposals/{id}/reject", a.rejectAIProposal)
			r.Post("/ai/proposals/{id}/apply", a.applyAIProposal)
			r.Post("/ai/proposals/{id}/rollback", a.rollbackAIProposal)
			r.Get("/aliases", a.getAliases)
			r.Patch("/aliases", a.updateAlias)

			r.Get("/chart-views", a.getChartViews)
			r.Put("/chart-views", a.updateChartViews)
			r.Get("/dashboards", a.getDashboards)
			r.Put("/dashboards", a.updateDashboards)
			r.Get("/queries", a.getSavedQueries)
			r.Put("/queries", a.updateSavedQueries)

			r.Get("/alerts", a.getAlerts)
			r.Put("/alerts", a.updateAlerts)
			r.Post("/alerts/test", a.testAlert)
			r.Get("/runbooks", a.getRunbooks)
			r.Put("/runbooks", a.updateRunbooks)
			r.Post("/runbooks/{id}/run", a.runRunbookNow)
			r.Get("/reports", a.getReports)
			r.Put("/reports", a.updateReports)
			r.Post("/reports/{id}/run", a.runReportNow)
			r.Get("/smtp", a.getSMTP)
			r.Put("/smtp", a.updateSMTP)

			r.Get("/ai", a.getAISettings)
			r.Put("/ai", a.updateAISettings)
			r.Put("/ai/model", a.updateAIModel)
			r.Post("/ai/test", a.testAISettings)
			r.Get("/ai/models", a.listSavedAIModels)
			r.Post("/ai/models", a.listAIModels)
			r.Get("/memory", a.getMemory)
			r.Put("/memory", a.updateMemory)
			r.Get("/ai/profiles", a.listAIProfiles)
			r.Post("/ai/profiles", a.saveAIProfile)
			r.Delete("/ai/profiles/{id}", a.deleteAIProfile)
			r.Post("/ai/profiles/{id}/select", a.selectAIProfile)
			r.Post("/ai/filter", a.generateAIFilter)
			r.Post("/ai/fix-mql", a.fixAIFilter)
			r.Post("/ai/agent/chat", a.agentChat)
			r.Post("/ai/agent/handoff", a.agentHandoff)
			r.Post("/ai/agent/command-result", a.agentCommandResult)
			r.Get("/ai/agent/conversations", a.listAgentConversations)
			r.Get("/ai/agent/conversations/{id}", a.getAgentConversation)
			r.Put("/ai/agent/conversations/{id}", a.saveAgentConversation)
			r.Delete("/ai/agent/conversations/{id}", a.deleteAgentConversation)
			r.Post("/feedback", a.submitFeedback)

			r.Get("/backups", a.listBackups)
			r.Post("/backups", a.createBackup)
			r.Patch("/backups/{id}", a.updateBackup)
			r.Delete("/backups/{id}", a.deleteBackup)
			r.Post("/backups/{id}/run", a.runBackup)
			r.Get("/backups/{id}/files", a.backupFiles)
			r.Get("/backups/{id}/files/{file}", a.downloadBackup)
			r.Post("/backups/{id}/restore", a.restoreBackup)

			r.Get("/mcp", a.getMCPSettings)
			r.Put("/mcp", a.updateMCPSettings)
			r.Put("/telemetry", a.updateTelemetrySettings)

			r.Get("/update", a.getUpdate)
			r.Put("/update", a.updateUpdateSettings)
			r.Post("/update/check", a.checkUpdate)
			r.Post("/update/install", a.installUpdate)

			r.Route("/connections", func(r chi.Router) {
				r.Get("/", a.listConnections)
				r.Post("/", a.createConnection)
				r.Post("/test", a.testConnection)

				r.Route("/{id}", func(r chi.Router) {
					r.Get("/", a.getConnection)
					r.Put("/", a.updateConnection)
					r.Delete("/", a.deleteConnection)

					r.Post("/connect", a.connect)
					r.Post("/disconnect", a.disconnect)
					r.Get("/server", a.serverInfo)

					r.Get("/databases", a.listDatabases)
					r.Post("/databases", a.createDatabase)

					r.Route("/database-users", func(r chi.Router) {
						r.Get("/", a.listDatabaseUsers)
						r.Post("/", a.createDatabaseUser)
						r.Patch("/{user}", a.updateDatabaseUser)
						r.Delete("/{user}", a.dropDatabaseUser)
					})

					r.Route("/databases/{db}", func(r chi.Router) {
						r.Delete("/", a.dropDatabase)
						r.Get("/stats", a.databaseStats)
						r.Post("/sql", a.runSQL)
						r.Post("/script", a.runScript)
						r.Post("/search", a.searchDatabase)
						r.Get("/profile", a.databaseProfile)

						r.Get("/collections", a.listCollections)
						r.Post("/collections", a.createCollection)

						r.Route("/collections/{col}", func(r chi.Router) {
							r.Delete("/", a.dropCollection)
							r.Get("/stats", a.collectionStats)
							r.Get("/schema", a.collectionSchema)

							r.Post("/find", a.findDocuments)
							r.Post("/insert", a.insertDocuments)
							r.Post("/update", a.updateDocuments)
							r.Post("/delete", a.deleteDocuments)
							r.Post("/aggregate", a.aggregate)
							r.Post("/explain", a.explain)
							r.Get("/watch", a.watchCollection)
							r.Post("/export", a.exportDocuments)
							r.Post("/import", a.importDocuments)
							r.Post("/copy", a.copyCollection)

							r.Get("/indexes", a.listIndexes)
							r.Get("/index-stats", a.indexStats)
							r.Get("/validator", a.getValidator)
							r.Put("/validator", a.updateValidator)
							r.Post("/indexes", a.createIndex)
							r.Patch("/indexes/{name}", a.updateIndex)
							r.Delete("/indexes/{name}", a.dropIndex)
						})
					})
				})
			})
		})
	})

	if a.mcpHandler != nil {
		r.Handle("/mcp", a.mcpHandler)
		r.Handle("/mcp/", a.mcpHandler)
	}

	if webHandler != nil {
		r.Handle("/*", webHandler)
	}
	return r
}

// --- request helpers --------------------------------------------------------

// securityHeaders sets a few conservative response headers. A strict CSP is
// intentionally omitted because the SPA shell relies on an inline bootstrap
// script.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// csrfGuard rejects unsafe cross-origin requests. Requests without an Origin
// header (CLI clients, server-to-server calls) are allowed; browsers send Origin
// on every cross-origin unsafe request.
func csrfGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions, http.MethodTrace:
			next.ServeHTTP(w, r)
			return
		}
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if origin != "" && !originMatchesRequest(r, origin) {
			fail(w, http.StatusForbidden, errors.New("cross-origin request rejected; use MONGOUI_ALLOW_ORIGIN to allow it"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func originMatchesRequest(r *http.Request, origin string) bool {
	if strings.EqualFold(origin, "null") {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	// Same hostname is enough even when a dev/reverse proxy changed the port or
	// a TLS terminator changed the scheme. A hostile site cannot serve content
	// from the same hostname on another port.
	if strings.EqualFold(u.Hostname(), requestHostname(r)) {
		return true
	}
	for _, allowed := range allowOrigins() {
		allowedURL, err := url.Parse(strings.TrimRight(strings.TrimSpace(allowed), "/"))
		if err == nil && allowedURL.Host != "" &&
			strings.EqualFold(allowedURL.Scheme, u.Scheme) &&
			strings.EqualFold(allowedURL.Host, u.Host) {
			return true
		}
	}
	return false
}

func requestHostname(r *http.Request) string {
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		return h
	}
	return host
}

// allowOrigins reads MONGOUI_ALLOW_ORIGIN (comma separated). Empty means
// same-origin only.
func allowOrigins() []string {
	raw := strings.TrimSpace(os.Getenv("MONGOUI_ALLOW_ORIGIN"))
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func (a *API) client(r *http.Request) (*mongo.Client, error) {
	return a.mgr.Get(chi.URLParam(r, "id"))
}

func (a *API) dbCollection(r *http.Request) (*mongo.Collection, error) {
	client, err := a.client(r)
	if err != nil {
		return nil, err
	}
	return client.Database(chi.URLParam(r, "db")).Collection(chi.URLParam(r, "col")), nil
}

// dbErr writes err with a status code inferred from its type.
func (a *API) dbErr(w http.ResponseWriter, err error) {
	if err == nil {
		return
	}
	status := http.StatusInternalServerError

	var cmdErr mongo.CommandError
	var writeErr mongo.WriteException
	var bulkErr mongo.BulkWriteException
	switch {
	case errors.As(err, &cmdErr), errors.As(err, &writeErr), errors.As(err, &bulkErr):
		status = http.StatusBadRequest
	case strings.Contains(err.Error(), "not active"):
		status = http.StatusConflict
	}
	fail(w, status, err)
}
