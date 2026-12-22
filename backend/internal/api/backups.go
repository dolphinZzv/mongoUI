package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	// backupMaxFilesPerTask bounds how many files a task keeps on disk.
	backupMaxFilesPerTask = 5
	backupLimit           = 100000
	backupRunTimeout      = 5 * time.Minute
	backupRestoreMaxBytes = 1 << 30
)

// BackupTask is a scheduled export of one collection to a file.
type BackupTask struct {
	ID              string          `json:"id"`
	Name            string          `json:"name"`
	ConnectionID    string          `json:"connectionId"`
	Database        string          `json:"database"`
	Collection      string          `json:"collection"`
	Format          string          `json:"format"`
	IntervalMinutes int             `json:"intervalMinutes"`
	Enabled         bool            `json:"enabled"`
	Filter          json.RawMessage `json:"filter,omitempty"`
	CreatedAt       string          `json:"createdAt"`
	LastRun         string          `json:"lastRun,omitempty"`
	LastStatus      string          `json:"lastStatus,omitempty"`
	LastError       string          `json:"lastError,omitempty"`
	LastFile        string          `json:"lastFile,omitempty"`
	LastCount       int             `json:"lastCount,omitempty"`
	// Running is a transient, in-memory flag; it is never persisted.
	Running bool `json:"running,omitempty"`
}

// backupManager runs due tasks and records their outcome. It lives for the
// lifetime of the process and stores at most backupMaxFilesPerTask files per
// task, so neither memory nor disk grows without bound.
type backupManager struct {
	mu      sync.Mutex
	path    string
	dir     string
	api     *API
	tasks   []BackupTask
	running map[string]bool
	stop    chan struct{}
	done    chan struct{}
}

func newBackupManager(dataDir string, api *API) *backupManager {
	manager := &backupManager{
		api:     api,
		running: map[string]bool{},
		stop:    make(chan struct{}),
		done:    make(chan struct{}),
	}
	if dataDir != "" {
		manager.path = filepath.Join(dataDir, "backups.json")
		manager.dir = filepath.Join(dataDir, "backups")
		manager.load()
	}
	go manager.loop()
	return manager
}

func (b *backupManager) load() {
	data, err := os.ReadFile(b.path)
	if err != nil {
		return
	}
	var tasks []BackupTask
	if json.Unmarshal(data, &tasks) == nil {
		b.tasks = tasks
	}
}

// saveLocked writes the task list. The caller must hold b.mu.
func (b *backupManager) saveLocked() {
	if b.path == "" {
		return
	}
	data, err := json.MarshalIndent(b.tasks, "", "  ")
	if err != nil {
		return
	}
	tmp := b.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, b.path)
}

func (b *backupManager) loop() {
	defer close(b.done)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-b.stop:
			return
		case <-ticker.C:
			b.runDueWithLease()
		}
	}
}

// runDueWithLease holds and renews the coordination lease while tasks run. A
// single backup can take minutes, which is longer than the 45s lease TTL, so
// renewing only once per minute would let another instance run the same task.
func (b *backupManager) runDueWithLease() {
	manager := b.api.automation
	if manager == nil {
		b.runDue(context.Background())
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	if !manager.AcquireNamed(ctx, "backups") {
		cancel()
		return
	}
	renewDone := make(chan struct{})
	go func() {
		defer close(renewDone)
		ticker := time.NewTicker(20 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if !manager.AcquireNamed(ctx, "backups") {
					cancel()
					return
				}
			}
		}
	}()
	b.runDue(ctx)
	cancel()
	<-renewDone
}

// Close stops the scheduler.
func (b *backupManager) Close() {
	close(b.stop)
	<-b.done
}

func (b *backupManager) runDue(ctx context.Context) {
	b.mu.Lock()
	now := time.Now()
	due := make([]BackupTask, 0)
	for _, task := range b.tasks {
		if !task.Enabled {
			continue
		}
		if task.LastRun != "" {
			if last, err := time.Parse(time.RFC3339, task.LastRun); err == nil &&
				now.Sub(last) < time.Duration(task.IntervalMinutes)*time.Minute {
				continue
			}
		}
		due = append(due, task)
	}
	b.mu.Unlock()
	for _, task := range due {
		if ctx.Err() != nil {
			return
		}
		b.run(ctx, task)
	}
}

func (b *backupManager) run(ctx context.Context, task BackupTask) {
	// Skip if this task is already running (scheduler + manual trigger).
	b.mu.Lock()
	if b.running == nil {
		b.running = map[string]bool{}
	}
	if b.running[task.ID] {
		b.mu.Unlock()
		return
	}
	b.running[task.ID] = true
	b.mu.Unlock()

	status := "ok"
	errText := ""
	file := ""
	count := 0
	func() {
		runCtx, cancel := context.WithTimeout(ctx, backupRunTimeout)
		defer cancel()
		if b.dir == "" {
			status, errText = "error", "backup storage is unavailable"
			return
		}
		client, err := b.api.mgr.Get(task.ConnectionID)
		if err != nil {
			status, errText = "error", err.Error()
			return
		}
		filter, err := parseExtJSOND(string(task.Filter))
		if err != nil {
			status, errText = "error", err.Error()
			return
		}
		collection := client.Database(task.Database).Collection(task.Collection)
		if err := os.MkdirAll(b.dir, 0o700); err != nil {
			status, errText = "error", err.Error()
			return
		}
		ext := "json"
		if task.Format == "csv" {
			ext = "csv"
		}
		name := fmt.Sprintf("%s.%s.%s.%s", task.ID, sanitizeName(task.Database), sanitizeName(task.Collection), time.Now().UTC().Format("20060102-150405"))
		name = name + "." + ext
		n, err := writeBackupFile(runCtx, collection, task.Format, filter, filepath.Join(b.dir, name))
		if err != nil {
			status, errText = "error", err.Error()
			return
		}
		count = n
		file = name
		b.prune(task.ID)
	}()

	b.mu.Lock()
	for i := range b.tasks {
		if b.tasks[i].ID != task.ID {
			continue
		}
		b.tasks[i].LastRun = time.Now().UTC().Format(time.RFC3339)
		b.tasks[i].LastStatus = status
		b.tasks[i].LastError = errText
		b.tasks[i].LastFile = file
		b.tasks[i].LastCount = count
	}
	delete(b.running, task.ID)
	b.saveLocked()
	b.mu.Unlock()
}

// prune keeps only the newest backupMaxFilesPerTask files for a task.
func (b *backupManager) prune(taskID string) {
	entries, err := os.ReadDir(b.dir)
	if err != nil {
		return
	}
	names := make([]string, 0)
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasPrefix(entry.Name(), taskID+".") && isBackupDataFile(entry.Name()) {
			names = append(names, entry.Name())
		}
	}
	if len(names) <= backupMaxFilesPerTask {
		return
	}
	sort.Strings(names)
	for _, name := range names[:len(names)-backupMaxFilesPerTask] {
		_ = os.Remove(filepath.Join(b.dir, name))
		_ = os.Remove(filepath.Join(b.dir, name+".sha256"))
	}
}

func isBackupDataFile(name string) bool {
	return strings.HasSuffix(name, ".json") || strings.HasSuffix(name, ".csv")
}

func sanitizeName(name string) string {
	return strings.NewReplacer("/", "_", "\\", "_", " ", "_").Replace(name)
}

// writeBackupFile writes a backup atomically via a .tmp sibling and returns the
// number of exported documents. JSON is streamed; CSV first spools rows to a
// temporary NDJSON file so the full column union is known before the header is
// written.
func writeBackupFile(ctx context.Context, collection *mongo.Collection, format string, filter bson.D, target string) (int, error) {
	if format == "" {
		format = "json"
	}
	cursor, err := collection.Find(ctx, filter, options.Find().SetLimit(backupLimit))
	if err != nil {
		return 0, err
	}
	defer cursor.Close(ctx)

	tmp := target + ".tmp"
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmp)
		}
	}()

	hasher := sha256.New()
	if format == "csv" {
		spool, err := spoolCSVDocuments(ctx, cursor)
		if err != nil {
			return 0, err
		}
		defer spool.Close()
		file, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
		if err != nil {
			return 0, err
		}
		if err := writeCSVSpool(io.MultiWriter(file, hasher), spool); err != nil {
			_ = file.Close()
			return 0, err
		}
		if err := file.Close(); err != nil {
			return 0, err
		}
		if err := os.Rename(tmp, target); err != nil {
			return 0, err
		}
		if err := writeBackupChecksum(target, hasher.Sum(nil)); err != nil {
			return 0, err
		}
		cleanup = false
		return spool.count, nil
	}

	file, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return 0, err
	}
	count, writeErr := writeJSONDocuments(ctx, io.MultiWriter(file, hasher), cursor)
	closeErr := file.Close()
	if writeErr != nil {
		return 0, writeErr
	}
	if closeErr != nil {
		return 0, closeErr
	}
	if err := os.Rename(tmp, target); err != nil {
		return 0, err
	}
	if err := writeBackupChecksum(target, hasher.Sum(nil)); err != nil {
		return 0, err
	}
	cleanup = false
	return count, nil
}

func backupChecksumPath(target string) string { return target + ".sha256" }

func writeBackupChecksum(target string, sum []byte) error {
	path := backupChecksumPath(target)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(hex.EncodeToString(sum)+"\n"), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// verifyBackupChecksum returns (verified, error). Older backups without a
// sidecar are accepted with verified=false; a present but mismatched checksum
// is an error.
func verifyBackupChecksum(path string) (bool, error) {
	expected, err := os.ReadFile(backupChecksumPath(path))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	file, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return false, err
	}
	got := hex.EncodeToString(hash.Sum(nil))
	if !strings.EqualFold(strings.TrimSpace(string(expected)), got) {
		return false, errors.New("backup checksum does not match; the file may be truncated or modified")
	}
	return true, nil
}

// --- HTTP handlers ----------------------------------------------------------
