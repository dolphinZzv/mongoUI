package mongoscript

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

// ReceiverKind identifies the mongosh object a method is invoked on.
type ReceiverKind string

const (
	ReceiverDatabase   ReceiverKind = "db"
	ReceiverCollection ReceiverKind = "collection"
	ReceiverCursor     ReceiverKind = "cursor"
)

// OptionSpec documents one option accepted by a method or option object.
type OptionSpec struct {
	Name        string
	Aliases     []string
	Description string
}

// MethodDoc is the public, deterministic view of a method registration used by
// help text, the agent tool description and documentation tests.
type MethodDoc struct {
	Receiver string
	Name     string
	Aliases  []string
	Write    bool
	Summary  string
	Options  []OptionSpec
}

type dbMethodHandler func(rt *runtime, db *mongo.Database, method string, args []any) (any, error)
type collectionMethodHandler func(rt *runtime, coll *mongo.Collection, method string, args []any) (any, error)
type cursorMethodHandler func(rt *runtime, cursor *cursorValue, method string, args []any) (any, error)

// methodSpec is the single source of truth for method registration: it drives
// runtime dispatch, write classification, script summaries and generated help.
type methodSpec struct {
	Name          string
	Aliases       []string
	Receiver      ReceiverKind
	Write         bool
	PipelineWrite bool
	Summary       string
	Options       []OptionSpec
	dbHandler     dbMethodHandler
	collHandler   collectionMethodHandler
	cursorHandler cursorMethodHandler
}

var cursorChainOptions = []OptionSpec{
	{Name: "sort", Description: "Sort the cursor documents by an object key spec."},
	{Name: "projection", Description: "Limit returned fields with a projection object."},
	{Name: "skip", Description: "Skip N documents."},
	{Name: "limit", Description: "Limit returned documents."},
	{Name: "batchSize", Description: "Accepted for mongosh compatibility."},
	{Name: "hint", Description: "Provide an index name or key spec hint."},
	{Name: "collation", Description: "Apply a collation document."},
	{Name: "maxTimeMS", Description: "Set a server-side operation time limit."},
	{Name: "toArray", Description: "Materialize the cursor into an array."},
	{Name: "pretty", Description: "Accepted for mongosh compatibility."},
	{Name: "count", Description: "Count matching documents for the cursor."},
	{Name: "explain", Description: "Return an explain document for the query."},
}

var updateOptions = []OptionSpec{
	{Name: "upsert", Description: "Insert when no document matches."},
	{Name: "arrayFilters", Description: "Filter object for positional array updates."},
	{Name: "collation", Description: "Collation document used for matching."},
	{Name: "hint", Description: "Index hint for the operation."},
}

var findAndModifyOptions = []OptionSpec{
	{Name: "projection", Description: "Projection applied to the returned document."},
	{Name: "sort", Description: "Sort order used to pick the matched document."},
	{Name: "upsert", Description: "Insert when no document matches."},
	{Name: "returnDocument", Description: "\"before\" or \"after\"."},
	{Name: "returnNewDocument", Description: "Boolean alias for returnDocument: \"after\"."},
	{Name: "collation", Description: "Collation document used for matching."},
	{Name: "hint", Description: "Index hint for the operation."},
	{Name: "arrayFilters", Description: "Filter object for positional array updates."},
}

var indexOptions = []OptionSpec{
	{Name: "name", Description: "Explicit index name."},
	{Name: "key", Description: "Key specification (required inside createIndexes entries)."},
	{Name: "unique", Description: "Enforce uniqueness."},
	{Name: "sparse", Description: "Skip documents missing the indexed field."},
	{Name: "hidden", Description: "Hide the index from the query planner."},
	{Name: "background", Description: "Accepted for compatibility."},
	{Name: "expireAfterSeconds", Description: "TTL index expiry in seconds."},
	{Name: "partialFilterExpression", Description: "Partial index filter document."},
	{Name: "collation", Description: "Index collation document."},
	{Name: "weights", Description: "Text index field weights."},
	{Name: "default_language", Description: "Text index default language."},
	{Name: "language_override", Description: "Text index language override field."},
	{Name: "textIndexVersion", Description: "Accepted for compatibility."},
	{Name: "2dsphereIndexVersion", Description: "Accepted for compatibility."},
	{Name: "bits", Description: "Geo index precision (accepted for compatibility)."},
	{Name: "min", Description: "Geo index minimum (accepted for compatibility)."},
	{Name: "max", Description: "Geo index maximum (accepted for compatibility)."},
	{Name: "bucketSize", Description: "Geo index bucket size (accepted for compatibility)."},
}

var methodRegistry = []methodSpec{
	// Database methods.
	{Name: "getSiblingDB", Receiver: ReceiverDatabase, Summary: "Return another database handle.", Options: []OptionSpec{{Name: "databaseName", Description: "Target database name."}}, dbHandler: (*runtime).dbGetSiblingDB},
	{Name: "getCollection", Receiver: ReceiverDatabase, Summary: "Return a collection handle.", Options: []OptionSpec{{Name: "name", Description: "Collection name."}}, dbHandler: (*runtime).dbGetCollection},
	{Name: "getName", Receiver: ReceiverDatabase, Summary: "Return the current database name.", dbHandler: (*runtime).dbGetName},
	{Name: "getCollectionNames", Receiver: ReceiverDatabase, Summary: "List collection names.", Options: []OptionSpec{{Name: "filter", Description: "Optional listCollections filter."}}, dbHandler: (*runtime).dbGetCollectionNames},
	{Name: "getCollectionInfos", Receiver: ReceiverDatabase, Summary: "List collection metadata documents.", Options: []OptionSpec{{Name: "filter", Description: "Optional listCollections filter."}}, dbHandler: (*runtime).dbGetCollectionInfos},
	{Name: "stats", Receiver: ReceiverDatabase, Summary: "Return database statistics.", dbHandler: (*runtime).dbStats},
	{Name: "version", Receiver: ReceiverDatabase, Summary: "Return server build information.", dbHandler: (*runtime).dbVersion},
	{Name: "createCollection", Receiver: ReceiverDatabase, Write: true, Summary: "Create a collection.", Options: []OptionSpec{
		{Name: "capped", Description: "Create a capped collection."},
		{Name: "size", Description: "Maximum size in bytes for a capped collection."},
		{Name: "max", Description: "Maximum document count for a capped collection."},
		{Name: "collation", Description: "Default collection collation."},
		{Name: "validator", Description: "Validation filter document."},
	}, dbHandler: (*runtime).dbCreateCollection},
	{Name: "dropDatabase", Receiver: ReceiverDatabase, Write: true, Summary: "Drop the current database.", dbHandler: (*runtime).dbDropDatabase},
	{Name: "runCommand", Receiver: ReceiverDatabase, Write: true, Summary: "Run a raw database command (requires write permission).", Options: []OptionSpec{{Name: "command", Description: "Command document."}}, dbHandler: (*runtime).dbRunCommand},
	{Name: "adminCommand", Receiver: ReceiverDatabase, Write: true, Summary: "Run a raw admin command (requires write permission).", Options: []OptionSpec{{Name: "command", Description: "Command document."}}, dbHandler: (*runtime).dbAdminCommand},

	// Collection methods.
	{Name: "find", Receiver: ReceiverCollection, Summary: "Query documents and return a cursor.", Options: append([]OptionSpec{
		{Name: "filter", Description: "Query filter object."},
		{Name: "projection", Description: "Second argument projection object."},
		{Name: "hint", Description: "Index hint."},
		{Name: "collation", Description: "Collation document."},
		{Name: "maxTimeMS", Description: "Operation time limit."},
	}, cursorChainOptions...), collHandler: (*runtime).collFind},
	{Name: "findOne", Receiver: ReceiverCollection, Summary: "Return the first matching document.", Options: []OptionSpec{
		{Name: "filter", Description: "Query filter object."},
		{Name: "projection", Description: "Projection object."},
		{Name: "sort", Description: "Sort order object."},
	}, collHandler: (*runtime).collFindOne},
	{Name: "aggregate", Receiver: ReceiverCollection, PipelineWrite: true, Summary: "Run an aggregation pipeline ($out/$merge writes data).", Options: []OptionSpec{
		{Name: "pipeline", Description: "Array of aggregation stage documents."},
		{Name: "allowDiskUse", Description: "Allow external sort/group disk use."},
		{Name: "maxTimeMS", Description: "Operation time limit."},
	}, collHandler: (*runtime).collAggregate},
	{Name: "countDocuments", Aliases: []string{"count"}, Receiver: ReceiverCollection, Summary: "Count matching documents.", Options: []OptionSpec{
		{Name: "filter", Description: "Query filter object."},
		{Name: "skip", Description: "Number of matching documents to skip."},
		{Name: "limit", Description: "Maximum number of documents to count."},
	}, collHandler: (*runtime).collCountDocuments},
	{Name: "estimatedDocumentCount", Receiver: ReceiverCollection, Summary: "Return the collection document count estimate.", collHandler: (*runtime).collEstimatedDocumentCount},
	{Name: "distinct", Receiver: ReceiverCollection, Summary: "Return distinct values of a field.", Options: []OptionSpec{
		{Name: "field", Description: "Field name."},
		{Name: "filter", Description: "Optional query filter."},
	}, collHandler: (*runtime).collDistinct},
	{Name: "insertOne", Receiver: ReceiverCollection, Write: true, Summary: "Insert one document.", collHandler: (*runtime).collInsertOne},
	{Name: "insertMany", Receiver: ReceiverCollection, Write: true, Summary: "Insert multiple documents.", Options: []OptionSpec{
		{Name: "ordered", Description: "Stop on first error when true (default true)."},
	}, collHandler: (*runtime).collInsertMany},
	{Name: "updateOne", Receiver: ReceiverCollection, Write: true, Summary: "Update the first matching document.", Options: updateOptions, collHandler: (*runtime).collUpdateOne},
	{Name: "updateMany", Receiver: ReceiverCollection, Write: true, Summary: "Update all matching documents.", Options: updateOptions, collHandler: (*runtime).collUpdateOne},
	{Name: "replaceOne", Receiver: ReceiverCollection, Write: true, Summary: "Replace the first matching document.", Options: updateOptions, collHandler: (*runtime).collUpdateOne},
	{Name: "deleteOne", Receiver: ReceiverCollection, Write: true, Summary: "Delete the first matching document.", Options: []OptionSpec{
		{Name: "collation", Description: "Collation document."},
		{Name: "hint", Description: "Index hint."},
	}, collHandler: (*runtime).collDeleteOne},
	{Name: "deleteMany", Receiver: ReceiverCollection, Write: true, Summary: "Delete all matching documents.", Options: []OptionSpec{
		{Name: "collation", Description: "Collation document."},
		{Name: "hint", Description: "Index hint."},
	}, collHandler: (*runtime).collDeleteOne},
	{Name: "findOneAndUpdate", Receiver: ReceiverCollection, Write: true, Summary: "Atomically update and return one document.", Options: findAndModifyOptions, collHandler: (*runtime).collFindOneAndUpdate},
	{Name: "findOneAndReplace", Receiver: ReceiverCollection, Write: true, Summary: "Atomically replace and return one document.", Options: findAndModifyOptions, collHandler: (*runtime).collFindOneAndUpdate},
	{Name: "findOneAndDelete", Receiver: ReceiverCollection, Write: true, Summary: "Atomically delete and return one document.", Options: findAndModifyOptions, collHandler: (*runtime).collFindOneAndUpdate},
	{Name: "createIndex", Receiver: ReceiverCollection, Write: true, Summary: "Create one index.", Options: indexOptions, collHandler: (*runtime).collCreateIndex},
	{Name: "createIndexes", Receiver: ReceiverCollection, Write: true, Summary: "Create multiple indexes in one operation.", Options: indexOptions, collHandler: (*runtime).collCreateIndexes},
	{Name: "dropIndex", Receiver: ReceiverCollection, Write: true, Summary: "Drop an index by name or key spec.", collHandler: (*runtime).collDropIndex},
	{Name: "dropIndexes", Receiver: ReceiverCollection, Write: true, Summary: "Drop one named index or all non-_id indexes.", collHandler: (*runtime).collDropIndexes},
	{Name: "drop", Receiver: ReceiverCollection, Write: true, Summary: "Drop the collection.", collHandler: (*runtime).collDrop},
	{Name: "renameCollection", Receiver: ReceiverCollection, Write: true, Summary: "Rename the collection.", Options: []OptionSpec{{Name: "dropTarget", Description: "Drop an existing target collection."}}, collHandler: (*runtime).collRenameCollection},
	{Name: "stats", Receiver: ReceiverCollection, Summary: "Return collection statistics.", collHandler: (*runtime).collStats},
	{Name: "indexes", Aliases: []string{"getIndexes"}, Receiver: ReceiverCollection, Summary: "List collection indexes.", collHandler: (*runtime).collIndexes},
	{Name: "bulkWrite", Receiver: ReceiverCollection, Write: true, Summary: "Execute ordered/unordered bulk write operations.", Options: []OptionSpec{
		{Name: "ordered", Description: "Stop on first write error when true (default true)."},
		{Name: "insertOne", Description: "Bulk operation with {document}."},
		{Name: "updateOne", Description: "Bulk operation with {filter, update, upsert?}."},
		{Name: "updateMany", Description: "Bulk operation with {filter, update, upsert?}."},
		{Name: "replaceOne", Description: "Bulk operation with {filter, replacement, upsert?}."},
		{Name: "deleteOne", Description: "Bulk operation with {filter}."},
		{Name: "deleteMany", Description: "Bulk operation with {filter}."},
	}, collHandler: (*runtime).collBulkWrite},

	// Cursor chain methods.
	{Name: "sort", Receiver: ReceiverCursor, Summary: "Sort cursor results.", Options: []OptionSpec{{Name: "sort", Description: "Sort key object."}}, cursorHandler: (*runtime).cursorSort},
	{Name: "projection", Receiver: ReceiverCursor, Summary: "Project cursor results.", Options: []OptionSpec{{Name: "projection", Description: "Projection object."}}, cursorHandler: (*runtime).cursorProjection},
	{Name: "skip", Receiver: ReceiverCursor, Summary: "Skip cursor documents.", Options: []OptionSpec{{Name: "skip", Description: "Non-negative document count."}}, cursorHandler: (*runtime).cursorSkip},
	{Name: "limit", Receiver: ReceiverCursor, Summary: "Limit cursor documents.", Options: []OptionSpec{{Name: "limit", Description: "Non-negative document count."}}, cursorHandler: (*runtime).cursorLimit},
	{Name: "batchSize", Receiver: ReceiverCursor, Summary: "Accepted for mongosh compatibility.", cursorHandler: (*runtime).cursorBatchSize},
	{Name: "hint", Receiver: ReceiverCursor, Summary: "Set an index hint on the cursor.", Options: []OptionSpec{{Name: "hint", Description: "Index name or key spec."}}, cursorHandler: (*runtime).cursorHint},
	{Name: "collation", Receiver: ReceiverCursor, Summary: "Set cursor collation.", Options: []OptionSpec{{Name: "collation", Description: "Collation document."}}, cursorHandler: (*runtime).cursorCollation},
	{Name: "maxTimeMS", Receiver: ReceiverCursor, Summary: "Set cursor maxTimeMS.", Options: []OptionSpec{{Name: "maxTimeMS", Description: "Milliseconds."}}, cursorHandler: (*runtime).cursorMaxTimeMS},
	{Name: "toArray", Receiver: ReceiverCursor, Summary: "Materialize cursor results as an array.", cursorHandler: (*runtime).cursorToArray},
	{Name: "pretty", Receiver: ReceiverCursor, Summary: "Accepted for mongosh compatibility.", cursorHandler: (*runtime).cursorPretty},
	{Name: "count", Receiver: ReceiverCursor, Summary: "Count documents in the cursor.", cursorHandler: (*runtime).cursorCount},
	{Name: "explain", Receiver: ReceiverCursor, Summary: "Explain the cursor query.", Options: []OptionSpec{{Name: "verbosity", Description: "Explain verbosity (default queryPlanner)."}}, cursorHandler: (*runtime).cursorExplain},
}

var (
	methodsByReceiver map[ReceiverKind]map[string]*methodSpec
	methodsByName     map[string][]*methodSpec
)

func init() {
	methodsByReceiver = map[ReceiverKind]map[string]*methodSpec{
		ReceiverDatabase:   {},
		ReceiverCollection: {},
		ReceiverCursor:     {},
	}
	methodsByName = map[string][]*methodSpec{}
	for i := range methodRegistry {
		spec := &methodRegistry[i]
		names := append([]string{spec.Name}, spec.Aliases...)
		for _, name := range names {
			methodsByReceiver[spec.Receiver][name] = spec
			methodsByName[name] = append(methodsByName[name], spec)
		}
	}
}

func lookupMethod(receiver ReceiverKind, name string) *methodSpec {
	return methodsByReceiver[receiver][name]
}

func isDatabaseMethod(name string) bool {
	return lookupMethod(ReceiverDatabase, name) != nil
}

// methodMightWrite reports whether a call to name can mutate data. Pipeline
// writes (aggregate $out/$merge) are conservatively treated as writes when the
// pipeline argument is dynamic; static pipelines are checked for those stages.
func methodMightWrite(name string, args []Expr) bool {
	for _, spec := range methodsByName[name] {
		if spec.Write {
			return true
		}
		if spec.PipelineWrite && aggregateNeedsWrite(args) {
			return true
		}
	}
	return false
}

func methodWritesByMetadata(name string) bool {
	for _, spec := range methodsByName[name] {
		if spec.Write {
			return true
		}
	}
	return false
}

func runtimePipelineWrites(args []any) bool {
	for _, arg := range args {
		if runtimeValueWrites(arg) {
			return true
		}
	}
	return false
}

func runtimeValueWrites(value any) bool {
	switch v := value.(type) {
	case bson.D:
		for _, elem := range v {
			if elem.Key == "$out" || elem.Key == "$merge" {
				return true
			}
			if runtimeValueWrites(elem.Value) {
				return true
			}
		}
	case bson.A:
		for _, item := range v {
			if runtimeValueWrites(item) {
				return true
			}
		}
	case bson.M:
		for key, item := range v {
			if key == "$out" || key == "$merge" {
				return true
			}
			if runtimeValueWrites(item) {
				return true
			}
		}
	case []any:
		for _, item := range v {
			if runtimeValueWrites(item) {
				return true
			}
		}
	case map[string]any:
		for key, item := range v {
			if key == "$out" || key == "$merge" {
				return true
			}
			if runtimeValueWrites(item) {
				return true
			}
		}
	case []bson.D:
		for _, item := range v {
			if runtimeValueWrites(item) {
				return true
			}
		}
	}
	return false
}

func (rt *runtime) callMethod(receiver any, method string, args []any) (any, error) {
	if err := rt.tick(); err != nil {
		return nil, err
	}
	if rt.runner.ReadOnly && (methodWritesByMetadata(method) || (method == "aggregate" && runtimePipelineWrites(args))) {
		return nil, errors.New("write operations are disabled in read-only mode")
	}
	switch target := receiver.(type) {
	case *mongo.Database:
		return rt.callDatabaseMethod(target, method, args)
	case *mongo.Collection:
		return rt.callCollectionMethod(target, method, args)
	case *cursorValue:
		return rt.callCursorMethod(target, method, args)
	case builtinObject:
		return rt.callBuiltinMethod(target.name, method, args)
	}
	return nil, fmt.Errorf("method %s() is not supported on %s", method, jsTypeOf(receiver))
}

func (rt *runtime) callDatabaseMethod(db *mongo.Database, method string, args []any) (any, error) {
	spec := lookupMethod(ReceiverDatabase, method)
	if spec == nil || spec.dbHandler == nil {
		return nil, fmt.Errorf("unsupported database method db.%s()", method)
	}
	return spec.dbHandler(rt, db, method, args)
}

func (rt *runtime) callCollectionMethod(coll *mongo.Collection, method string, args []any) (any, error) {
	spec := lookupMethod(ReceiverCollection, method)
	if spec == nil || spec.collHandler == nil {
		return nil, fmt.Errorf("unsupported collection method %s()", method)
	}
	return spec.collHandler(rt, coll, method, args)
}

func (rt *runtime) callCursorMethod(cursor *cursorValue, method string, args []any) (any, error) {
	spec := lookupMethod(ReceiverCursor, method)
	if spec == nil || spec.cursorHandler == nil {
		return nil, fmt.Errorf("unsupported cursor method %s()", method)
	}
	return spec.cursorHandler(rt, cursor, method, args)
}

// MethodDocs returns every registered method in deterministic order. The
// returned option slices are copies so callers cannot mutate the registry.
func MethodDocs() []MethodDoc {
	order := map[ReceiverKind]int{ReceiverDatabase: 0, ReceiverCollection: 1, ReceiverCursor: 2}
	specs := append([]methodSpec(nil), methodRegistry...)
	sort.SliceStable(specs, func(i, j int) bool {
		if specs[i].Receiver != specs[j].Receiver {
			return order[specs[i].Receiver] < order[specs[j].Receiver]
		}
		return specs[i].Name < specs[j].Name
	})
	docs := make([]MethodDoc, 0, len(specs))
	for _, spec := range specs {
		docs = append(docs, MethodDoc{
			Receiver: string(spec.Receiver),
			Name:     spec.Name,
			Aliases:  append([]string(nil), spec.Aliases...),
			Write:    spec.Write || spec.PipelineWrite,
			Summary:  spec.Summary,
			Options:  append([]OptionSpec(nil), spec.Options...),
		})
	}
	return docs
}

// Help renders the generated markdown reference from the method registry.
func Help() string {
	var b strings.Builder
	b.WriteString("# mongosh subset methods\n")
	section := ""
	for _, doc := range MethodDocs() {
		if doc.Receiver != section {
			section = doc.Receiver
			b.WriteString("\n## " + section + "\n")
		}
		b.WriteString("- `" + doc.Name + "`")
		if len(doc.Aliases) > 0 {
			b.WriteString(" (aliases: " + strings.Join(doc.Aliases, ", ") + ")")
		}
		if doc.Write {
			b.WriteString(" [write]")
		}
		b.WriteString(" — " + doc.Summary)
		if len(doc.Options) > 0 {
			names := make([]string, len(doc.Options))
			for i, opt := range doc.Options {
				names[i] = opt.Name
			}
			b.WriteString(" Options: " + strings.Join(names, ", ") + ".")
		}
		b.WriteString("\n")
	}
	return b.String()
}

// AgentHelp returns a compact single-line method list for LLM tool prompts.
func AgentHelp() string {
	grouped := map[string][]string{}
	for _, doc := range MethodDocs() {
		name := doc.Name
		if len(doc.Aliases) > 0 {
			name += " (" + strings.Join(doc.Aliases, "/") + ")"
		}
		grouped[doc.Receiver] = append(grouped[doc.Receiver], name)
	}
	return "db: " + strings.Join(grouped[string(ReceiverDatabase)], ", ") +
		"; collection: " + strings.Join(grouped[string(ReceiverCollection)], ", ") +
		"; cursor chains: " + strings.Join(grouped[string(ReceiverCursor)], ", ")
}
