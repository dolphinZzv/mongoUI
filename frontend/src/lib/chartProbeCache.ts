import { api } from "@/lib/api"
import type { MongoDocument } from "@/lib/types"

interface CacheEntry {
  at: number
  promise: Promise<MongoDocument[]>
}

const TTL_MS = 30_000
const MAX_ENTRIES = 80
const cache = new Map<string, CacheEntry>()

/**
 * Fetches a small sample used to infer chart field types. Multiple charts on
 * the same collection/filter share one in-flight request, and short-lived
 * caching avoids N duplicate probe queries on a dashboard.
 */
export function fetchChartProbe(
  connectionId: string,
  database: string,
  collection: string,
  filter: unknown,
): Promise<MongoDocument[]> {
  const key = JSON.stringify([connectionId, database, collection, filter ?? {}])
  const now = Date.now()
  const existing = cache.get(key)
  if (existing && now - existing.at < TTL_MS) {
    return existing.promise
  }
  const promise = api
    .find(connectionId, database, collection, { filter: filter ?? {}, limit: 50 })
    .then((res) => res.documents)
  cache.set(key, { at: now, promise })
  promise.catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key)
  })
  if (cache.size > MAX_ENTRIES) {
    for (const [entryKey, entry] of cache) {
      if (now - entry.at >= TTL_MS) cache.delete(entryKey)
    }
    while (cache.size > MAX_ENTRIES) {
      const oldest = cache.keys().next().value as string | undefined
      if (!oldest) break
      cache.delete(oldest)
    }
  }
  return promise
}

/** Test helper: clears the probe cache. */
export function clearChartProbeCache(): void {
  cache.clear()
}
