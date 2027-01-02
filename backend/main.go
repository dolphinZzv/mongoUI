package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"mongoui/internal/api"
	"mongoui/internal/auth"
	"mongoui/internal/automation"
	"mongoui/internal/autoupdate"
	"mongoui/internal/catchreport"
	"mongoui/internal/config"
	"mongoui/internal/daemon"
	"mongoui/internal/mcp"
	"mongoui/internal/mongoclient"
	"mongoui/internal/service"
	"mongoui/internal/update"
	"mongoui/web"
)

// Build metadata, injected via -ldflags by GoReleaser / scripts/build.sh.
var (
	version = "dev"
	commit  = "none"
	date    = "unknown"
)

func main() {
	// Subcommands must be handled before flag parsing.
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "update":
			os.Exit(runUpdate(os.Args[2:]))
		case "mcp":
			os.Exit(runMCP(os.Args[2:]))
		case "service":
			os.Exit(runService(os.Args[2:]))
		}
	}

	var (
		addr         = flag.String("addr", envOr("MONGOUI_ADDR", "127.0.0.1:8080"), "HTTP listen address")
		dataDir      = flag.String("data", envOr("MONGOUI_DATA", "data"), "directory used to store connection profiles")
		webDir       = flag.String("web", "", "serve front-end assets from this directory instead of the embedded build")
		showVersion  = flag.Bool("version", false, "print version information and exit")
		daemonize    = flag.Bool("daemon", false, "run in the background as a daemon (Unix)")
		stopDaemon   = flag.Bool("stop", false, "stop the background process started with -daemon")
		statusDaemon = flag.Bool("status", false, "report whether the background process is running")
		pidFile      = flag.String("pidfile", "", "pid file path (default <data>/mongoui.pid)")
		logFile      = flag.String("logfile", "", "log file path used by -daemon (default <data>/mongoui.log)")
		mcpReadOnly  = flag.Bool("mcp-readonly", envBool("MONGOUI_MCP_READONLY"), "expose only read tools over MCP")
		tlsCert      = flag.String("tls-cert", envOr("MONGOUI_TLS_CERT", ""), "TLS certificate file; enables HTTPS together with -tls-key")
		tlsKey       = flag.String("tls-key", envOr("MONGOUI_TLS_KEY", ""), "TLS private key file")
	)
	flag.Parse()

	if *showVersion {
		fmt.Printf("mongoui %s (commit %s, built %s)\n", version, commit, date)
		return
	}

	pidPath := *pidFile
	if pidPath == "" {
		pidPath = filepath.Join(*dataDir, "mongoui.pid")
	}
	logPath := *logFile
	if logPath == "" {
		logPath = filepath.Join(*dataDir, "mongoui.log")
	}
	if err := os.MkdirAll(*dataDir, 0o755); err != nil {
		log.Fatalf("cannot create data directory: %v", err)
	}

	switch {
	case *statusDaemon:
		pid, running, err := daemon.Status(pidPath)
		switch {
		case err != nil:
			fmt.Println("mongoui is not running")
		case running:
			fmt.Printf("mongoui is running (pid %d)\n", pid)
		default:
			fmt.Printf("mongoui is not running (stale pid %d)\n", pid)
		}
		return
	case *stopDaemon:
		if err := daemon.Stop(pidPath); err != nil {
			log.Fatalf("stop failed: %v", err)
		}
		return
	case *daemonize && !daemon.IsChild():
		if err := daemon.Start(daemon.Config{PidFile: pidPath, LogFile: logPath}); err != nil {
			log.Fatalf("cannot start daemon: %v", err)
		}
		return
	case *daemonize && daemon.IsChild():
		if err := daemon.WritePid(pidPath); err != nil {
			log.Fatalf("cannot write pid file: %v", err)
		}
		defer daemon.RemovePid(pidPath)
	}

	storePath := filepath.Join(*dataDir, "connections.json")
	key, err := config.LoadKey(*dataDir)
	if err != nil {
		log.Fatalf("cannot load secret key: %v", err)
	}
	cipher, err := config.NewCipher(key)
	if err != nil {
		log.Fatalf("cannot initialise cipher: %v", err)
	}
	store, err := config.NewStoreWithSecret(storePath, cipher)
	if err != nil {
		log.Fatalf("failed to load connection store: %v", err)
	}

	settings, err := config.LoadSettings(filepath.Join(*dataDir, "settings.json"), config.DefaultMCPSettings())
	if err != nil {
		log.Fatalf("failed to load settings: %v", err)
	}
	settings.SetCipher(cipher)
	catchreport.SetEnabled(settings.GetErrorTracking())
	// Legacy -mcp-readonly flag: keep it working by forcing the read group on
	// and the write group off. The UI remains the primary way to configure MCP.
	if *mcpReadOnly {
		cfg := settings.GetMCP()
		cfg.Enabled = true
		cfg.Read = true
		cfg.Write = false
		if err := settings.SetMCP(cfg); err != nil {
			log.Fatalf("failed to persist MCP settings: %v", err)
		}
	}

	authManager, err := auth.New(*dataDir, cipher, key)
	if err != nil {
		log.Fatalf("failed to load auth state: %v", err)
	}

	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()

	uiEmbedded := web.Embedded()
	webHandler := resolveWebHandler(*webDir)
	if webHandler == nil {
		log.Printf("front-end assets not embedded; API only (run `make frontend` or the Vite dev server)")
	} else if uiEmbedded {
		log.Printf("serving embedded front-end")
	} else {
		log.Printf("serving front-end from %s", *webDir)
	}

	if authManager.Enabled() {
		log.Printf("TOTP authentication enabled; MCP HTTP endpoint requires a personal access token")
	} else {
		log.Printf("TOTP not configured yet; open the UI to set it up")
	}

	updaterEnabled := update.IsReleaseVersion(version) && !envBool("MONGOUI_DISABLE_AUTOUPDATE")
	var updater *autoupdate.Updater
	restartCh := make(chan struct{}, 1)
	if updaterEnabled {
		updater = autoupdate.New(version, envOr("MONGOUI_REPO", update.DefaultRepo), settings)
		if envBool("MONGOUI_RESTART_AFTER_UPDATE") {
			// The unit installed by `mongoui service install` sets this, so a
			// self-update ends with a clean exit and systemd/launchd starts the
			// new binary without manual intervention.
			updater.SetRestartAfterUpdate(func() {
				select {
				case restartCh <- struct{}{}:
				default:
				}
			})
		}
		updater.Start()
		defer updater.Stop()
	} else {
		log.Printf("automatic updates disabled (version %q)", version)
	}

	mcpServer := mcp.New(store, mgr, version, settings)
	mcpServer.SetTokenAuthorizer(authManager)
	apiServer := api.New(store, mgr, uiEmbedded, version, mcpServer.HTTPHandler(), authManager, settings)
	apiServer.SetMCP(mcpServer)
	mcpServer.SetAuditSink(apiServer)
	apiServer.SetAuditWebhook(os.Getenv("MONGOUI_AUDIT_WEBHOOK_URL"), os.Getenv("MONGOUI_AUDIT_WEBHOOK_SECRET"))
	if updater != nil {
		apiServer.SetUpdater(updater)
	}
	automationCtx, automationCancel := context.WithCancel(context.Background())
	defer automationCancel()
	var automationLease *automation.Lease
	if uri := strings.TrimSpace(os.Getenv("MONGOUI_COORDINATION_URI")); uri != "" {
		lease, err := automation.NewLease(uri, os.Getenv("MONGOUI_COORDINATION_DATABASE"))
		if err != nil {
			log.Fatalf("coordination store: %v", err)
		}
		automationLease = lease
		defer automationLease.Close()
	}
	if automationLease != nil {
		mcpServer.SetProposalCollection(automationLease.Collection("ai_proposals"))
		apiServer.SetAuditCollection(automationLease.Collection("audit"))
		apiServer.SetAgentConversationCollection(automationLease.Collection("ai_conversations"))
		apiServer.SetSharedSettingsCollection(automationLease.Collection("shared_settings"))
		log.Printf("warning: coordination store shares audit, AI proposals/conversations, dashboards/chart views and automation, but connection profiles, general settings and accounts remain local JSON files; keep each instance's data directory consistent or run a single instance")
	}
	automationStore := automation.NewStore(settings, automationLease)
	automationManager := automation.New(settings, store, mgr, automationLease, automationStore)
	automationManager.Start(automationCtx)
	automation.LogStartup(automationLease != nil)
	apiServer.SetAutomation(automationManager, automationStore)
	handler := apiServer.Router(webHandler)
	catch := catchreport.NewFromEnv()
	catch.Startup("MongoUI API started")
	handler = catch.Wrap(handler)

	if (*tlsCert == "") != (*tlsKey == "") {
		log.Printf("warning: both -tls-cert and -tls-key are required for HTTPS; serving plain HTTP")
	}

	srv := &http.Server{
		Addr:              *addr,
		Handler:           handler,
		ReadHeaderTimeout: 15 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		var err error
		if *tlsCert != "" && *tlsKey != "" {
			srv.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
			log.Printf("mongoui %s listening on %s (https)", version, *addr)
			err = srv.ListenAndServeTLS(*tlsCert, *tlsKey)
		} else {
			log.Printf("mongoui %s listening on %s", version, *addr)
			err = srv.ListenAndServe()
		}
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	select {
	case <-stop:
		log.Printf("shutting down...")
	case <-restartCh:
		log.Printf("update installed; restarting via the service manager...")
	}
	mgr.CloseAll()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("shutdown error: %v", err)
	}
}

// runMCP implements the `mongoui mcp` subcommand: an MCP server over stdio.
func runMCP(args []string) int {
	flags := flag.NewFlagSet("mcp", flag.ContinueOnError)
	dataDir := flags.String("data", envOr("MONGOUI_DATA", "data"), "directory used to store connection profiles")
	readOnly := flags.Bool("read-only", envBool("MONGOUI_MCP_READONLY"), "only expose read tools")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if err := os.MkdirAll(*dataDir, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "cannot create data directory: %v\n", err)
		return 1
	}
	key, err := config.LoadKey(*dataDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "cannot load secret key: %v\n", err)
		return 1
	}
	cipher, err := config.NewCipher(key)
	if err != nil {
		fmt.Fprintf(os.Stderr, "cannot initialise cipher: %v\n", err)
		return 1
	}
	store, err := config.NewStoreWithSecret(filepath.Join(*dataDir, "connections.json"), cipher)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load connection store: %v\n", err)
		return 1
	}
	settings, err := config.LoadSettings(filepath.Join(*dataDir, "settings.json"), config.DefaultMCPSettings())
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load settings: %v\n", err)
		return 1
	}
	settings.SetCipher(cipher)
	if *readOnly {
		cfg := settings.GetMCP()
		cfg.Enabled = true
		cfg.Read = true
		cfg.Write = false
		if err := settings.SetMCP(cfg); err != nil {
			fmt.Fprintf(os.Stderr, "failed to persist MCP settings: %v\n", err)
			return 1
		}
	}
	mgr := mongoclient.NewManager()
	defer mgr.CloseAll()

	srv := mcp.New(store, mgr, version, settings)
	if err := srv.ServeStdio(context.Background(), os.Stdin, os.Stdout); err != nil {
		fmt.Fprintf(os.Stderr, "mcp server: %v\n", err)
		return 1
	}
	return 0
}

// runService implements the `mongoui service` subcommand: install and manage
// a systemd/launchd service, including automatic restart after self-updates.
func runService(args []string) int {
	if len(args) == 0 {
		serviceUsage()
		return 2
	}
	action := args[0]
	switch action {
	case "-h", "--help", "help":
		serviceUsage()
		return 0
	}

	flags := flag.NewFlagSet("service "+action, flag.ContinueOnError)
	name := flags.String("name", "mongoui", "service name")
	addr := flags.String("addr", envOr("MONGOUI_ADDR", "127.0.0.1:8080"), "HTTP listen address")
	dataDir := flags.String("data", envOr("MONGOUI_DATA", service.DefaultDataDir()), "data directory")
	user := flags.String("user", "", "run the service as this user (default: root)")
	repo := flags.String("repo", envOr("MONGOUI_REPO", update.DefaultRepo), "GitHub repository for self-updates and feedback")
	noStart := flags.Bool("no-start", false, "install/enable without starting now")
	lines := flags.Int("lines", 100, "number of log lines to show")
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if err := service.ValidateName(*name); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 2
	}

	switch action {
	case "install":
		exe, err := os.Executable()
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: cannot resolve executable: %v\n", err)
			return 1
		}
		cfg := service.Config{
			Name:     *name,
			ExecPath: exe,
			Addr:     *addr,
			DataDir:  *dataDir,
			User:     *user,
			Repo:     *repo,
			NoStart:  *noStart,
		}
		if err := service.Install(cfg); err != nil {
			serviceError(err)
			return 1
		}
		if *noStart {
			fmt.Printf("service %q installed (not started)\n", *name)
		} else {
			fmt.Printf("service %q installed and started\n", *name)
		}
		fmt.Printf("  data: %s\n", *dataDir)
		fmt.Printf("  logs: mongoui service logs -name %s\n", *name)
	case "uninstall":
		if err := service.Uninstall(*name); err != nil {
			serviceError(err)
			return 1
		}
		fmt.Printf("service %q removed (data directory kept)\n", *name)
	case "start":
		if err := service.Start(*name); err != nil {
			serviceError(err)
			return 1
		}
	case "stop":
		if err := service.Stop(*name); err != nil {
			serviceError(err)
			return 1
		}
	case "restart":
		if err := service.Restart(*name); err != nil {
			serviceError(err)
			return 1
		}
	case "status":
		if err := service.Status(*name); err != nil {
			serviceError(err)
			return 1
		}
	case "logs":
		if err := service.Logs(*name, *lines); err != nil {
			serviceError(err)
			return 1
		}
	default:
		fmt.Fprintf(os.Stderr, "error: unknown service action %q\n\n", action)
		serviceUsage()
		return 2
	}
	return 0
}

func serviceError(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
}

func serviceUsage() {
	fmt.Print(`Usage: mongoui service <action> [options]

Install mongoui as a system service. The installed unit starts at boot, is
restarted automatically, and restarts itself after the built-in updater
installs a new binary.

Actions:
  install      install and start the service (Linux systemd / macOS launchd)
  uninstall    stop, disable and remove the service (keeps data)
  start        start the service
  stop         stop the service
  restart      restart the service
  status       show the service status
  logs         show recent service logs

Options:
  -name string    service name (default "mongoui")
  -addr string    HTTP listen address (default ":8080")
  -data string    data directory (default /var/lib/mongoui)
  -user string    run as this user (default: root)
  -repo string    GitHub repository for updates
  -no-start       install without starting now
  -lines int      log lines for the logs action (default 100)
`)
}

// runUpdate implements the `mongoui update` subcommand.
func runUpdate(args []string) int {
	flags := flag.NewFlagSet("update", flag.ContinueOnError)
	check := flags.Bool("check", false, "only check whether a newer version exists")
	force := flags.Bool("force", false, "reinstall even if already up to date")
	repo := flags.String("repo", envOr("MONGOUI_REPO", update.DefaultRepo), "GitHub repository (owner/name)")
	target := flags.String("version", "", "install a specific version (default: latest)")
	if err := flags.Parse(args); err != nil {
		return 2
	}

	err := update.Run(update.Options{
		Repo:           *repo,
		CurrentVersion: version,
		TargetVersion:  *target,
		CheckOnly:      *check,
		Force:          *force,
		Out:            os.Stdout,
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "update failed: %v\n", err)
		return 1
	}
	return 0
}

// resolveWebHandler prefers an explicit directory, then the embedded build.
func resolveWebHandler(dir string) http.Handler {
	if dir != "" {
		if _, err := os.Stat(filepath.Join(dir, "index.html")); err == nil {
			return spaHandler(os.DirFS(dir))
		}
		log.Printf("web dir %q does not contain index.html", dir)
	}
	if fsys, ok := web.FS(); ok {
		return spaHandler(fsys)
	}
	return nil
}

// spaHandler serves static files and falls back to index.html for client-side
// routing paths.
func spaHandler(fsys fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(fsys))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p == "" {
			p = "index.html"
		}

		// Serve the exact file when present (index.html, favicon, ...).
		if _, err := fs.Stat(fsys, p); err == nil {
			setCacheHeaders(w, p)
			fileServer.ServeHTTP(w, r)
			return
		}

		// Front-end assets are stored gzip-compressed to keep the binary small;
		// hand the compressed bytes to the browser with Content-Encoding: gzip.
		if strings.HasPrefix(p, "assets/") {
			if data, err := fs.ReadFile(fsys, p+".gz"); err == nil {
				if ct := mime.TypeByExtension(path.Ext(p)); ct != "" {
					w.Header().Set("Content-Type", ct)
				}
				w.Header().Set("Content-Encoding", "gzip")
				w.Header().Set("Vary", "Accept-Encoding")
				setCacheHeaders(w, p)
				w.Header().Set("Content-Length", strconv.Itoa(len(data)))
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write(data)
				return
			}
			// A missing static asset is a real 404, never the SPA shell.
			http.NotFound(w, r)
			return
		}

		// Client-side route: serve the SPA shell. Never cache it so the browser
		// always picks up the latest hashed asset references.
		w.Header().Set("Cache-Control", "no-cache")
		clone := r.Clone(r.Context())
		clone.URL.Path = "/"
		fileServer.ServeHTTP(w, clone)
	})
}

func setCacheHeaders(w http.ResponseWriter, p string) {
	switch {
	case p == "index.html":
		// The shell references content-hashed assets, so it must be revalidated
		// on every load to avoid serving a stale UI after an upgrade.
		w.Header().Set("Cache-Control", "no-cache")
	case strings.HasPrefix(p, "assets/"):
		// Vite output filenames contain a content hash: safe to cache
		// aggressively.
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// envBool reports true when the environment variable is set to a truthy value.
func envBool(key string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(key))) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}
