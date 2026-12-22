package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"mongoui/internal/config"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

func (a *API) listBackups(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	a.backups.mu.Lock()
	// Use a non-nil slice so an empty task list is encoded as [] rather than
	// null; the UI iterates this value directly.
	tasks := make([]BackupTask, len(a.backups.tasks))
	copy(tasks, a.backups.tasks)
	for i := range tasks {
		tasks[i].Running = a.backups.running[tasks[i].ID]
	}
	a.backups.mu.Unlock()
	ok(w, map[string]any{"tasks": tasks})
}

func (a *API) createBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var req struct {
		Name            string          `json:"name"`
		ConnectionID    string          `json:"connectionId"`
		Database        string          `json:"database"`
		Collection      string          `json:"collection"`
		Format          string          `json:"format"`
		IntervalMinutes int             `json:"intervalMinutes"`
		Enabled         bool            `json:"enabled"`
		Filter          json.RawMessage `json:"filter"`
	}
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	req.Database = strings.TrimSpace(req.Database)
	req.Collection = strings.TrimSpace(req.Collection)
	if strings.TrimSpace(req.ConnectionID) == "" || req.Database == "" || req.Collection == "" {
		badRequest(w, errors.New("connectionId, database and collection are required"))
		return
	}
	format := strings.ToLower(strings.TrimSpace(req.Format))
	if format != "csv" {
		format = "json"
	}
	interval := req.IntervalMinutes
	if interval < 5 {
		interval = 60
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = req.Database + "." + req.Collection
	}
	task := BackupTask{
		ID:              uuid.NewString(),
		Name:            name,
		ConnectionID:    strings.TrimSpace(req.ConnectionID),
		Database:        req.Database,
		Collection:      req.Collection,
		Format:          format,
		IntervalMinutes: interval,
		Enabled:         req.Enabled,
		Filter:          req.Filter,
		CreatedAt:       time.Now().UTC().Format(time.RFC3339),
	}
	a.backups.mu.Lock()
	a.backups.tasks = append(a.backups.tasks, task)
	a.backups.saveLocked()
	a.backups.mu.Unlock()
	ok(w, task)
}

func (a *API) updateBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	var req struct {
		Enabled         *bool `json:"enabled"`
		IntervalMinutes *int  `json:"intervalMinutes"`
	}
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	id := chi.URLParam(r, "id")
	a.backups.mu.Lock()
	defer a.backups.mu.Unlock()
	for i := range a.backups.tasks {
		if a.backups.tasks[i].ID != id {
			continue
		}
		if req.Enabled != nil {
			a.backups.tasks[i].Enabled = *req.Enabled
		}
		if req.IntervalMinutes != nil && *req.IntervalMinutes >= 5 {
			a.backups.tasks[i].IntervalMinutes = *req.IntervalMinutes
		}
		a.backups.saveLocked()
		ok(w, a.backups.tasks[i])
		return
	}
	fail(w, http.StatusNotFound, errors.New("backup task not found"))
}

func (a *API) deleteBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	a.backups.mu.Lock()
	defer a.backups.mu.Unlock()
	for i := range a.backups.tasks {
		if a.backups.tasks[i].ID != id {
			continue
		}
		a.backups.tasks = append(a.backups.tasks[:i], a.backups.tasks[i+1:]...)
		a.backups.saveLocked()
		ok(w, map[string]any{"deleted": id})
		return
	}
	fail(w, http.StatusNotFound, errors.New("backup task not found"))
}

func (a *API) runBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	a.backups.mu.Lock()
	var task *BackupTask
	for i := range a.backups.tasks {
		if a.backups.tasks[i].ID == id {
			copied := a.backups.tasks[i]
			task = &copied
			break
		}
	}
	a.backups.mu.Unlock()
	if task == nil {
		fail(w, http.StatusNotFound, errors.New("backup task not found"))
		return
	}
	go a.backups.run(context.Background(), *task)
	ok(w, map[string]any{"started": true})
}

func (a *API) backupTaskExists(id string) bool {
	a.backups.mu.Lock()
	defer a.backups.mu.Unlock()
	for _, task := range a.backups.tasks {
		if task.ID == id {
			return true
		}
	}
	return false
}

// backupFiles lists the files a task has produced, newest first.
func (a *API) backupFiles(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	if !a.backupTaskExists(id) {
		fail(w, http.StatusNotFound, errors.New("backup task not found"))
		return
	}
	files := []map[string]any{}
	if a.backups.dir == "" {
		ok(w, map[string]any{"files": files})
		return
	}
	entries, err := os.ReadDir(a.backups.dir)
	if err != nil {
		ok(w, map[string]any{"files": files})
		return
	}
	prefix := id + "."
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasPrefix(entry.Name(), prefix) || !isBackupDataFile(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		files = append(files, map[string]any{
			"name":     entry.Name(),
			"size":     info.Size(),
			"modified": info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	sort.Slice(files, func(i, j int) bool {
		return files[i]["modified"].(string) > files[j]["modified"].(string)
	})
	ok(w, map[string]any{"files": files})
}

// downloadBackup streams one produced file. The name is validated so it can
// never escape the backups directory.
func (a *API) downloadBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	name := chi.URLParam(r, "file")
	if a.backups.dir == "" || !strings.HasPrefix(name, id+".") ||
		strings.ContainsAny(name, "/\\") || strings.Contains(name, "..") {
		badRequest(w, errors.New("invalid backup file"))
		return
	}
	path := filepath.Join(a.backups.dir, name)
	file, err := os.Open(path)
	if err != nil {
		fail(w, http.StatusNotFound, errors.New("backup file not found"))
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		serverError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	http.ServeContent(w, r, name, info.ModTime(), file)
}

// restoreBackup parses a previously written backup file and inserts it back
// into the task's collection. Restores are admin-only and refuse read-only
// connections, matching the normal write path.
func (a *API) restoreBackup(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	id := chi.URLParam(r, "id")
	task, found := a.backupTask(id)
	if !found {
		fail(w, http.StatusNotFound, errors.New("backup task not found"))
		return
	}
	connection, found := a.store.Get(task.ConnectionID)
	if !found {
		fail(w, http.StatusNotFound, config.ErrNotFound)
		return
	}
	if connection.ReadOnly {
		fail(w, http.StatusForbidden, errReadOnly)
		return
	}
	var req struct {
		File string `json:"file"`
		Drop bool   `json:"drop"`
	}
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	if a.backups.dir == "" || !strings.HasPrefix(req.File, id+".") ||
		strings.ContainsAny(req.File, "/\\") || strings.Contains(req.File, "..") ||
		strings.HasSuffix(req.File, ".sha256") {
		badRequest(w, errors.New("invalid backup file"))
		return
	}
	path := filepath.Join(a.backups.dir, req.File)
	info, err := os.Stat(path)
	if err != nil {
		fail(w, http.StatusNotFound, errors.New("backup file not found"))
		return
	}
	if info.Size() > backupRestoreMaxBytes {
		fail(w, http.StatusRequestEntityTooLarge, fmt.Errorf("backup file is too large to restore (max %d MiB)", backupRestoreMaxBytes>>20))
		return
	}
	verified, err := verifyBackupChecksum(path)
	if err != nil {
		badRequest(w, err)
		return
	}
	count, err := validateBackupFile(path, task.Format)
	if err != nil {
		badRequest(w, err)
		return
	}
	if count == 0 {
		badRequest(w, errors.New("backup contains no documents"))
		return
	}
	client, err := a.mgr.Get(task.ConnectionID)
	if err != nil {
		a.dbErr(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()

	if req.Drop {
		// Restore into a staging collection and atomically rename it over the
		// target. A parse/insert failure leaves the existing collection intact.
		stagingName := "__mongoui_restore_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
		staging := client.Database(task.Database).Collection(stagingName)
		inserted, err := insertBackupFile(ctx, path, task.Format, staging)
		if err != nil {
			_ = staging.Drop(context.Background())
			a.dbErr(w, err)
			return
		}
		cmd := bson.D{
			{Key: "renameCollection", Value: task.Database + "." + stagingName},
			{Key: "to", Value: task.Database + "." + task.Collection},
			{Key: "dropTarget", Value: true},
		}
		if err := client.Database("admin").RunCommand(ctx, cmd).Err(); err != nil {
			_ = staging.Drop(context.Background())
			a.dbErr(w, err)
			return
		}
		ok(w, map[string]any{
			"insertedCount": inserted,
			"database":      task.Database,
			"collection":    task.Collection,
			"file":          req.File,
			"dropped":       true,
			"verified":      verified,
		})
		return
	}

	coll := client.Database(task.Database).Collection(task.Collection)
	inserted, err := insertBackupFile(ctx, path, task.Format, coll)
	if err != nil {
		a.dbErr(w, fmt.Errorf("restored %d documents before failing: %w", inserted, err))
		return
	}
	ok(w, map[string]any{
		"insertedCount": inserted,
		"database":      task.Database,
		"collection":    task.Collection,
		"file":          req.File,
		"dropped":       false,
		"verified":      verified,
	})
}

func validateBackupFile(path, format string) (int, error) {
	file, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	count := 0
	err = parseBackupFile(file, format, func(doc bson.D) error {
		if len(doc) == 0 {
			return errors.New("backup contains an empty document")
		}
		count++
		return nil
	})
	return count, err
}

func insertBackupFile(ctx context.Context, path, format string, coll *mongo.Collection) (int, error) {
	file, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	inserted := 0
	batch := make([]any, 0, importBatchSize)
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		if _, err := coll.InsertMany(ctx, batch); err != nil {
			return err
		}
		inserted += len(batch)
		batch = batch[:0]
		return nil
	}
	err = parseBackupFile(file, format, func(doc bson.D) error {
		batch = append(batch, doc)
		if len(batch) >= importBatchSize {
			return flush()
		}
		return nil
	})
	if err != nil {
		return inserted, err
	}
	return inserted, flush()
}

func (a *API) backupTask(id string) (BackupTask, bool) {
	a.backups.mu.Lock()
	defer a.backups.mu.Unlock()
	for _, task := range a.backups.tasks {
		if task.ID == id {
			return task, true
		}
	}
	return BackupTask{}, false
}
