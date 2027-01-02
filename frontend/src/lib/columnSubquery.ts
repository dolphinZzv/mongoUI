import { api } from "@/lib/api"
import type { ColumnSubqueryConfig } from "@/lib/columnPrefs"
import type { FindRequest, MongoDocument } from "@/lib/types"

export const SUBQUERY_CACHE_TTL = 30_000
const CACHE_LIMIT = 100

export interface SubqueryPage {
  documents: MongoDocument[]
  total: number
}

interface CacheEntry {
  at: number
  page: SubqueryPage
}

const cache = new Map<string, CacheEntry>()
interface TotalEntry {
  at: number
  total: number
}
const totalCache = new Map<string, TotalEntry>()

export function subqueryFilter(
  config: ColumnSubqueryConfig,
  value: unknown,
  extra?: Record<string, unknown> | null,
): Record<string, unknown> {
  const base = { [config.field]: value }
  if (!extra || Object.keys(extra).length === 0) return base
  return { $and: [base, extra] }
}

/** Parse the popover's secondary MQL filter; empty input clears it. */
export function parseSubqueryFilter(text: string): {
  filter: Record<string, unknown> | null
  invalid: boolean
} {
  const trimmed = text.trim()
  if (!trimmed) return { filter: null, invalid: false }
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { filter: null, invalid: true }
    }
    return { filter: parsed as Record<string, unknown>, invalid: false }
  } catch {
    return { filter: null, invalid: true }
  }
}

export function subqueryKey(
  connectionId: string,
  database: string,
  config: ColumnSubqueryConfig,
  value: unknown,
  page = 0,
  filter: Record<string, unknown> | null = null,
): string {
  return JSON.stringify([
    connectionId,
    config.database || database,
    config.collection,
    config.field,
    config.limit,
    value,
    page,
    filter,
  ])
}

export function clearSubqueryCache(): void {
  cache.clear()
  totalCache.clear()
}

export interface QuerySubqueryOptions {
  page?: number
  filter?: Record<string, unknown> | null
  signal?: AbortSignal
  now?: number
  fresh?: boolean
}

/** Read-only hover lookup with pagination, secondary filter and a small TTL cache. */
export async function querySubquery(
  connectionId: string,
  database: string,
  config: ColumnSubqueryConfig,
  value: unknown,
  options: QuerySubqueryOptions = {},
): Promise<SubqueryPage> {
  if (value === undefined) return { documents: [], total: 0 }
  const page = Math.max(0, Math.floor(options.page ?? 0))
  const filter = options.filter && Object.keys(options.filter).length > 0 ? options.filter : null
  const targetDatabase = config.database || database
  const key = subqueryKey(connectionId, database, config, value, page, filter)
  const now = options.now ?? Date.now()
  if (!options.fresh) {
    const hit = cache.get(key)
    if (hit && now - hit.at < SUBQUERY_CACHE_TTL) return hit.page
  }
  const totalKey = JSON.stringify([
    connectionId,
    targetDatabase,
    config.collection,
    config.field,
    value,
    filter,
  ])
  const cachedTotal = options.fresh ? undefined : totalCache.get(totalKey)
  const knownTotal =
    cachedTotal && now - cachedTotal.at < SUBQUERY_CACHE_TTL ? cachedTotal : null
  const req: FindRequest = {
    filter: subqueryFilter(config, value, filter),
    skip: page * config.limit,
    limit: config.limit,
    includeTotal: knownTotal === null,
  }
  const result = await api.find(
    connectionId,
    targetDatabase,
    config.collection,
    req,
    options.signal,
  )
  const documents = Array.isArray(result.documents) ? result.documents : []
  const skip = page * config.limit
  const total =
    knownTotal !== null
      ? Math.max(knownTotal.total, skip + documents.length)
      : typeof result.total === "number" && Number.isFinite(result.total)
        ? Math.max(result.total, skip + documents.length)
        : skip + documents.length
  const next = { documents, total }
  if (!options.signal?.aborted) {
    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, { at: now, page: next })
    if (knownTotal === null) {
      if (totalCache.size >= CACHE_LIMIT) {
        const oldest = totalCache.keys().next().value
        if (oldest !== undefined) totalCache.delete(oldest)
      }
      totalCache.set(totalKey, { at: now, total })
    }
  }
  return next
}
