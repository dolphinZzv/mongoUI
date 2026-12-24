package api

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
)

type apiCacheEntry struct {
	expires time.Time
	value   any
}

func cacheGet[T any](store map[string]apiCacheEntry, key string) (T, bool) {
	var zero T
	entry, ok := store[key]
	if !ok || entry.expires.Before(time.Now()) {
		return zero, false
	}
	value, ok := entry.value.(T)
	return value, ok
}

func cacheSet[T any](store map[string]apiCacheEntry, key string, value T, ttl time.Duration) {
	store[key] = apiCacheEntry{expires: time.Now().Add(ttl), value: value}
}

// invalidateCollectionCache clears schema/stats entries after a write so the
// next read reflects the mutation instead of waiting for the TTL.
func (a *API) invalidateCollectionCache(r *http.Request) {
	connectionID := chi.URLParam(r, "id")
	database := chi.URLParam(r, "db")
	collection := chi.URLParam(r, "col")
	if connectionID == "" || database == "" || collection == "" {
		return
	}
	key := connectionID + "::" + database + "::" + collection
	a.schemaCacheMu.Lock()
	delete(a.schemaCache, key)
	a.schemaCacheMu.Unlock()
	a.statsCacheMu.Lock()
	delete(a.statsCache, key)
	delete(a.statsCache, connectionID+"::"+database+"::__dbstats__")
	a.statsCacheMu.Unlock()
}
