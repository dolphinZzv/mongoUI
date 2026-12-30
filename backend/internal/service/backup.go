package service

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

	"mongoui/internal/config"
	"mongoui/internal/mongoclient"
)

const (
	backupMaxFilesPerTask = 5
	backupLimit           = 100000
	backupRunTimeout      = 5 * time.Minute
	BackupRestoreMaxBytes = 1 << 30
	importBatchSize       = 1000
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
	Running         bool            `json:"running,omitempty"`
}

type CreateBackupInput struct {
	Name            string          `json:"name"`
	ConnectionID    string          `json:"connectionId"`
	Database        string          `json:"database"`
	Collection      string          `json:"collection"`
	Format          string          `json:"format"`
	IntervalMinutes int             `json:"intervalMinutes"`
	Enabled         bool            `json:"enabled"`
	Filter          json.RawMessage `json:"filter"`
}

type UpdateBackupInput struct {
	Enabled         *bool `json:"enabled"`
	IntervalMinutes *int  `json:"intervalMinutes"`
}

type BackupFile struct {
	Name     string `json:"name"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
}

type RestoreResult struct {
	InsertedCount int    `json:"insertedCount"`
	Database      string `json:"database"`
	Collection    string `json:"collection"`
	File          string `json:"file"`
	Dropped       bool   `json:"dropped"`
	Verified      bool   `json:"verified"`
}

// NamedLeaser lets scheduled backups share the automation leader lease.
type NamedLeaser interface {
	AcquireNamed(ctx context.Context, name string) bool
}

// BackupService owns backup task persistence, scheduling, file retention and
// restore workflow independently of the HTTP layer.
type BackupService struct {
	mu      sync.Mutex
	path    string
	dir     string
	mgr     *mongoclient.Manager
	store   *config.Store
	leaser  NamedLeaser
	tasks   []BackupTask
	running map[string]bool
	stop    chan struct{}
	done    chan struct{}
}

func NewBackupService(dataDir string, mgr *mongoclient.Manager, store *config.Store, leaser NamedLeaser) *BackupService {
	b := &BackupService{
		mgr:     mgr,
		store:   store,
		leaser:  leaser,
		running: map[string]bool{},
		stop:    make(chan struct{}),
		done:    make(chan struct{}),
	}
	if dataDir != "" {
		b.path = filepath.Join(dataDir, "backups.json")
		b.dir = filepath.Join(dataDir, "backups")
		b.load()
	}
	go b.loop()
	return b
}

func (b *BackupService) SetLeaser(leaser NamedLeaser) {
	b.mu.Lock()
	b.leaser = leaser
	b.mu.Unlock()
}

func (b *BackupService) load() {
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
func (b *BackupService) saveLocked() {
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

func (b *BackupService) loop() {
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

// Close stops the scheduler.
func (b *BackupService) Close() {
	close(b.stop)
	<-b.done
}

func (b *BackupService) runDueWithLease() {
	b.mu.Lock()
	leaser := b.leaser
	b.mu.Unlock()
	if leaser == nil {
		b.runDue(context.Background())
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	if !leaser.AcquireNamed(ctx, "backups") {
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
				if !leaser.AcquireNamed(ctx, "backups") {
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

func (b *BackupService) runDue(ctx context.Context) {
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

func (b *BackupService) run(ctx context.Context, task BackupTask) {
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
		client, err := b.mgr.Get(task.ConnectionID)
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

func (b *BackupService) List() []BackupTask {
	b.mu.Lock()
	defer b.mu.Unlock()
	tasks := make([]BackupTask, len(b.tasks))
	copy(tasks, b.tasks)
	for i := range tasks {
		tasks[i].Running = b.running[tasks[i].ID]
	}
	return tasks
}

func (b *BackupService) Create(in CreateBackupInput) (BackupTask, error) {
	in.Database = strings.TrimSpace(in.Database)
	in.Collection = strings.TrimSpace(in.Collection)
	if strings.TrimSpace(in.ConnectionID) == "" || in.Database == "" || in.Collection == "" {
		return BackupTask{}, invalid(errors.New("connectionId, database and collection are required"))
	}
	format := strings.ToLower(strings.TrimSpace(in.Format))
	if format != "csv" {
		format = "json"
	}
	interval := in.IntervalMinutes
	if interval < 5 {
		interval = 60
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = in.Database + "." + in.Collection
	}
	task := BackupTask{
		ID:              uuid.NewString(),
		Name:            name,
		ConnectionID:    strings.TrimSpace(in.ConnectionID),
		Database:        in.Database,
		Collection:      in.Collection,
		Format:          format,
		IntervalMinutes: interval,
		Enabled:         in.Enabled,
		Filter:          in.Filter,
		CreatedAt:       time.Now().UTC().Format(time.RFC3339),
	}
	b.mu.Lock()
	b.tasks = append(b.tasks, task)
	b.saveLocked()
	b.mu.Unlock()
	return task, nil
}

func (b *BackupService) Update(id string, in UpdateBackupInput) (BackupTask, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for i := range b.tasks {
		if b.tasks[i].ID != id {
			continue
		}
		if in.Enabled != nil {
			b.tasks[i].Enabled = *in.Enabled
		}
		if in.IntervalMinutes != nil && *in.IntervalMinutes >= 5 {
			b.tasks[i].IntervalMinutes = *in.IntervalMinutes
		}
		b.saveLocked()
		return b.tasks[i], nil
	}
	return BackupTask{}, &NotFoundError{Err: errors.New("backup task not found")}
}

func (b *BackupService) Delete(id string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	for i := range b.tasks {
		if b.tasks[i].ID != id {
			continue
		}
		b.tasks = append(b.tasks[:i], b.tasks[i+1:]...)
		b.saveLocked()
		return nil
	}
	return &NotFoundError{Err: errors.New("backup task not found")}
}

func (b *BackupService) Task(id string) (BackupTask, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, task := range b.tasks {
		if task.ID == id {
			return task, true
		}
	}
	return BackupTask{}, false
}

func (b *BackupService) Exists(id string) bool {
	_, ok := b.Task(id)
	return ok
}

func (b *BackupService) StartRun(id string) error {
	task, ok := b.Task(id)
	if !ok {
		return &NotFoundError{Err: errors.New("backup task not found")}
	}
	go b.run(context.Background(), task)
	return nil
}

func (b *BackupService) Files(id string) ([]BackupFile, error) {
	if !b.Exists(id) {
		return nil, &NotFoundError{Err: errors.New("backup task not found")}
	}
	files := []BackupFile{}
	if b.dir == "" {
		return files, nil
	}
	entries, err := os.ReadDir(b.dir)
	if err != nil {
		return files, nil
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
		files = append(files, BackupFile{
			Name:     entry.Name(),
			Size:     info.Size(),
			Modified: info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Modified > files[j].Modified })
	return files, nil
}

// OpenDownload validates and opens a produced backup file for HTTP serving.
func (b *BackupService) OpenDownload(id, name string) (*os.File, os.FileInfo, error) {
	if b.dir == "" || !strings.HasPrefix(name, id+".") ||
		strings.ContainsAny(name, "/\\") || strings.Contains(name, "..") {
		return nil, nil, invalid(errors.New("invalid backup file"))
	}
	path := filepath.Join(b.dir, name)
	file, err := os.Open(path)
	if err != nil {
		return nil, nil, &NotFoundError{Err: errors.New("backup file not found")}
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, nil, err
	}
	return file, info, nil
}

func (b *BackupService) Restore(ctx context.Context, id, file string, drop bool) (RestoreResult, error) {
	task, found := b.Task(id)
	if !found {
		return RestoreResult{}, &NotFoundError{Err: errors.New("backup task not found")}
	}
	connection, found := b.store.Get(task.ConnectionID)
	if !found {
		return RestoreResult{}, &NotFoundError{Err: config.ErrNotFound}
	}
	if connection.ReadOnly {
		return RestoreResult{}, &ForbiddenError{Err: errors.New("connection is read-only; write operations are disabled")}
	}
	if b.dir == "" || !strings.HasPrefix(file, id+".") ||
		strings.ContainsAny(file, "/\\") || strings.Contains(file, "..") ||
		strings.HasSuffix(file, ".sha256") {
		return RestoreResult{}, invalid(errors.New("invalid backup file"))
	}
	path := filepath.Join(b.dir, file)
	info, err := os.Stat(path)
	if err != nil {
		return RestoreResult{}, &NotFoundError{Err: errors.New("backup file not found")}
	}
	if info.Size() > BackupRestoreMaxBytes {
		return RestoreResult{}, &TooLargeError{Err: fmt.Errorf("backup file is too large to restore (max %d MiB)", BackupRestoreMaxBytes>>20)}
	}
	verified, err := verifyBackupChecksum(path)
	if err != nil {
		return RestoreResult{}, invalid(err)
	}
	count, err := validateBackupFile(path, task.Format)
	if err != nil {
		return RestoreResult{}, invalid(err)
	}
	if count == 0 {
		return RestoreResult{}, invalid(errors.New("backup contains no documents"))
	}
	client, err := b.mgr.Get(task.ConnectionID)
	if err != nil {
		return RestoreResult{}, err
	}
	restoreCtx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()

	if drop {
		stagingName := "__mongoui_restore_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
		staging := client.Database(task.Database).Collection(stagingName)
		inserted, err := insertBackupFile(restoreCtx, path, task.Format, staging)
		if err != nil {
			_ = staging.Drop(context.Background())
			return RestoreResult{}, err
		}
		cmd := bson.D{
			{Key: "renameCollection", Value: task.Database + "." + stagingName},
			{Key: "to", Value: task.Database + "." + task.Collection},
			{Key: "dropTarget", Value: true},
		}
		if err := client.Database("admin").RunCommand(restoreCtx, cmd).Err(); err != nil {
			_ = staging.Drop(context.Background())
			return RestoreResult{}, err
		}
		return RestoreResult{InsertedCount: inserted, Database: task.Database, Collection: task.Collection, File: file, Dropped: true, Verified: verified}, nil
	}
	coll := client.Database(task.Database).Collection(task.Collection)
	inserted, err := insertBackupFile(restoreCtx, path, task.Format, coll)
	if err != nil {
		return RestoreResult{}, fmt.Errorf("restored %d documents before failing: %w", inserted, err)
	}
	return RestoreResult{InsertedCount: inserted, Database: task.Database, Collection: task.Collection, File: file, Dropped: false, Verified: verified}, nil
}

// prune keeps only the newest backupMaxFilesPerTask files for a task.
func (b *BackupService) prune(taskID string) {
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
		if err := WriteBackupChecksum(target, hasher.Sum(nil)); err != nil {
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
	if err := WriteBackupChecksum(target, hasher.Sum(nil)); err != nil {
		return 0, err
	}
	cleanup = false
	return count, nil
}

func BackupChecksumPath(target string) string { return target + ".sha256" }

func WriteBackupChecksum(target string, sum []byte) error {
	path := BackupChecksumPath(target)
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

func VerifyBackupChecksum(path string) (bool, error) { return verifyBackupChecksum(path) }

func verifyBackupChecksum(path string) (bool, error) {
	expected, err := os.ReadFile(BackupChecksumPath(path))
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

func validateBackupFile(path, format string) (int, error) {
	file, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	count := 0
	err = ParseBackupFile(file, format, func(doc bson.D) error {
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
	err = ParseBackupFile(file, format, func(doc bson.D) error {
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

// --- backup file helpers ----------------------------------------------------

type documentIterator interface {
	Next(context.Context) bool
	Decode(any) error
	Err() error
}

func writeJSONDocuments(ctx context.Context, w io.Writer, iter documentIterator) (int, error) {
	bw := bufio.NewWriterSize(w, 64<<10)
	if _, err := bw.WriteString("[\n"); err != nil {
		return 0, err
	}
	count := 0
	for iter.Next(ctx) {
		var doc bson.D
		if err := iter.Decode(&doc); err != nil {
			return count, err
		}
		raw, err := toExtJSON(doc)
		if err != nil {
			return count, err
		}
		if count > 0 {
			if _, err := bw.WriteString(",\n"); err != nil {
				return count, err
			}
		}
		if _, err := bw.WriteString("  "); err != nil {
			return count, err
		}
		if _, err := bw.Write(raw); err != nil {
			return count, err
		}
		count++
		if count%256 == 0 {
			if err := bw.Flush(); err != nil {
				return count, err
			}
			if flusher, ok := w.(interface{ Flush() }); ok {
				flusher.Flush()
			}
		}
	}
	if err := iter.Err(); err != nil {
		return count, err
	}
	if _, err := bw.WriteString("\n]\n"); err != nil {
		return count, err
	}
	if err := bw.Flush(); err != nil {
		return count, err
	}
	return count, nil
}

type csvSpool struct {
	path    string
	headers []string
	count   int
}

func (s *csvSpool) Close() {
	if s != nil && s.path != "" {
		_ = os.Remove(s.path)
	}
}

func spoolCSVDocuments(ctx context.Context, iter documentIterator) (*csvSpool, error) {
	file, err := os.CreateTemp("", "mongoui-export-*.ndjson")
	if err != nil {
		return nil, err
	}
	path := file.Name()
	ok := false
	defer func() {
		if !ok {
			_ = file.Close()
			_ = os.Remove(path)
		}
	}()
	bw := bufio.NewWriterSize(file, 64<<10)
	seen := map[string]bool{}
	headers := []string{}
	count := 0
	for iter.Next(ctx) {
		var doc bson.D
		if err := iter.Decode(&doc); err != nil {
			return nil, err
		}
		for _, e := range doc {
			if !seen[e.Key] {
				seen[e.Key] = true
				headers = append(headers, e.Key)
			}
		}
		raw, err := toExtJSON(doc)
		if err != nil {
			return nil, err
		}
		if _, err := bw.Write(raw); err != nil {
			return nil, err
		}
		if err := bw.WriteByte('\n'); err != nil {
			return nil, err
		}
		count++
	}
	if err := iter.Err(); err != nil {
		return nil, err
	}
	if err := bw.Flush(); err != nil {
		return nil, err
	}
	if err := file.Close(); err != nil {
		return nil, err
	}
	ok = true
	return &csvSpool{path: path, headers: orderedCSVHeaders(headers), count: count}, nil
}

func writeCSVSpool(w io.Writer, spool *csvSpool) error {
	file, err := os.Open(spool.path)
	if err != nil {
		return err
	}
	defer file.Close()
	cw := csv.NewWriter(w)
	headers := make([]string, len(spool.headers))
	for i, header := range spool.headers {
		headers[i] = csvSafe(header)
	}
	if err := cw.Write(headers); err != nil {
		return err
	}
	dec := json.NewDecoder(file)
	for {
		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return err
		}
		var doc bson.D
		if err := bson.UnmarshalExtJSON(raw, false, &doc); err != nil {
			return err
		}
		m := doc.Map()
		row := make([]string, len(spool.headers))
		for i, header := range spool.headers {
			row[i] = csvSafe(csvCell(m[header]))
		}
		if err := cw.Write(row); err != nil {
			return err
		}
	}
	cw.Flush()
	return cw.Error()
}

func ParseBackupFile(r io.Reader, format string, each func(bson.D) error) error {
	switch format {
	case "json":
		return parseJSONBackupStream(r, each)
	case "csv":
		return parseCSVBackupStream(r, each)
	default:
		return errors.New(`format must be "json" or "csv"`)
	}
}

func parseJSONBackupStream(r io.Reader, each func(bson.D) error) error {
	br := bufio.NewReaderSize(r, 64<<10)
	first, err := firstNonSpaceByte(br)
	if err != nil {
		return err
	}
	if first == '[' {
		dec := json.NewDecoder(br)
		if _, err := dec.Token(); err != nil {
			return fmt.Errorf("invalid backup JSON: %w", err)
		}
		for dec.More() {
			var raw json.RawMessage
			if err := dec.Decode(&raw); err != nil {
				return fmt.Errorf("invalid backup JSON: %w", err)
			}
			var doc bson.D
			if err := bson.UnmarshalExtJSON(raw, false, &doc); err != nil {
				return fmt.Errorf("invalid Extended JSON document: %w", err)
			}
			if err := each(doc); err != nil {
				return err
			}
		}
		_, err := dec.Token()
		return err
	}
	scanner := bufio.NewScanner(br)
	scanner.Buffer(make([]byte, 64<<10), 32<<20)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var doc bson.D
		if err := bson.UnmarshalExtJSON([]byte(line), false, &doc); err != nil {
			return fmt.Errorf("invalid Extended JSON line: %w", err)
		}
		if err := each(doc); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func firstNonSpaceByte(br *bufio.Reader) (byte, error) {
	for {
		b, err := br.ReadByte()
		if err != nil {
			return 0, err
		}
		if b == ' ' || b == '\t' || b == '\r' || b == '\n' {
			continue
		}
		if err := br.UnreadByte(); err != nil {
			return 0, err
		}
		return b, nil
	}
}

func parseCSVBackupStream(r io.Reader, each func(bson.D) error) error {
	reader := csv.NewReader(r)
	reader.FieldsPerRecord = -1
	reader.TrimLeadingSpace = true
	header, err := reader.Read()
	if errors.Is(err, io.EOF) {
		return errors.New("backup CSV is empty")
	}
	if err != nil {
		return fmt.Errorf("invalid CSV: %w", err)
	}
	for {
		row, err := reader.Read()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("invalid CSV: %w", err)
		}
		if err := each(csvDocument(header, row)); err != nil {
			return err
		}
	}
}

func csvDocument(header, row []string) bson.D {
	doc := bson.D{}
	for i, name := range header {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		cell := ""
		if i < len(row) {
			cell = row[i]
		}
		doc = append(doc, bson.E{Key: name, Value: parseCSVCell(cell)})
	}
	return doc
}

var (
	integerCellPattern = regexp.MustCompile(`^-?(?:0|[1-9][0-9]*)$`)
	decimalCellPattern = regexp.MustCompile(`^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$`)
)

func parseCSVCell(cell string) any {
	s := strings.TrimSpace(cell)
	if s == "" || s == "null" {
		return nil
	}
	switch strings.ToLower(s) {
	case "true":
		return true
	case "false":
		return false
	}
	if integerCellPattern.MatchString(s) {
		if i, err := strconv.ParseInt(s, 10, 64); err == nil {
			return i
		}
		return cell
	}
	if decimalCellPattern.MatchString(s) {
		if f, err := strconv.ParseFloat(s, 64); err == nil {
			return f
		}
	}
	if strings.HasPrefix(s, "{") && strings.HasSuffix(s, "}") ||
		strings.HasPrefix(s, "[") && strings.HasSuffix(s, "]") {
		var v any
		if err := bson.UnmarshalExtJSON([]byte(s), false, &v); err == nil {
			return v
		}
	}
	return cell
}

func orderedCSVHeaders(headers []string) []string {
	for i, h := range headers {
		if h == "_id" && i != 0 {
			out := make([]string, 0, len(headers))
			out = append(out, "_id")
			out = append(out, headers[:i]...)
			out = append(out, headers[i+1:]...)
			return out
		}
	}
	return headers
}

func csvSafe(value string) string {
	if value == "" {
		return value
	}
	switch value[0] {
	case '=', '+', '@', '\t', '\r':
		return "'" + value
	case '-':
		if len(value) == 1 || (value[1] < '0' || value[1] > '9') {
			return "'" + value
		}
	}
	return value
}

func csvCell(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case bool:
		return strconv.FormatBool(t)
	case int:
		return strconv.Itoa(t)
	case int32:
		return strconv.FormatInt(int64(t), 10)
	case int64:
		return strconv.FormatInt(t, 10)
	case float32:
		return strconv.FormatFloat(float64(t), 'f', -1, 32)
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case primitive.ObjectID:
		return t.Hex()
	case primitive.DateTime:
		return t.Time().UTC().Format(time.RFC3339Nano)
	case primitive.Decimal128:
		return t.String()
	case primitive.Binary:
		return base64.StdEncoding.EncodeToString(t.Data)
	case primitive.Timestamp:
		return strconv.FormatUint(uint64(t.T), 10)
	case time.Time:
		return t.UTC().Format(time.RFC3339Nano)
	default:
		if raw, err := toExtJSON(v); err == nil {
			return string(raw)
		}
		return fmt.Sprint(v)
	}
}

func parseExtJSOND(s string) (bson.D, error) {
	s = strings.TrimSpace(s)
	if s == "" || s == "null" {
		return bson.D{}, nil
	}
	var d bson.D
	if err := bson.UnmarshalExtJSON([]byte(s), false, &d); err != nil {
		return nil, fmt.Errorf("invalid filter/query JSON: %w", err)
	}
	if d == nil {
		d = bson.D{}
	}
	return d, nil
}

func toExtJSON(v any) (json.RawMessage, error) {
	if v == nil {
		return json.RawMessage("null"), nil
	}
	wrapped, err := bson.MarshalExtJSON(bson.D{{Key: "v", Value: v}}, false, false)
	if err != nil {
		return nil, err
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(wrapped, &m); err != nil {
		return nil, err
	}
	if raw, found := m["v"]; found {
		return raw, nil
	}
	return json.RawMessage("null"), nil
}

var _ = bytes.MinRead
