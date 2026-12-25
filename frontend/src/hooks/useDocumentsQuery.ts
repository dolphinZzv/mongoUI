import * as React from "react"
import { toast } from "sonner"

import { api, isAbortError } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { appliedQueryKey, docsQuerySignature, normalizedJSON } from "@/lib/docsQuery"
import { createQueryCache } from "@/lib/queryCache"
import { DOCS_QUERY_DEFAULTS, type ChartShareState, type DocsQueryState } from "@/lib/router"
import type { FindResult } from "@/lib/types"
import { jsonObjectError } from "@/lib/jsonText"
import { readDefaultPageSize } from "@/lib/displayPrefs"
import { markOnboardingStep } from "@/lib/onboarding"

export interface DocumentsQueryOptions {
  connectionId: string
  database: string
  collection: string
  /** Query/pagination restored from the URL, if present. */
  initialDocs?: DocsQueryState
  /** Persist the current query/pagination so a refresh restores it. */
  onDocsChange?: (docs: DocsQueryState) => void
  /** Open chart state mirrored into the URL. */
  chart?: ChartShareState
  /** Apply a chart state coming from the URL (back/forward or a shared link). */
  onChartFromURL?: (chart: ChartShareState | undefined) => void
  /** Pinned columns mirrored into the URL. */
  pinned: string[]
  /** Pinned columns to apply when the URL carries its own list. */
  readPinned: () => string[]
  onPinnedFromURL: (pinned: string[]) => void
  pushRecent: (filter: string) => void
  /** Called before a query starts, e.g. to close an inline cell editor. */
  onBeforeLoad?: () => void
  /** Called after a successful query, e.g. to clear the row selection. */
  onLoaded?: () => void
}

const documentsPageCache = createQueryCache<FindResult>(20_000, 60)
const documentsPageInflight = new Map<string, Promise<FindResult>>()

function documentsCacheKey(
  connectionId: string,
  database: string,
  collection: string,
  filter: string,
  sort: string,
  projection: string,
  skip: number,
  limit: number,
  after?: unknown,
  before?: unknown,
) {
  return JSON.stringify([
    connectionId,
    database,
    collection,
    filter,
    sort,
    projection,
    skip,
    limit,
    after ?? null,
    before ?? null,
  ])
}

export interface DocumentsQuery {
  filter: string
  setFilter: React.Dispatch<React.SetStateAction<string>>
  sort: string
  setSort: React.Dispatch<React.SetStateAction<string>>
  projection: string
  setProjection: React.Dispatch<React.SetStateAction<string>>
  limit: number
  setLimit: React.Dispatch<React.SetStateAction<number>>
  skip: number
  result: FindResult | null
  setResult: React.Dispatch<React.SetStateAction<FindResult | null>>
  documents: FindResult["documents"]
  total: number
  loading: boolean
  error: string | null
  page: number
  pages: number
  filterActive: boolean
  sortActive: boolean
  projectionActive: boolean
  queryError: string | null
  queryDirty: boolean
  load: (opts?: {
    skip?: number
    limit?: number
    filter?: string
    sort?: string
    projection?: string
    includeTotal?: boolean
    after?: unknown
    before?: unknown
  }) => Promise<FindResult | null>
  cancelLoad: () => void
  /** Warm the next page while the cursor hovers/focuses the next button. */
  prefetchNext: () => void
  clearFilter: () => void
  clearSort: () => void
  clearProjection: () => void
  /** Pretty-print the applied sort and projection (the filter draft is handled by the toolbar). */
  formatSortProjection: () => void
}

/**
 * Owns the documents query: filter/sort/projection/pagination state, request
 * cancellation, URL mirroring and the derived validation/active flags.
 */
export function useDocumentsQuery({
  connectionId,
  database,
  collection,
  initialDocs,
  onDocsChange,
  chart,
  onChartFromURL,
  pinned,
  readPinned,
  onPinnedFromURL,
  pushRecent,
  onBeforeLoad,
  onLoaded,
}: DocumentsQueryOptions): DocumentsQuery {
  const { t } = useI18n()
  const [filter, setFilter] = React.useState(initialDocs?.filter ?? DOCS_QUERY_DEFAULTS.filter)
  const [sort, setSort] = React.useState(initialDocs?.sort ?? DOCS_QUERY_DEFAULTS.sort)
  const [projection, setProjection] = React.useState(
    initialDocs?.projection ?? DOCS_QUERY_DEFAULTS.projection,
  )
  const [limit, setLimit] = React.useState(initialDocs?.limit ?? readDefaultPageSize())
  const [skip, setSkip] = React.useState(initialDocs?.skip ?? DOCS_QUERY_DEFAULTS.skip)
  const [appliedQuery, setAppliedQuery] = React.useState(() =>
    appliedQueryKey(filter, sort, projection),
  )
  const [result, setResult] = React.useState<FindResult | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const abortRef = React.useRef<AbortController | null>(null)
  const requestSeqRef = React.useRef(0)
  // The last total is still valid for the same filter/sort/projection, so page
  // navigation does not need to pay for another countDocuments on every request.
  const totalRef = React.useRef<{ key: string; total: number } | null>(null)

  const load = React.useCallback(
    async (opts?: {
      skip?: number
      limit?: number
      filter?: string
      sort?: string
      projection?: string
      includeTotal?: boolean
      after?: unknown
      before?: unknown
    }) => {
      const filterText = opts?.filter ?? filter
      const sortText = opts?.sort ?? sort
      const projectionText = opts?.projection ?? projection
      const nextSkip = opts?.skip ?? skip
      const nextLimit = opts?.limit ?? limit
      const queryKey = appliedQueryKey(filterText, sortText, projectionText)
      const includeTotal =
        opts?.includeTotal ??
        (opts === undefined || nextSkip === 0 || totalRef.current?.key !== queryKey)

      const cacheKey = documentsCacheKey(
        connectionId,
        database,
        collection,
        filterText,
        sortText,
        projectionText,
        nextSkip,
        nextLimit,
        opts?.after,
        opts?.before,
      )

      let filterObj: unknown
      let sortObj: unknown
      let projectionObj: unknown
      try {
        filterObj = JSON.parse(filterText.trim() || "{}")
        sortObj = sortText.trim() ? JSON.parse(sortText) : undefined
        projectionObj = projectionText.trim() ? JSON.parse(projectionText) : undefined
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("docs.invalidJson"))
        return null
      }

      const cachedPreview = documentsPageCache.peek(cacheKey)
      if (cachedPreview) {
        setResult(cachedPreview)
        setAppliedQuery(queryKey)
        setSkip(cachedPreview.skip)
      }
      setLoading(true)
      setError(null)
      onBeforeLoad?.()
      // Cancel any request still in flight so a slow earlier query cannot
      // overwrite the results of a newer one.
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const seq = ++requestSeqRef.current
      try {
        const pending = documentsPageInflight.get(cacheKey)
        const res = pending
          ? await pending
          : await api.find(
              connectionId,
              database,
              collection,
              {
                filter: filterObj,
                sort: sortObj,
                projection: projectionObj,
                skip: nextSkip,
                limit: nextLimit,
                includeTotal,
                after: opts?.after,
                before: opts?.before,
              },
              controller.signal,
            )
        if (controller.signal.aborted || seq !== requestSeqRef.current) return null
        let total = res.total
        if (typeof total === "number") {
          totalRef.current = { key: queryKey, total }
        } else if (totalRef.current?.key === queryKey) {
          total = totalRef.current.total
        }
        const nextResult = total === undefined ? res : { ...res, total }
        documentsPageCache.set(cacheKey, {
          ...nextResult,
          total:
            nextResult.total ??
            (totalRef.current?.key === queryKey ? totalRef.current.total : undefined),
        })
        setResult(nextResult)
        setAppliedQuery(queryKey)
        setSkip(res.skip)
        markOnboardingStep("query")
        onLoaded?.()
        if (nextSkip === 0 && filterText.trim() && filterText.trim() !== "{}") {
          pushRecent(filterText.trim())
        }
        return nextResult
      } catch (err) {
        if (isAbortError(err) || seq !== requestSeqRef.current) return null
        setError(err instanceof Error ? err.message : t("docs.queryFailed"))
        return null
      } finally {
        if (seq === requestSeqRef.current) setLoading(false)
      }
    },
    [
      connectionId,
      database,
      collection,
      filter,
      sort,
      projection,
      skip,
      limit,
      onBeforeLoad,
      onLoaded,
      pushRecent,
      t,
    ],
  )

  // The view is remounted per collection (see the `key` in CollectionView), so
  // a plain load on mount is enough; the query comes from the URL.
  React.useEffect(() => {
    void load({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, database, collection])

  // Abort any in-flight request when the tab unmounts.
  React.useEffect(() => () => abortRef.current?.abort(), [])

  const prefetchNext = React.useCallback(() => {
    if (loading || !result?.hasMore) return
    const nextSkip = skip + limit
    const cacheKey = documentsCacheKey(
      connectionId,
      database,
      collection,
      filter,
      sort,
      projection,
      nextSkip,
      limit,
      result.nextCursor,
      undefined,
    )
    if (documentsPageCache.peek(cacheKey)) return
    let filterObj: unknown
    let sortObj: unknown
    let projectionObj: unknown
    try {
      filterObj = JSON.parse(filter.trim() || "{}")
      sortObj = sort.trim() ? JSON.parse(sort) : undefined
      projectionObj = projection.trim() ? JSON.parse(projection) : undefined
    } catch {
      return
    }
    if (documentsPageInflight.has(cacheKey)) return
    const pending = api
      .find(
        connectionId,
        database,
        collection,
        {
          filter: filterObj,
          sort: sortObj,
          projection: projectionObj,
          skip: nextSkip,
          limit,
          includeTotal: false,
          after: result.nextCursor,
        },
        undefined,
      )
      .then((res) => {
        const nextResult = { ...res, total: res.total ?? result.total }
        documentsPageCache.set(cacheKey, nextResult)
        return nextResult
      })
      .finally(() => {
        documentsPageInflight.delete(cacheKey)
      })
    documentsPageInflight.set(cacheKey, pending)
    void pending.catch(() => undefined)
  }, [loading, result, skip, limit, connectionId, database, collection, filter, sort, projection])

  const cancelLoad = React.useCallback(() => {
    abortRef.current?.abort()
    requestSeqRef.current += 1
    setLoading(false)
    toast.info(t("docs.cancelled"))
  }, [t])

  const filterActive = Boolean(filter.trim() && filter.trim() !== "{}")
  const sortActive =
    Boolean(sort.trim()) && normalizedJSON(sort) !== normalizedJSON(DOCS_QUERY_DEFAULTS.sort)
  const projectionActive = Boolean(projection.trim()) && normalizedJSON(projection) !== "{}"
  const filterError = React.useMemo(() => jsonObjectError(filter), [filter])
  const sortError = React.useMemo(() => jsonObjectError(sort), [sort])
  const projectionError = React.useMemo(() => jsonObjectError(projection), [projection])
  const queryError = filterError ?? sortError ?? projectionError
  const queryDirty = appliedQueryKey(filter, sort, projection) !== appliedQuery

  const clearFilter = React.useCallback(() => {
    setFilter(DOCS_QUERY_DEFAULTS.filter)
    void load({ skip: 0, filter: DOCS_QUERY_DEFAULTS.filter })
  }, [load])

  const clearSort = React.useCallback(() => {
    setSort(DOCS_QUERY_DEFAULTS.sort)
    void load({ skip: 0, sort: DOCS_QUERY_DEFAULTS.sort })
  }, [load])

  const clearProjection = React.useCallback(() => {
    setProjection(DOCS_QUERY_DEFAULTS.projection)
    void load({ skip: 0, projection: DOCS_QUERY_DEFAULTS.projection })
  }, [load])

  const formatSortProjection = React.useCallback(() => {
    const pretty = (value: string) => {
      const text = value.trim()
      if (!text) return value
      try {
        return JSON.stringify(JSON.parse(text), null, 2)
      } catch {
        return value
      }
    }
    setSort(pretty)
    setProjection(pretty)
  }, [])

  // Last signature we rendered; used to tell our own URL writes apart from
  // external ones (browser back/forward).
  const appliedDocsRef = React.useRef(docsQuerySignature(initialDocs))

  // Mirror local query/pagination edits into the URL, debounced so typing does
  // not re-render the app on every keystroke.
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      const next: DocsQueryState = { filter, sort, projection, limit, skip, pinned, chart }
      appliedDocsRef.current = docsQuerySignature(next)
      onDocsChange?.(next)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [filter, sort, projection, limit, skip, pinned, chart, onDocsChange])

  // Adopt query changes coming from the URL (back/forward) without clobbering
  // the user's in-flight edits.
  React.useEffect(() => {
    const incoming = docsQuerySignature(initialDocs)
    if (incoming === appliedDocsRef.current) return
    appliedDocsRef.current = incoming
    const nextFilter = initialDocs?.filter ?? DOCS_QUERY_DEFAULTS.filter
    const nextSort = initialDocs?.sort ?? DOCS_QUERY_DEFAULTS.sort
    const nextProjection = initialDocs?.projection ?? DOCS_QUERY_DEFAULTS.projection
    const nextLimit = initialDocs?.limit ?? DOCS_QUERY_DEFAULTS.limit
    const nextSkip = initialDocs?.skip ?? DOCS_QUERY_DEFAULTS.skip
    setFilter(nextFilter)
    setSort(nextSort)
    setProjection(nextProjection)
    setLimit(nextLimit)
    setSkip(nextSkip)
    onPinnedFromURL(initialDocs?.pinned ?? readPinned())
    onChartFromURL?.(initialDocs?.chart)
    // Back/forward must restore the results too, not only the input values.
    void load({
      skip: nextSkip,
      limit: nextLimit,
      filter: nextFilter,
      sort: nextSort,
      projection: nextProjection,
    })
  }, [initialDocs, onPinnedFromURL, readPinned, onChartFromURL, load])

  const documents = result?.documents ?? []
  const total = result?.total ?? 0
  const page = Math.floor(skip / limit) + 1
  const pages = Math.max(1, Math.ceil(total / limit))

  return {
    filter,
    setFilter,
    sort,
    setSort,
    projection,
    setProjection,
    limit,
    setLimit,
    skip,
    result,
    setResult,
    documents,
    total,
    loading,
    error,
    page,
    pages,
    filterActive,
    sortActive,
    projectionActive,
    queryError,
    queryDirty,
    load,
    cancelLoad,
    prefetchNext,
    clearFilter,
    clearSort,
    clearProjection,
    formatSortProjection,
  }
}
