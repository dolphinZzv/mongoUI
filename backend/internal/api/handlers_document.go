package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	defaultLimit = 50
	maxLimit     = 1000
)

type insertRequest struct {
	Documents []json.RawMessage `json:"documents"`
}

func (a *API) insertDocuments(w http.ResponseWriter, r *http.Request) {
	if !a.requireWrite(w, r) {
		return
	}
	coll, err := a.dbCollection(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}
	var req insertRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	if len(req.Documents) == 0 {
		badRequest(w, errors.New("no documents provided"))
		return
	}

	docs := make([]any, 0, len(req.Documents))
	for i, rawDoc := range req.Documents {
		d, err := parseExtJSOND(string(rawDoc))
		if err != nil {
			badRequest(w, err)
			return
		}
		if len(d) == 0 {
			badRequest(w, errors.New("document cannot be empty (index "+strconv.Itoa(i)+")"))
			return
		}
		docs = append(docs, d)
	}

	ctx, cancel := withTimeout(r)
	defer cancel()

	var ids []any
	if len(docs) == 1 {
		res, err := coll.InsertOne(ctx, docs[0])
		if err != nil {
			a.dbErr(w, err)
			return
		}
		ids = append(ids, res.InsertedID)
	} else {
		res, err := coll.InsertMany(ctx, docs, options.InsertMany().SetOrdered(true))
		if err != nil {
			a.dbErr(w, err)
			return
		}
		ids = append(ids, res.InsertedIDs...)
	}

	raw, err := toExtJSON(ids)
	if err != nil {
		serverError(w, err)
		return
	}
	a.invalidateCollectionCache(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{"insertedCount": len(ids), "insertedIds": raw},
	})
}

type updateRequest struct {
	Filter json.RawMessage `json:"filter"`
	Update json.RawMessage `json:"update"`
	Many   bool            `json:"many"`
	Upsert bool            `json:"upsert"`
}

func (a *API) updateDocuments(w http.ResponseWriter, r *http.Request) {
	if !a.requireWrite(w, r) {
		return
	}
	coll, err := a.dbCollection(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}
	var req updateRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	filter, err := parseExtJSOND(string(req.Filter))
	if err != nil {
		badRequest(w, err)
		return
	}
	update, err := parseExtJSOND(string(req.Update))
	if err != nil {
		badRequest(w, err)
		return
	}
	if len(update) == 0 {
		badRequest(w, errors.New("update document cannot be empty"))
		return
	}

	ctx, cancel := withTimeout(r)
	defer cancel()

	// A document without update operators is treated as a full replacement.
	if !hasUpdateOperator(update) {
		res, err := coll.ReplaceOne(ctx, filter, update, options.Replace().SetUpsert(req.Upsert))
		if err != nil {
			a.dbErr(w, err)
			return
		}
		payload := map[string]any{
			"matchedCount":  res.MatchedCount,
			"modifiedCount": res.ModifiedCount,
			"upsertedCount": res.UpsertedCount,
		}
		if res.UpsertedID != nil {
			if raw, err := toExtJSON(res.UpsertedID); err == nil {
				payload["upsertedId"] = raw
			}
		}
		a.invalidateCollectionCache(r)
		ok(w, payload)
		return
	}

	opts := options.Update().SetUpsert(req.Upsert)
	var res *mongo.UpdateResult
	if req.Many {
		res, err = coll.UpdateMany(ctx, filter, update, opts)
	} else {
		res, err = coll.UpdateOne(ctx, filter, update, opts)
	}
	if err != nil {
		a.dbErr(w, err)
		return
	}

	payload := map[string]any{
		"matchedCount":  res.MatchedCount,
		"modifiedCount": res.ModifiedCount,
		"upsertedCount": res.UpsertedCount,
	}
	if res.UpsertedID != nil {
		if raw, err := toExtJSON(res.UpsertedID); err == nil {
			payload["upsertedId"] = raw
		}
	}
	ok(w, payload)
}

type deleteRequest struct {
	Filter json.RawMessage `json:"filter"`
	Many   bool            `json:"many"`
}

func (a *API) deleteDocuments(w http.ResponseWriter, r *http.Request) {
	if !a.requireWrite(w, r) {
		return
	}
	coll, err := a.dbCollection(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}
	var req deleteRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	filter, err := parseExtJSOND(string(req.Filter))
	if err != nil {
		badRequest(w, err)
		return
	}

	ctx, cancel := withTimeout(r)
	defer cancel()

	var res *mongo.DeleteResult
	if req.Many {
		res, err = coll.DeleteMany(ctx, filter)
	} else {
		res, err = coll.DeleteOne(ctx, filter)
	}
	if err != nil {
		a.dbErr(w, err)
		return
	}
	a.invalidateCollectionCache(r)
	ok(w, map[string]any{"deletedCount": res.DeletedCount})
}

// aggregateWrites reports whether a pipeline terminates in a write stage.
func aggregateWrites(stages []bson.D) bool {
	for _, stage := range stages {
		for _, e := range stage {
			if e.Key == "$out" || e.Key == "$merge" {
				return true
			}
		}
	}
	return false
}

type aggregateRequest struct {
	Pipeline json.RawMessage `json:"pipeline"`
	Limit    int64           `json:"limit"`
	Skip     int64           `json:"skip"`
}

func (a *API) aggregate(w http.ResponseWriter, r *http.Request) {
	var req aggregateRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}

	stages := []bson.D{}
	if s := strings.TrimSpace(string(req.Pipeline)); s != "" && s != "null" {
		if err := bson.UnmarshalExtJSON([]byte(s), false, &stages); err != nil {
			badRequest(w, errors.New("invalid pipeline: "+err.Error()))
			return
		}
	}

	// $out/$merge write into a collection. Enforce the same account and
	// per-connection write roles as every other write endpoint instead of only
	// looking at the connection's global read-only flag.
	terminal := aggregateWrites(stages)
	if terminal && !a.requireWrite(w, r) {
		return
	}

	coll, err := a.dbCollection(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}

	limit := req.Limit
	if limit <= 0 {
		limit = maxLimit
	}
	if limit > maxLimit {
		limit = maxLimit
	}
	skip := req.Skip
	if skip < 0 {
		skip = 0
	}
	pipeline := mongo.Pipeline(stages)
	if !terminal {
		// Fetch one extra row so the UI can tell whether another page exists.
		if skip > 0 {
			pipeline = append(pipeline, bson.D{{Key: "$skip", Value: skip}})
		}
		pipeline = append(pipeline, bson.D{{Key: "$limit", Value: limit + 1}})
	}

	ctx, cancel := withTimeout(r)
	defer cancel()

	start := time.Now()
	cursor, err := coll.Aggregate(ctx, pipeline)
	if err != nil {
		a.dbErr(w, err)
		return
	}
	defer cursor.Close(ctx)

	docs := []bson.D{}
	if err := cursor.All(ctx, &docs); err != nil {
		a.dbErr(w, err)
		return
	}
	hasMore := int64(len(docs)) > limit
	if hasMore {
		docs = docs[:limit]
	}
	durationMs := float64(time.Since(start).Microseconds()) / 1000
	raw, err := toExtJSON(docs)
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"documents":  raw,
			"count":      len(docs),
			"skip":       skip,
			"limit":      limit,
			"hasMore":    hasMore,
			"durationMs": durationMs,
		},
	})
}

type fieldStat struct {
	Name  string         `json:"name"`
	Count int            `json:"count"`
	Types map[string]int `json:"types"`
}

const (
	schemaMaxFields = 500
	schemaMaxDepth  = 6
)

// collectFieldStats walks sampled documents recursively and records dotted
// paths for nested subdocuments (including documents inside arrays). Each path
// is counted at most once per sampled document so coverage stays meaningful.
func collectFieldStats(docs []bson.Raw) map[string]*fieldStat {
	stats := map[string]*fieldStat{}
	for _, doc := range docs {
		seen := map[string]bool{}
		collectDocumentFieldStats(doc, "", stats, seen, 0)
	}
	return stats
}

func collectDocumentFieldStats(
	doc bson.Raw,
	prefix string,
	stats map[string]*fieldStat,
	seen map[string]bool,
	depth int,
) {
	if depth > schemaMaxDepth {
		return
	}
	elems, err := doc.Elements()
	if err != nil {
		return
	}
	for _, e := range elems {
		key := e.Key()
		if key == "" {
			continue
		}
		name := key
		if prefix != "" {
			name = prefix + "." + key
		}
		recordFieldStat(name, e.Value().Type.String(), stats, seen)
		if depth < schemaMaxDepth {
			collectNestedFieldStats(e.Value(), name, stats, seen, depth+1)
		}
	}
}

func collectNestedFieldStats(
	value bson.RawValue,
	prefix string,
	stats map[string]*fieldStat,
	seen map[string]bool,
	depth int,
) {
	if depth > schemaMaxDepth {
		return
	}
	if nested, ok := value.DocumentOK(); ok {
		collectDocumentFieldStats(nested, prefix, stats, seen, depth)
		return
	}
	arr, ok := value.ArrayOK()
	if !ok {
		return
	}
	elems, err := arr.Elements()
	if err != nil {
		return
	}
	for _, elem := range elems {
		if nested, ok := elem.Value().DocumentOK(); ok {
			collectDocumentFieldStats(nested, prefix, stats, seen, depth)
		} else if _, ok := elem.Value().ArrayOK(); ok {
			collectNestedFieldStats(elem.Value(), prefix, stats, seen, depth)
		}
	}
}

func recordFieldStat(
	name string,
	typ string,
	stats map[string]*fieldStat,
	seen map[string]bool,
) {
	st, ok := stats[name]
	if !ok {
		if len(stats) >= schemaMaxFields {
			return
		}
		st = &fieldStat{Name: name, Types: map[string]int{}}
		stats[name] = st
	}
	if seen[name] {
		return
	}
	seen[name] = true
	st.Count++
	st.Types[typ]++
}

// collectionSchema samples documents and summarises top-level and nested field
// types using dotted paths for subdocuments.
func (a *API) collectionSchema(w http.ResponseWriter, r *http.Request) {
	collectionID := chi.URLParam(r, "id")
	cacheKey := collectionID + "::" + chi.URLParam(r, "db") + "::" + chi.URLParam(r, "col")
	if r.URL.Query().Get("fresh") != "1" {
		a.schemaCacheMu.Lock()
		if cached, found := cacheGet[map[string]any](a.schemaCache, cacheKey); found {
			a.schemaCacheMu.Unlock()
			ok(w, cached)
			return
		}
		a.schemaCacheMu.Unlock()
	}
	coll, err := a.dbCollection(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}
	ctx, cancel := withTimeout(r)
	defer cancel()

	cursor, err := coll.Find(ctx, bson.D{}, options.Find().SetLimit(200))
	if err != nil {
		a.dbErr(w, err)
		return
	}
	defer cursor.Close(ctx)

	var docs []bson.Raw
	if err := cursor.All(ctx, &docs); err != nil {
		a.dbErr(w, err)
		return
	}

	stats := collectFieldStats(docs)

	fields := make([]*fieldStat, 0, len(stats))
	for _, st := range stats {
		fields = append(fields, st)
	}
	sort.Slice(fields, func(i, j int) bool {
		if fields[i].Count != fields[j].Count {
			return fields[i].Count > fields[j].Count
		}
		return fields[i].Name < fields[j].Name
	})

	result := map[string]any{
		"sampled": len(docs),
		"fields":  fields,
	}
	a.schemaCacheMu.Lock()
	cacheSet(a.schemaCache, cacheKey, result, 20*time.Second)
	a.schemaCacheMu.Unlock()
	ok(w, result)
}

func hasUpdateOperator(update bson.D) bool {
	for _, e := range update {
		if strings.HasPrefix(e.Key, "$") {
			return true
		}
	}
	return false
}
