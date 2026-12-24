import * as React from "react"

import { api, isAbortError } from "@/lib/api"
import { fetchChartProbe } from "@/lib/chartProbeCache"
import {
  buildChartPipeline,
  isDateOperatorUnsupported,
  isTemporalColumn,
  resolveTimeBucket,
  withLiveWindow,
  type ChartConfig,
} from "@/lib/chart"
import { useI18n } from "@/lib/i18n"
import type { MongoDocument } from "@/lib/types"

interface ChartDataSnapshot {
  rows: MongoDocument[] | null
  rawDocs: MongoDocument[] | null
  rawTotal: number | null
  at: number
}

// Keep recently rendered charts so switching tabs/pages shows the old graph
// immediately while the fresh query runs in the background.
const chartDataCache = new Map<string, ChartDataSnapshot>()
const CHART_CACHE_FRESH_MS = 30_000
const CHART_CACHE_MAX = 60

function cacheChartData(key: string, snapshot: ChartDataSnapshot) {
  chartDataCache.set(key, snapshot)
  if (chartDataCache.size > CHART_CACHE_MAX) {
    const oldest = chartDataCache.keys().next().value
    if (oldest !== undefined) chartDataCache.delete(oldest)
  }
}

interface UseChartDataOptions {
  documents: MongoDocument[]
  fieldTypes?: Record<string, string>
  connectionId?: string
  database?: string
  collection?: string
  filter?: unknown
  filterValid: boolean
  config: ChartConfig
  refreshSignal: number
  liveWindowOverride?: number | null
  active?: boolean
}

export function useChartData({
  documents,
  fieldTypes,
  connectionId,
  database,
  collection,
  filter,
  filterValid,
  config,
  refreshSignal,
  liveWindowOverride,
  active = true,
}: UseChartDataOptions) {
  const { t } = useI18n()
  const [refreshToken, setRefreshToken] = React.useState(0)
  const [rows, setRows] = React.useState<MongoDocument[] | null>(null)
  const [rawDocs, setRawDocs] = React.useState<MongoDocument[] | null>(null)
  const [rawTotal, setRawTotal] = React.useState<number | null>(null)
  const [probeDocs, setProbeDocs] = React.useState<MongoDocument[]>([])
  const [probeReady, setProbeReady] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  // Set when the server rejects $dateTrunc (< MongoDB 5.0); the pipeline is
  // rebuilt with 3.6-era date operators instead of failing the whole chart.
  const [legacyDates, setLegacyDates] = React.useState(false)
  const [lastUpdated, setLastUpdated] = React.useState<number | null>(null)
  const serverMode = Boolean(connectionId && database && collection)

  // A different server may support the modern operator, so retry it first.
  React.useEffect(() => {
    setLegacyDates(false)
  }, [connectionId])

  const temporalX = React.useMemo(
    () =>
      isTemporalColumn([...documents, ...probeDocs], config.x) ||
      /date/i.test(fieldTypes?.[config.x] ?? ""),
    [documents, probeDocs, fieldTypes, config.x],
  )

  const effectiveConfig = React.useMemo<ChartConfig>(
    () => ({
      ...config,
      timeBucket:
        temporalX && config.type !== "scatter" && config.aggregate !== "none"
          ? resolveTimeBucket([...documents, ...probeDocs], config.x, config.timeBucket)
          : "none",
    }),
    [config, temporalX, documents, probeDocs],
  )

  const liveFilter = React.useMemo(
    () =>
      temporalX && config.x
        ? withLiveWindow(
            filter,
            config.x,
            liveWindowOverride ?? config.liveWindowMinutes,
          )
        : filter ?? {},
    [
      filter,
      config.liveWindowMinutes,
      config.x,
      temporalX,
      refreshToken,
      liveWindowOverride,
    ],
  )

  // A lightweight sample of the filtered result keeps the field pickers useful
  // even when the current page does not contain a field.
  React.useEffect(() => {
    if (!serverMode) {
      setProbeDocs([])
      setProbeReady(true)
      return
    }
    let cancelled = false
    setProbeReady(false)
    void fetchChartProbe(connectionId!, database!, collection!, filter)
      .then((documents) => {
        if (!cancelled) setProbeDocs(documents)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setProbeReady(true)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverMode, connectionId, database, collection, JSON.stringify(filter)])

  // Only the fields that change the server response belong in the fetch key;
  // sorting/limit/others are applied client-side without another round trip.
  const fetchKey = JSON.stringify({
    connectionId,
    database,
    collection,
    filter: liveFilter,
    type: config.type,
    x: config.x,
    y: config.y,
    aggregate: config.aggregate,
    group: config.group,
    bucket: effectiveConfig.timeBucket,
    legacyDates,
    refreshToken,
    refreshSignal,
  })

  React.useEffect(() => {
    if (!active) return
    if (!serverMode || !config.x || !filterValid || !probeReady) return
    const cached = chartDataCache.get(fetchKey)
    if (cached) {
      setRows(cached.rows)
      setRawDocs(cached.rawDocs)
      setRawTotal(cached.rawTotal)
      setLastUpdated(cached.at)
      setError(null)
      if (Date.now() - cached.at < CHART_CACHE_FRESH_MS) {
        setLoading(false)
        return
      }
    }
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        if (config.type === "scatter" || config.aggregate === "none") {
          const res = await api.find(
            connectionId!,
            database!,
            collection!,
            { filter: liveFilter, limit: 1000 },
            controller.signal,
          )
          if (controller.signal.aborted) return
          setRawDocs(res.documents)
          setRawTotal(res.total ?? res.documents.length)
          setRows(null)
          const at = Date.now()
          setLastUpdated(at)
          cacheChartData(fetchKey, {
            rows: null,
            rawDocs: res.documents,
            rawTotal: res.total ?? res.documents.length,
            at,
          })
        } else {
          const pipeline = buildChartPipeline(effectiveConfig, liveFilter, temporalX, {
            legacyDates,
          })
          const res = await api.aggregate(
            connectionId!,
            database!,
            collection!,
            pipeline,
            1000,
            controller.signal,
          )
          if (controller.signal.aborted) return
          setRows(res.documents)
          setRawDocs(null)
          const at = Date.now()
          setLastUpdated(at)
          cacheChartData(fetchKey, {
            rows: res.documents,
            rawDocs: null,
            rawTotal: null,
            at,
          })
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return
        const message = err instanceof Error ? err.message : t("chart.loadFailed")
        if (!legacyDates && isDateOperatorUnsupported(message)) {
          // Retry once with operators older servers understand.
          setLegacyDates(true)
          return
        }
        setError(message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey, serverMode, probeReady, active])

  React.useEffect(() => {
    if (!active || !serverMode || config.refreshInterval <= 0) return
    const tick = () => {
      if (document.visibilityState === "visible") {
        setRefreshToken((value) => value + 1)
      }
    }
    const timer = window.setInterval(tick, config.refreshInterval * 1000)
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick()
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [active, serverMode, config.refreshInterval])

  return {
    serverMode,
    temporalX,
    effectiveConfig,
    liveFilter,
    fetchKey,
    refreshToken,
    setRefreshToken,
    rows,
    rawDocs,
    rawTotal,
    probeDocs,
    loading,
    error,
    legacyDates,
    setLegacyDates,
    lastUpdated,
  }
}
