package mcp

// --- schema helpers ---------------------------------------------------------

func obj(props map[string]any, required ...string) map[string]any {
	m := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		m["required"] = required
	}
	return m
}

func strP(desc string) map[string]any  { return map[string]any{"type": "string", "description": desc} }
func numP(desc string) map[string]any  { return map[string]any{"type": "number", "description": desc} }
func boolP(desc string) map[string]any { return map[string]any{"type": "boolean", "description": desc} }
func objP(desc string) map[string]any  { return map[string]any{"type": "object", "description": desc} }
func arrP(desc string) map[string]any {
	return map[string]any{"type": "array", "description": desc, "items": map[string]any{"type": "object"}}
}

func connProp() map[string]any { return strP("Connection id from mongoui_list_connections") }

// --- tool registry ----------------------------------------------------------

var tools []tool

func init() {
	tools = []tool{
		{
			name:        "mongoui_list_connections",
			description: "List the saved MongoDB connection profiles (id, name, connected, readOnly). Call this first to get a connectionId.",
			inputSchema: obj(map[string]any{}),
			run:         toolListConnections,
		},
		{
			name:        "mongoui_connect",
			description: "Open a connection so data tools can run. Safe in read-only mode.",
			inputSchema: obj(map[string]any{"connectionId": connProp()}, "connectionId"),
			run:         toolConnect,
		},
		{
			name:        "mongoui_disconnect",
			description: "Close an open connection.",
			inputSchema: obj(map[string]any{"connectionId": connProp()}, "connectionId"),
			run:         toolDisconnect,
		},
		{
			name:        "mongoui_server_info",
			description: "Return MongoDB buildInfo for an open connection.",
			inputSchema: obj(map[string]any{"connectionId": connProp()}, "connectionId"),
			run:         toolServerInfo,
		},
		{
			name:        "mongoui_list_databases",
			description: "List databases on an open connection with their on-disk size.",
			inputSchema: obj(map[string]any{"connectionId": connProp()}, "connectionId"),
			run:         toolListDatabases,
		},
		{
			name:        "mongoui_list_collections",
			description: "List the collections of a database.",
			inputSchema: obj(map[string]any{"connectionId": connProp(), "database": strP("database name")}, "connectionId", "database"),
			run:         toolListCollections,
		},
		{
			name:        "mongoui_collection_stats",
			description: "Return collStats for a collection.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
			}, "connectionId", "database", "collection"),
			run: toolCollectionStats,
		},
		{
			name:        "mongoui_collection_schema",
			description: "Sample documents and summarise field coverage and BSON types.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
			}, "connectionId", "database", "collection"),
			run: toolCollectionSchema,
		},
		{
			name:        "mongoui_search",
			description: "Search across all collections in a database for a value (mode=value) or field name (mode=field). Returns per-collection match counts and sample documents.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"),
				"term":           strP("search term (at least 2 characters)"),
				"field":          strP("optional field path to restrict value search"),
				"mode":           strP(`"value" (default) or "field"`),
				"limit":          numP("sample documents per collection (default 3, max 20)"),
				"maxCollections": numP("max collections to scan (default 100, max 500)"),
			}, "connectionId", "database", "term"),
			run: toolSearch,
		},
		{
			name:        "mongoui_find",
			description: "Query documents. filter/sort/projection use MongoDB Extended JSON (e.g. {\"_id\":{\"$oid\":\"...\"}}).",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"filter": objP("query filter"), "sort": objP("sort spec"), "projection": objP("projection spec"),
				"skip": numP("documents to skip"), "limit": numP("max documents (default 50, max 1000)"),
				"includeTotal": boolP("count all matching documents (default true; set false for large collections)"),
			}, "connectionId", "database", "collection"),
			run: toolFind,
		},
		{
			name:        "mongoui_count",
			description: "Count documents matching a filter. Uses estimatedDocumentCount when the filter is empty.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"filter": objP("query filter (optional)"),
			}, "connectionId", "database", "collection"),
			run: toolCount,
		},
		{
			name:        "mongoui_database_stats",
			description: "Return dbStats for a database (collections, objects, dataSize, storageSize, indexes).",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"),
			}, "connectionId", "database"),
			run: toolDatabaseStats,
		},
		{
			name:        "mongoui_aggregate",
			description: "Run an aggregation pipeline (array of stage objects).",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"pipeline": arrP("array of pipeline stages"), "limit": numP("optional result cap"),
				"propose": boolP("preview and queue a $out/$merge aggregation for admin approval"),
			}, "connectionId", "database", "collection", "pipeline"),
			run: toolAggregate,
		},
		{
			name:        "mongoui_sql",
			description: "Run a SQL SELECT (translated to MongoDB). FROM names the collection. Supports WHERE/IN/LIKE, ORDER BY, LIMIT, GROUP BY, HAVING, DISTINCT and COUNT/SUM/AVG/MIN/MAX.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"),
				"query": strP("SQL SELECT statement"), "limit": numP("optional result cap"),
			}, "connectionId", "database", "query"),
			run: toolSQL,
		},
		{
			name:        "mongoui_list_indexes",
			description: "List indexes on a collection.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
			}, "connectionId", "database", "collection"),
			run: toolListIndexes,
		},
		{
			name:        "mongoui_insert",
			description: "Insert one or more documents (Extended JSON array).",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"documents": arrP("documents to insert"),
				"propose":   boolP("preview and queue for admin approval instead of writing immediately"),
			}, "connectionId", "database", "collection", "documents"),
			group: writeGroup,
			run:   toolInsert,
		},
		{
			name:        "mongoui_update",
			description: "Update documents. An update with $ operators updates in place, otherwise it replaces whole documents. many=true updates every match.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"filter": objP("which documents to update"), "update": objP("update document or replacement"),
				"many": boolP("update all matches (default first match)"), "upsert": boolP("insert when nothing matches"),
				"propose": boolP("preview and queue for admin approval instead of writing immediately"),
			}, "connectionId", "database", "collection", "filter", "update"),
			group: writeGroup,
			run:   toolUpdate,
		},
		{
			name:        "mongoui_delete",
			description: "Delete documents matching a filter. many=true deletes every match.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"filter": objP("which documents to delete"), "many": boolP("delete all matches"),
				"propose": boolP("preview and queue for admin approval instead of writing immediately"),
			}, "connectionId", "database", "collection", "filter"),
			group: writeGroup,
			run:   toolDelete,
		},
		{
			name:        "mongoui_submit_feedback",
			description: "Submit a bug report or feature request as a GitHub issue on the MongoUI repository. This ALWAYS creates a pending proposal that an administrator must review and apply before the issue is posted.",
			inputSchema: obj(map[string]any{
				"title": strP("short issue title (max 160 characters)"),
				"body":  strP("issue description with expected behavior and reproduction details (max 8000 characters)"),
			}, "title", "body"),
			group: writeGroup,
			run:   toolSubmitFeedback,
		},
		{
			name:        "mongoui_list_proposals",
			description: "List queued write proposals (previews) awaiting approval or recently applied.",
			inputSchema: obj(map[string]any{"status": strP("optional status filter")}),
			group:       writeGroup,
			run:         toolListProposals,
		},
		{
			name:        "mongoui_apply_proposal",
			description: "Apply an approved write proposal. Pending proposals cannot be applied until an administrator approves them.",
			inputSchema: obj(map[string]any{"proposalId": strP("proposal id from a propose=true call")}, "proposalId"),
			group:       writeGroup,
			run:         toolApplyProposal,
		},
		{
			name:        "mongoui_rollback_proposal",
			description: "Restore documents from an applied update/delete proposal when a rollback snapshot is available.",
			inputSchema: obj(map[string]any{"proposalId": strP("applied proposal id")}, "proposalId"),
			group:       writeGroup,
			run:         toolRollbackProposal,
		},
		{
			name:        "mongoui_create_collection",
			description: "Create a collection (optionally capped).",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"capped": boolP("create a capped collection"), "size": numP("capped size in bytes"), "max": numP("max documents"),
				"propose": boolP("preview and queue for admin approval instead of creating immediately"),
			}, "connectionId", "database", "collection"),
			group: writeGroup,
			run:   toolCreateCollection,
		},
		{
			name:        "mongoui_drop_collection",
			description: "Drop a collection.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"propose": boolP("preview and queue for admin approval instead of dropping immediately"),
			}, "connectionId", "database", "collection"),
			group: writeGroup,
			run:   toolDropCollection,
		},
		{
			name:        "mongoui_drop_database",
			description: "Drop a database.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"),
				"propose": boolP("preview and queue for admin approval instead of dropping immediately"),
			}, "connectionId", "database"),
			group: writeGroup,
			run:   toolDropDatabase,
		},
		{
			name:        "mongoui_create_index",
			description: "Create an index from a key spec, e.g. {\"email\":1} with optional options (unique, sparse, name, expireAfterSeconds).",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"keys": objP("index key spec"), "options": objP("index options"),
				"propose": boolP("preview and queue for admin approval instead of creating immediately"),
			}, "connectionId", "database", "collection", "keys"),
			group: writeGroup,
			run:   toolCreateIndex,
		},
		{
			name:        "mongoui_drop_index",
			description: "Drop an index by name.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"name":    strP("index name"),
				"propose": boolP("preview and queue for admin approval instead of dropping immediately"),
			}, "connectionId", "database", "collection", "name"),
			group: writeGroup,
			run:   toolDropIndex,
		},
		{
			name:        "mongoui_copy_collection",
			description: "Copy documents from one collection to another database, collection or connection. Write operations create an approval proposal; optional fieldMap/excludeFields transform documents and copyIndexes recreates indexes.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("source database name"), "collection": strP("source collection name"),
				"targetConnectionId": strP("optional target connection id (defaults to source connection)"),
				"targetDatabase":     strP("target database name"),
				"targetCollection":   strP("target collection name"),
				"filter":             objP("optional source filter"),
				"dropTarget":         boolP("drop the target collection before copying"),
				"copyIndexes":        boolP("recreate source indexes on the target"),
				"fieldMap":           objP("optional top-level field renames"),
				"excludeFields":      map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "optional top-level fields to drop"},
				"propose":            boolP("preview and queue for admin approval instead of copying immediately"),
			}, "connectionId", "database", "collection", "targetDatabase", "targetCollection"),
			group: writeGroup,
			run:   toolCopyCollection,
		},
		{
			name:        "mongoui_read_memory",
			description: "Read the persistent AI memory.md notes (project conventions, user preferences, useful context). Always check this before answering questions that may depend on long-term preferences.",
			inputSchema: obj(map[string]any{}),
			run:         toolReadMemory,
		},
		{
			name:        "mongoui_update_memory",
			description: "Propose an update to the persistent AI memory.md file. Pass content to replace the file or append to add a note. This ALWAYS creates a pending proposal that an administrator must approve before the memory changes.",
			inputSchema: obj(map[string]any{
				"content": strP("replacement memory.md content"),
				"append":  strP("text to append as a new line to the existing memory"),
			}),
			group: writeGroup,
			run:   toolUpdateMemory,
		},
		{
			name:        "mongoui_explain",
			description: "Return the execution plan (explain) for a find query or an aggregation pipeline. Use verbosity=executionStats to see examined/returned counts.",
			inputSchema: obj(map[string]any{
				"connectionId": connProp(), "database": strP("database name"), "collection": strP("collection name"),
				"type":       strP(`"find" (default) or "aggregate"`),
				"filter":     objP("query filter (find)"),
				"sort":       objP("sort spec (find)"),
				"projection": objP("projection spec (find)"),
				"pipeline":   arrP("aggregation pipeline (aggregate)"),
				"limit":      numP("limit"),
				"verbosity":  strP("queryPlanner (default), executionStats or allPlansExecution"),
			}, "connectionId", "database", "collection"),
			run: toolExplain,
		},
	}
}
