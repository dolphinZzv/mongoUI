import * as React from "react"
import {
  AlertTriangle,
  Check,
  Eye,
  GitMerge,
  LayoutDashboard,
  Link2,
  ListFilter,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"

import { useAuth } from "@/components/auth-gate"
import { ChartFilterBox } from "@/components/chart-filter-box"
import { DashboardAllHidden, DashboardNoCharts } from "@/components/dashboard-empty-states"
import { DashboardChartCard } from "@/components/dashboard-chart-card"
import { DashboardCrossSourceDialog } from "@/components/dashboard-cross-source-dialog"
import { DashboardDeleteConfirm, DashboardNameDialog } from "@/components/dashboard-dialogs"
import { DashboardSourceDialog } from "@/components/dashboard-source-dialog"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ApiError, api } from "@/lib/api"
import { registerAgentCommand, type AgentCommandHandler } from "@/lib/agentCommands"
import { copyToClipboard } from "@/lib/clipboard"
import { useChartFilter } from "@/hooks/useChartFilter"
import { useI18n } from "@/lib/i18n"
import {
  dashboardChartKey,
  dashboardChartRows,
  dashboardChartSpan,
  isDashboardChartHidden,
  moveDashboardChart,
  normalizeDashboardColumns,
  normalizeDashboardOrder,
  reorderDashboardCharts,
  readDashboardLayout,
  replaceDashboardChartKey,
  setDashboardChartSize,
  showAllDashboardCharts,
  toggleDashboardChartHidden,
  type DashboardChartRowSpan,
  type DashboardChartSpan,
  type DashboardLayout,
} from "@/lib/dashboardLayout"
import {
  REFRESH_OPTIONS,
  SAVE_DELAY_MS,
  isEmptyFilter,
  layoutFromDashboard,
  newDashboardId,
  normalizeRange,
  parseFilter,
  readInitialFilter,
  readInitialRange,
  readInitialRefresh,
  readRefreshValue,
  type ConnectionError,
  type DashboardChart,
  type DashboardEntry,
} from "@/lib/dashboardViewHelpers"
import type { SavedChartView } from "@/lib/chart"
import type { Connection, DashboardConfig, Selection } from "@/lib/types"

const DashboardFilterBuilder = React.lazy(() =>
  import("@/components/dashboard-filter-builder").then((m) => ({
    default: m.DashboardFilterBuilder,
  })),
)

interface DashboardViewProps {
  connections: Connection[]
  onOpenChart: (selection: Selection, chart: SavedChartView) => void
  onOpenConnection?: (connectionId: string) => void
  onNewConnection?: () => void
}

/** Cross-connection dashboard made of server-shared pinned chart views. */
export function DashboardView({
  connections,
  onOpenChart,
  onOpenConnection,
  onNewConnection,
}: DashboardViewProps) {
  const { t } = useI18n()
  const { enabled: authEnabled, role } = useAuth()
  const canEditDashboard = !authEnabled || role !== "readonly"
  const tRef = React.useRef(t)
  tRef.current = t
  const { filterText, setFilterText, debounced, setDebounced, parsed } =
    useChartFilter(readInitialFilter())
  const [charts, setCharts] = React.useState<DashboardChart[]>([])
  const [connectionErrors, setConnectionErrors] = React.useState<ConnectionError[]>([])
  const [loadingCount, setLoadingCount] = React.useState(0)
  const [initialLoaded, setInitialLoaded] = React.useState(false)
  const [lastRefreshed, setLastRefreshed] = React.useState<number | null>(null)
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle")
  const [saveError, setSaveError] = React.useState<string | null>(null)
  const loading = loadingCount > 0 || !initialLoaded
  const [refreshSeconds, setRefreshSeconds] = React.useState(readInitialRefresh)
  const [range, setRange] = React.useState<number | null>(readInitialRange)
  const [columns, setColumns] = React.useState(0)
  const [refreshSignal, setRefreshSignal] = React.useState(0)
  const [layout, setLayout] = React.useState<DashboardLayout>(readDashboardLayout)
  const [editing, setEditing] = React.useState(false)
  const [builderOpen, setBuilderOpen] = React.useState(false)
  const [analysisOpen, setAnalysisOpen] = React.useState(false)
  const [sourceEditing, setSourceEditing] = React.useState<DashboardChart | null>(null)
  const [sourceSaving, setSourceSaving] = React.useState(false)

  const [dashboards, setDashboards] = React.useState<DashboardConfig[]>([])
  const [activeId, setActiveId] = React.useState("")
  const [dashboardsReady, setDashboardsReady] = React.useState(false)
  const [nameDialog, setNameDialog] = React.useState<{
    mode: "create" | "rename"
    value: string
  } | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const requestRef = React.useRef(0)
  const layoutRef = React.useRef(layout)
  layoutRef.current = layout
  const dashboardsRef = React.useRef<DashboardConfig[]>([])
  dashboardsRef.current = dashboards
  const activeIdRef = React.useRef(activeId)
  activeIdRef.current = activeId
  const versionRef = React.useRef(0)
  const lastSavedFilterRef = React.useRef(readInitialFilter())
  const bootstrapSaveRef = React.useRef<Promise<unknown> | null>(null)
  const pendingSaveRef = React.useRef<DashboardConfig[] | null>(null)
  const saveTimerRef = React.useRef<number | null>(null)
  const saveChainRef = React.useRef<Promise<"saved" | "conflict" | "error">>(Promise.resolve("saved"))

  const activeDashboard = dashboards.find((dashboard) => dashboard.id === activeId)

  const fieldSuggestions = React.useMemo(() => {
    const fields = new Set<string>()
    for (const chart of charts) {
      const config = chart.view.config
      if (config.x) fields.add(config.x)
      for (const field of config.y ?? []) if (field) fields.add(field)
      if (config.group) fields.add(config.group)
      try {
        const filter = JSON.parse(chart.view.filter ?? "{}") as unknown
        if (filter && typeof filter === "object" && !Array.isArray(filter)) {
          for (const key of Object.keys(filter as Record<string, unknown>)) {
            if (!key.startsWith("$")) fields.add(key)
          }
        }
      } catch {
        /* ignore malformed saved filters */
      }
    }
    return [...fields].sort()
  }, [charts])

  const makeDefaultDashboard = (
    overrides: Partial<DashboardConfig> = {},
  ): DashboardConfig => ({
    id: "default",
    name: tRef.current("dashboard.defaultName"),
    order: layoutRef.current.order,
    spans: layoutRef.current.spans,
    rowSpans: layoutRef.current.rowSpans,
    hidden: layoutRef.current.hidden,
    filter: debounced,
    columns,
    range,
    refresh: refreshSeconds,
    ...overrides,
  })

  const applyDashboard = (dashboard: DashboardConfig, useUrl: boolean) => {
    const params = new URLSearchParams(window.location.search)
    const filter =
      useUrl && params.has("filter")
        ? params.get("filter") ?? "{}"
        : dashboard.filter ?? "{}"
    const refresh =
      useUrl && params.has("refresh")
        ? readRefreshValue(params.get("refresh"))
        : REFRESH_OPTIONS.includes(
              (dashboard.refresh ?? 0) as (typeof REFRESH_OPTIONS)[number],
            )
          ? dashboard.refresh ?? 0
          : 0
    const nextRange =
      useUrl && params.has("range")
        ? readInitialRange()
        : normalizeRange(dashboard.range)
    const nextLayout = layoutFromDashboard(dashboard)
    layoutRef.current = nextLayout
    setLayout(nextLayout)
    setColumns(normalizeDashboardColumns(dashboard.columns))
    setFilterText(filter)
    setDebounced(filter)
    lastSavedFilterRef.current = filter
    setRefreshSeconds(refresh)
    setRange(nextRange)
  }

  React.useEffect(() => {
    const onOpen = (event: Event) => {
      const selector = String((event as CustomEvent<string>).detail ?? "").trim()
      const list = dashboardsRef.current
      const target =
        list.find((item) => item.id === selector) ??
        list.find((item) => item.name.toLowerCase() === selector.toLowerCase()) ??
        list[0]
      if (!target) return
      setActiveId(target.id)
      activeIdRef.current = target.id
      applyDashboard(target, false)
    }
    window.addEventListener("mongoui-open-dashboard", onOpen)
    return () => window.removeEventListener("mongoui-open-dashboard", onOpen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  type SaveResult = "saved" | "conflict" | "error"

  const persistDashboards = async (next: DashboardConfig[]): Promise<SaveResult> => {
    if (!dashboardsReady) return "error"
    setSaveState("saving")
    setSaveError(null)
    try {
      const saved = await api.saveDashboards(next, versionRef.current)
      versionRef.current = saved.version ?? 0
      setSaveState("saved")
      return "saved"
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error(t("dashboard.conflict"))
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        pendingSaveRef.current = null
        const latest = await api.getDashboards().catch(() => null)
        if (latest) {
          versionRef.current = latest.version ?? 0
          const list = Array.isArray(latest.dashboards) ? latest.dashboards : []
          if (list.length === 0) {
            const fallback = makeDefaultDashboard()
            dashboardsRef.current = [fallback]
            setDashboards([fallback])
            setActiveId(fallback.id)
            activeIdRef.current = fallback.id
            applyDashboard(fallback, false)
          } else {
            dashboardsRef.current = list
            setDashboards(list)
            const current =
              list.find((dashboard) => dashboard.id === activeIdRef.current) ?? list[0]
            setActiveId(current.id)
            activeIdRef.current = current.id
            applyDashboard(current, false)
          }
        }
        setSaveState("idle")
        return "conflict"
      }
      const message = err instanceof Error ? err.message : t("dashboard.saveFailed")
      setSaveState("error")
      setSaveError(message)
      toast.error(message)
      return "error"
    }
  }

  const flushSave = (next: DashboardConfig[]): Promise<SaveResult> => {
    // A newer explicit save supersedes any queued/debounced one.
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    pendingSaveRef.current = null
    const run = async (): Promise<SaveResult> => {
      if (bootstrapSaveRef.current) {
        await bootstrapSaveRef.current.catch(() => undefined)
      }
      return persistDashboards(next)
    }
    const nextResult = saveChainRef.current.then(run, run)
    saveChainRef.current = nextResult
    return nextResult
  }

  const scheduleSave = (next: DashboardConfig[]) => {
    pendingSaveRef.current = next
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      const pending = pendingSaveRef.current
      pendingSaveRef.current = null
      saveTimerRef.current = null
      if (pending) void flushSave(pending)
    }, SAVE_DELAY_MS)
  }

  const patchActive = (patch: Partial<DashboardConfig>) => {
    if (!canEditDashboard || !dashboardsReady || !activeIdRef.current) return
    const next = dashboardsRef.current.map((dashboard) =>
      dashboard.id === activeIdRef.current ? { ...dashboard, ...patch } : dashboard,
    )
    dashboardsRef.current = next
    setDashboards(next)
    scheduleSave(next)
  }

  // Load the named team dashboards once, then apply the selected one.
  React.useEffect(() => {
    let cancelled = false
    void api
      .getDashboards()
      .then((result) => {
        if (cancelled) return
        const list = Array.isArray(result.dashboards) ? result.dashboards : []
        versionRef.current = result.version ?? 0
        const urlId = new URLSearchParams(window.location.search).get("dashboard")
        const selected =
          list.find((dashboard) => dashboard.id === urlId) ??
          list.find(
            (dashboard) => dashboard.name.toLowerCase() === (urlId ?? "").toLowerCase(),
          ) ??
          list[0]
        if (selected) {
          dashboardsRef.current = list
          setDashboards(list)
          setActiveId(selected.id)
          activeIdRef.current = selected.id
          applyDashboard(selected, true)
        } else {
          const fallback = makeDefaultDashboard()
          dashboardsRef.current = [fallback]
          setDashboards([fallback])
          setActiveId(fallback.id)
          activeIdRef.current = fallback.id
          applyDashboard(fallback, true)
          // Persist the migrated default so links and other team members see
          // the same layout. Serialize later saves behind this bootstrap write.
          if (canEditDashboard) bootstrapSaveRef.current = api
            .saveDashboards([fallback], result.version ?? 0)
            .then((saved) => {
              versionRef.current = saved.version ?? 0
            })
            .catch((err) => {
              setSaveState("error")
              setSaveError(err instanceof Error ? err.message : tRef.current("dashboard.saveFailed"))
            })
            .finally(() => {
              bootstrapSaveRef.current = null
            })
        }
        setDashboardsReady(true)
      })
      .catch(() => {
        if (cancelled) return
        const fallback = makeDefaultDashboard()
        dashboardsRef.current = [fallback]
        setDashboards([fallback])
        setActiveId(fallback.id)
        activeIdRef.current = fallback.id
        applyDashboard(fallback, true)
        setDashboardsReady(true)
      })
    return () => {
      cancelled = true
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const load = React.useCallback(async () => {
    const request = ++requestRef.current
    const targets = connections.filter((connection) => connection.connected)
    const connectedIds = new Set(targets.map((connection) => connection.id))
    setCharts((prev) => prev.filter((chart) => connectedIds.has(chart.connection.id)))
    setConnectionErrors((prev) => prev.filter((error) => connectedIds.has(error.connectionId)))
    setLoadingCount(targets.length)
    if (targets.length === 0) {
      setLastRefreshed(Date.now())
      setInitialLoaded(true)
      return
    }
    await Promise.all(
      targets.map(async (connection) => {
        try {
          const res = await api.getConnectionChartViews(connection.id)
          if (request !== requestRef.current) return
          const nextCharts = Object.entries(res.scopes ?? {}).flatMap(([scope, views]) =>
            views
              .filter((view) => view.pinned)
              .map((view) => ({ connection, scope, view })),
          )
          setCharts((prev) => [
            ...prev.filter((chart) => chart.connection.id !== connection.id),
            ...nextCharts,
          ])
          setConnectionErrors((prev) =>
            prev.filter((error) => error.connectionId !== connection.id),
          )
        } catch (err) {
          if (request !== requestRef.current) return
          setCharts((prev) =>
            prev.filter((chart) => chart.connection.id !== connection.id),
          )
          setConnectionErrors((prev) => [
            ...prev.filter((error) => error.connectionId !== connection.id),
            {
              connectionId: connection.id,
              name: connection.name,
              message: err instanceof Error ? err.message : t("dashboard.loadFailed"),
            },
          ])
        } finally {
          if (request === requestRef.current) {
            setLoadingCount((prev) => Math.max(0, prev - 1))
          }
        }
      }),
    )
    if (request === requestRef.current) {
      setLastRefreshed(Date.now())
      setInitialLoaded(true)
    }
  }, [connections, t])

  React.useEffect(() => {
    void load()
  }, [load])

  // Persist filter edits after the editor pauses.
  React.useEffect(() => {
    if (!dashboardsReady) return
    if (debounced === lastSavedFilterRef.current) return
    lastSavedFilterRef.current = debounced
    patchActive({ filter: debounced })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, dashboardsReady])

  React.useEffect(() => {
    if (refreshSeconds <= 0) return
    const tick = () => {
      if (document.visibilityState !== "visible") return
      setRefreshSignal((value) => value + 1)
      setLastRefreshed(Date.now())
    }
    const timer = window.setInterval(tick, refreshSeconds * 1000)
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick()
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [refreshSeconds])

  const dashboardUrl = (filterValue: string) => {
    const params = new URLSearchParams(window.location.search)
    if (activeId) params.set("dashboard", activeId)
    else params.delete("dashboard")
    const filterParsed = parseFilter(filterValue)
    if (filterParsed === null || isEmptyFilter(filterParsed)) params.delete("filter")
    else params.set("filter", filterValue.trim())
    if (refreshSeconds > 0) params.set("refresh", String(refreshSeconds))
    else params.delete("refresh")
    if (range === null) params.delete("range")
    else params.set("range", String(range))
    const query = params.toString()
    return window.location.pathname + (query ? `?${query}` : "")
  }

  // Keep the selected dashboard, shared filter and refresh state in the URL.
  React.useEffect(() => {
    if (parsed === null || !dashboardsReady) return
    const next = dashboardUrl(debounced)
    if (next !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, "", next)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, dashboardsReady, debounced, parsed, range, refreshSeconds])

  const entries = React.useMemo<DashboardEntry[]>(
    () =>
      charts.map((chart) => ({
        chart,
        key: dashboardChartKey(chart.connection.id, chart.scope, chart.view.id),
      })),
    [charts],
  )
  const keys = React.useMemo(() => entries.map((entry) => entry.key), [entries])
  const orderedEntries = React.useMemo(() => {
    const rank = new Map(normalizeDashboardOrder(keys, layout).map((key, index) => [key, index]))
    return [...entries].sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0))
  }, [entries, keys, layout])
  const visibleEntries = React.useMemo(
    () =>
      editing
        ? orderedEntries
        : orderedEntries.filter((entry) => !isDashboardChartHidden(layout, entry.key)),
    [editing, orderedEntries, layout],
  )
  const hiddenCount = React.useMemo(
    () => orderedEntries.filter((entry) => isDashboardChartHidden(layout, entry.key)).length,
    [orderedEntries, layout],
  )

  const updateLayout = (next: DashboardLayout) => {
    layoutRef.current = next
    setLayout(next)
    patchActive({
      order: next.order,
      spans: next.spans,
      rowSpans: next.rowSpans,
      hidden: next.hidden,
    })
  }
  const move = (key: string, delta: number) => {
    updateLayout(moveDashboardChart(layoutRef.current, keys, key, delta))
  }
  const reorder = (
    sourceKey: string,
    targetKey: string,
    position: "before" | "after" = "before",
  ) => {
    updateLayout(
      reorderDashboardCharts(layoutRef.current, keys, sourceKey, targetKey, position),
    )
  }
  const resize = (key: string, span: DashboardChartSpan, rows: DashboardChartRowSpan) => {
    updateLayout(setDashboardChartSize(layoutRef.current, key, span, rows))
  }
  const changeColumns = (value: string) => {
    const next = normalizeDashboardColumns(value === "auto" ? 0 : Number(value))
    setColumns(next)
    patchActive({ columns: next })
  }

  const changeChartSource = async (
    connectionId: string,
    database: string,
    collection: string,
  ) => {
    const editingChart = sourceEditing
    if (!editingChart) return
    const newScope = `${connectionId}::${database}::${collection}`
    if (connectionId === editingChart.connection.id && newScope === editingChart.scope) {
      setSourceEditing(null)
      return
    }
    setSourceSaving(true)
    try {
      const [sourceRes, targetRes] = await Promise.all([
        api.getChartViews(editingChart.scope),
        api.getChartViews(newScope),
      ])
      const sourceViews = Array.isArray(sourceRes.views) ? sourceRes.views : []
      const sourceView = sourceViews.find((view) => view.id === editingChart.view.id)
      if (!sourceView) throw new Error(t("dashboard.sourceMissing"))
      const targetViews = Array.isArray(targetRes.views) ? targetRes.views : []
      const nextId = targetViews.some((view) => view.id === sourceView.id)
        ? `${sourceView.id}-${Date.now().toString(36)}`
        : sourceView.id
      const movedView = { ...sourceView, id: nextId, pinned: true }
      const savedTarget = await api.saveChartViews(
        newScope,
        [...targetViews, movedView],
        targetRes.version,
      )
      try {
        await api.saveChartViews(
          editingChart.scope,
          sourceViews.filter((view) => view.id !== sourceView.id),
          sourceRes.version,
        )
      } catch (err) {
        try {
          await api.saveChartViews(newScope, targetViews, savedTarget.version)
        } catch {
          /* best-effort rollback */
        }
        throw err
      }
      const oldKey = dashboardChartKey(
        editingChart.connection.id,
        editingChart.scope,
        sourceView.id,
      )
      const newKey = dashboardChartKey(connectionId, newScope, nextId)
      const currentOrder = normalizeDashboardOrder(
        entries.map((entry) => entry.key),
        layoutRef.current,
      )
      updateLayout(
        replaceDashboardChartKey(
          { ...layoutRef.current, order: currentOrder },
          oldKey,
          newKey,
        ),
      )
      setSourceEditing(null)
      toast.success(t("dashboard.sourceMoved"))
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("dashboard.sourceMoveFailed"))
    } finally {
      setSourceSaving(false)
    }
  }

  React.useEffect(() => {
    const resolveKey = (raw: unknown): string => {
      const text = typeof raw === "string" ? raw.trim() : ""
      if (!text) return ""
      const entry = entries.find(
        (item) =>
          item.key === text ||
          item.chart.view.id === text ||
          item.chart.view.name === text ||
          item.chart.view.config.title === text,
      )
      return entry?.key ?? ""
    }
    const resolveIndex = (raw: unknown): string => {
      const index = typeof raw === "number" ? raw : Number(raw)
      if (!Number.isInteger(index)) return ""
      return orderedEntries[index]?.key ?? ""
    }
    const register = (name: string, handler: AgentCommandHandler) =>
      registerAgentCommand(name, handler, { scope: "page", owner: "page:dashboard" })
    const cleanups = [
      register("dashboard.reorder", (args) => {
        if (Array.isArray(args.order)) {
          const requested = args.order.map((item) => resolveKey(item))
          if (requested.some((key) => !key)) {
            throw new Error("dashboard.reorder order contains an unknown chart")
          }
          const current = normalizeDashboardOrder(keys, layoutRef.current)
          const nextOrder = [
            ...requested,
            ...current.filter((key) => !requested.includes(key)),
          ]
          updateLayout({ ...layoutRef.current, order: nextOrder })
          return { ok: true, order: nextOrder }
        }
        const sourceRaw = args.source ?? args.from ?? args.chart
        const targetRaw = args.target ?? args.to
        const sourceKey = resolveKey(sourceRaw) || resolveIndex(sourceRaw)
        const targetKey = resolveKey(targetRaw) || resolveIndex(targetRaw)
        if (!sourceKey || !targetKey) {
          throw new Error("dashboard.reorder requires source and target chart ids or names")
        }
        if (sourceKey === targetKey) {
          return { ok: true, unchanged: true, order: layoutRef.current.order, source: sourceKey, target: targetKey }
        }
        const next = reorderDashboardCharts(layoutRef.current, keys, sourceKey, targetKey)
        updateLayout(next)
        return { ok: true, order: next.order, source: sourceKey, target: targetKey }
      }),
      register("dashboard.resize", (args) => {
        const key =
          resolveKey(args.chart ?? args.id ?? args.name ?? args.key) ||
          resolveIndex(args.chart ?? args.id ?? args.name ?? args.key)
        if (!key) throw new Error("dashboard.resize requires chart id, key or name")
        const rawSpan = args.span ?? args.width
        const rawRows = args.rows ?? args.rowSpan
        let span = dashboardChartSpan(layoutRef.current, key)
        let rows = dashboardChartRows(layoutRef.current, key)
        let changed = false
        if (rawSpan !== undefined) {
          const spanNumber = typeof rawSpan === "number" ? rawSpan : Number(rawSpan)
          if (Number.isInteger(spanNumber) && spanNumber >= 1 && spanNumber <= 6) {
            span = spanNumber as DashboardChartSpan
          } else if (rawSpan === "full" || rawSpan === "row") span = 3
          else if (rawSpan === "half") span = 2
          else if (rawSpan === "third") span = 1
          else throw new Error("dashboard.resize span must be 1-6 or full/half/third")
          changed = true
        }
        if (rawRows !== undefined) {
          const rowsNumber = Number(rawRows)
          if (!Number.isInteger(rowsNumber) || rowsNumber < 1 || rowsNumber > 6) {
            throw new Error("dashboard.resize rows must be 1-6")
          }
          rows = rowsNumber as DashboardChartRowSpan
          changed = true
        }
        if (!changed) throw new Error("dashboard.resize requires span or rows")
        updateLayout(setDashboardChartSize(layoutRef.current, key, span, rows))
        const entry = entries.find((item) => item.key === key)
        return {
          ok: true,
          key,
          chart: entry
            ? { id: entry.chart.view.id, name: entry.chart.view.name }
            : undefined,
          span,
          rows,
        }
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, keys, orderedEntries])
  const toggleHidden = (key: string) => {
    updateLayout(toggleDashboardChartHidden(layoutRef.current, key))
  }
  const changeRange = (value: string) => {
    const next = value === "default" ? null : normalizeRange(Number(value))
    setRange(next)
    patchActive({ range: next })
  }
  const changeRefresh = (value: string) => {
    const next = readRefreshValue(value)
    setRefreshSeconds(next)
    patchActive({ refresh: next })
  }

  // Commit the editor's current filter when the user switches away, so a
  // quick dashboard change does not discard text that has not debounced yet.
  const commitFilter = () => {
    if (!canEditDashboard || !dashboardsReady || filterText === lastSavedFilterRef.current) return
    if (parseFilter(filterText) === null) return
    lastSavedFilterRef.current = filterText
    const next = dashboardsRef.current.map((dashboard) =>
      dashboard.id === activeIdRef.current ? { ...dashboard, filter: filterText } : dashboard,
    )
    dashboardsRef.current = next
    setDashboards(next)
    scheduleSave(next)
  }

  const selectDashboard = (id: string) => {
    if (id === activeId) return
    commitFilter()
    const next = dashboardsRef.current.find((dashboard) => dashboard.id === id)
    if (!next) return
    setActiveId(id)
    activeIdRef.current = id
    applyDashboard(next, false)
  }

  const openNameDialog = (mode: "create" | "rename") => {
    setNameDialog({
      mode,
      value: mode === "rename" ? activeDashboard?.name ?? "" : "",
    })
  }

  const snapshotState = () => ({
    dashboards: dashboardsRef.current.map((dashboard) => ({
      ...dashboard,
      order: [...(dashboard.order ?? [])],
      hidden: [...(dashboard.hidden ?? [])],
      spans: { ...(dashboard.spans ?? {}) },
      rowSpans: { ...(dashboard.rowSpans ?? {}) },
    })),
    activeId: activeIdRef.current,
    layout: {
      order: [...layoutRef.current.order],
      hidden: [...layoutRef.current.hidden],
      spans: { ...layoutRef.current.spans },
      rowSpans: { ...layoutRef.current.rowSpans },
    },
    filter: filterText,
    columns,
    range,
    refresh: refreshSeconds,
  })

  const restoreSnapshot = (snapshot: ReturnType<typeof snapshotState>) => {
    dashboardsRef.current = snapshot.dashboards
    setDashboards(snapshot.dashboards)
    setActiveId(snapshot.activeId)
    activeIdRef.current = snapshot.activeId
    layoutRef.current = snapshot.layout
    setLayout(snapshot.layout)
    setFilterText(snapshot.filter)
    setDebounced(snapshot.filter)
    lastSavedFilterRef.current = snapshot.filter
    setColumns(snapshot.columns)
    setRange(snapshot.range)
    setRefreshSeconds(snapshot.refresh)
  }

  const submitName = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!nameDialog) return
    const name = nameDialog.value.trim()
    if (!name) return
    commitFilter()
    const snapshot = snapshotState()
    if (nameDialog.mode === "create") {
      const base =
        dashboardsRef.current.find((dashboard) => dashboard.id === activeIdRef.current) ??
        makeDefaultDashboard({ filter: lastSavedFilterRef.current })
      const id = newDashboardId()
      const created: DashboardConfig = { ...base, id, name }
      const next = [...dashboardsRef.current, created]
      dashboardsRef.current = next
      setDashboards(next)
      setActiveId(id)
      activeIdRef.current = id
      applyDashboard(created, false)
      setNameDialog(null)
      const result = await flushSave(next)
      if (result === "error") restoreSnapshot(snapshot)
      else if (result === "saved") toast.success(t("dashboard.created", { name }))
    } else {
      const next = dashboardsRef.current.map((dashboard) =>
        dashboard.id === activeIdRef.current ? { ...dashboard, name } : dashboard,
      )
      dashboardsRef.current = next
      setDashboards(next)
      setNameDialog(null)
      const result = await flushSave(next)
      if (result === "error") restoreSnapshot(snapshot)
      else if (result === "saved") toast.success(t("dashboard.renamed"))
    }
  }

  const deleteActive = async () => {
    commitFilter()
    const current = dashboardsRef.current.find(
      (dashboard) => dashboard.id === activeIdRef.current,
    )
    if (!current) return
    const snapshot = snapshotState()
    const remaining = dashboardsRef.current.filter(
      (dashboard) => dashboard.id !== current.id,
    )
    const fallback =
      remaining[0] ??
      makeDefaultDashboard({
        name: t("dashboard.defaultName"),
        filter: lastSavedFilterRef.current,
      })
    const next = remaining.length > 0 ? remaining : [fallback]
    dashboardsRef.current = next
    setDashboards(next)
    setActiveId(fallback.id)
    activeIdRef.current = fallback.id
    applyDashboard(fallback, false)
    const result = await flushSave(next)
    setDeleting(false)
    if (result === "error") restoreSnapshot(snapshot)
    else if (result === "saved") toast.success(t("dashboard.deleted", { name: current.name }))
  }

  const share = async () => {
    if (parseFilter(filterText) === null) {
      toast.error(t("docs.invalidJson"))
      return
    }
    const next = dashboardUrl(filterText)
    window.history.replaceState(null, "", next)
    const ok = await copyToClipboard(window.location.origin + next)
    if (ok) toast.success(t("dashboard.linkCopied"))
    else toast.error(t("common.copyFailed"))
  }

  const gridClass = columns > 0 ? "dashboard-grid-custom" : "lg:grid-cols-2 2xl:grid-cols-3"
  const gridStyle =
    columns > 0 ? ({ "--dashboard-cols": columns } as React.CSSProperties) : undefined
  const availableConnections = React.useMemo(
    () => connections.filter((connection) => connection.connected),
    [connections],
  )
  const firstConnection = connections.find((connection) => connection.connected) ?? connections[0]
  const showSkeleton = loading && charts.length === 0
  const noCharts = initialLoaded && !loading && charts.length === 0
  const allHidden = !loading && charts.length > 0 && visibleEntries.length === 0

  return (
    <div className="scrollbar-thin h-full min-h-0 overflow-auto">
      <div className="flex flex-wrap items-center gap-2 border-b p-4">
        <LayoutDashboard className="text-primary size-5" />
        <div className="min-w-48 flex-1">
          <h1 className="text-lg font-semibold">{t("dashboard.title")}</h1>
          <p className="text-muted-foreground text-xs">{t("dashboard.desc")}</p>
        </div>
        <Select value={activeId} onValueChange={selectDashboard} disabled={!dashboardsReady}>
          <SelectTrigger
            size="sm"
            className="w-44"
            aria-label={t("dashboard.title")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {dashboards.map((dashboard) => (
              <SelectItem key={dashboard.id} value={dashboard.id}>
                {dashboard.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => openNameDialog("create")}
          title={t("dashboard.newTitle")}
          aria-label={t("dashboard.newTitle")}
          disabled={!dashboardsReady || !canEditDashboard}
        >
          <Plus />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => openNameDialog("rename")}
          title={t("dashboard.renameTitle")}
          aria-label={t("dashboard.renameTitle")}
          disabled={!activeDashboard || !canEditDashboard}
        >
          <Pencil />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => setDeleting(true)}
          title={t("dashboard.deleteTitle", { name: activeDashboard?.name ?? "" })}
          aria-label={t("dashboard.deleteTitle", { name: activeDashboard?.name ?? "" })}
          disabled={!activeDashboard || !canEditDashboard}
        >
          <Trash2 />
        </Button>
        <Select
          value={columns === 0 ? "auto" : String(columns)}
          onValueChange={changeColumns}
          disabled={!dashboardsReady}
        >
          <SelectTrigger
            size="sm"
            className="w-28"
            aria-label={t("dashboard.columns")}
            title={t("dashboard.columns")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t("dashboard.columnsAuto")}</SelectItem>
            {Array.from({ length: 6 }, (_, index) => index + 1).map((value) => (
              <SelectItem key={value} value={String(value)}>
                {t("dashboard.columnsCount", { count: value })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={range === null ? "default" : String(range)}
          onValueChange={changeRange}
          disabled={!dashboardsReady}
        >
          <SelectTrigger size="sm" className="w-36" title={t("dashboard.rangeHint")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">{t("dashboard.rangeDefault")}</SelectItem>
            <SelectItem value="5">{t("chart.window.5m")}</SelectItem>
            <SelectItem value="15">{t("chart.window.15m")}</SelectItem>
            <SelectItem value="60">{t("chart.window.1h")}</SelectItem>
            <SelectItem value="1440">{t("chart.window.24h")}</SelectItem>
            <SelectItem value="10080">{t("chart.window.7d")}</SelectItem>
            <SelectItem value="0">{t("chart.window.all")}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={String(refreshSeconds)}
          onValueChange={changeRefresh}
          disabled={!dashboardsReady}
        >
          <SelectTrigger size="sm" className="w-32" aria-label={t("dashboard.refresh")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REFRESH_OPTIONS.map((seconds) => (
              <SelectItem key={seconds} value={String(seconds)}>
                {seconds === 0
                  ? t("dashboard.refreshOff")
                  : t("dashboard.refreshEvery", { seconds })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant={editing ? "secondary" : "outline"}
          size="sm"
          onClick={() => setEditing((value) => !value)}
          title={editing ? t("dashboard.doneEditing") : t("dashboard.editLayout")}
          disabled={!dashboardsReady || !canEditDashboard}
        >
          {editing ? <Check /> : <Pencil />}
          <span className="hidden sm:inline">
            {editing ? t("dashboard.doneEditing") : t("dashboard.editLayout")}
          </span>
        </Button>
        {hiddenCount > 0 ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => updateLayout(showAllDashboardCharts(layoutRef.current))}
            title={t("dashboard.showAll")}
          >
            <Eye /> {t("dashboard.hiddenCount", { count: hiddenCount })}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={() => void share()}>
          <Link2 /> {t("dashboard.share")}
        </Button>
        {saveState === "saving" ? (
          <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
            <Loader2 className="size-3 animate-spin" />
            {t("dashboard.saving")}
          </span>
        ) : null}
        {saveState === "saved" ? (
          <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
            <Check className="size-3" />
            {t("dashboard.saved")}
          </span>
        ) : null}
        {saveState === "error" ? (
          <Button
            variant="outline"
            size="sm"
            className="border-destructive/50 text-destructive h-7"
            onClick={() => void flushSave(dashboardsRef.current)}
            title={saveError ?? undefined}
          >
            <AlertTriangle className="size-3.5" />
            {t("dashboard.saveRetry")}
          </Button>
        ) : null}
        {lastRefreshed ? (
          <span className="text-muted-foreground text-[11px]">
            {t("dashboard.updatedAt", { time: new Date(lastRefreshed).toLocaleTimeString() })}
          </span>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setRefreshSignal((value) => value + 1)
            void load()
          }}
          disabled={loading}
        >
          {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} {t("common.refresh")}
        </Button>
      </div>

      {editing ? (
        <div className="text-muted-foreground border-b px-4 py-2 text-xs">
          {t("dashboard.layoutHint")}
          {hiddenCount > 0 ? ` · ${t("dashboard.hiddenCount", { count: hiddenCount })}` : ""}
        </div>
      ) : null}

      {!canEditDashboard ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200">
          {t("dashboard.readOnlyHint")}
        </div>
      ) : null}

      <div className="border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium">{t("dashboard.filter")}</span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => setAnalysisOpen(true)}
            >
              <GitMerge /> {t("dashboard.analysis")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => setBuilderOpen(true)}
            >
              <ListFilter /> {t("dashboard.builder")}
            </Button>
          </div>
        </div>
        <ChartFilterBox
          value={filterText}
          onChange={setFilterText}
          parsed={parsed}
        />
      </div>

      {connectionErrors.length > 0 ? (
        <div className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 flex flex-wrap items-start gap-2 border-b px-4 py-2 text-xs">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">{t("dashboard.connectionErrors")}</p>
            {connectionErrors.map((error) => (
              <p key={error.connectionId} className="truncate" title={error.message}>
                {error.name}: {error.message}
              </p>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {t("dashboard.retry")}
          </Button>
        </div>
      ) : null}

      {loading && charts.length === 0 ? (
        <div className="text-muted-foreground flex h-64 items-center justify-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" /> {t("common.loading")}
        </div>
      ) : null}

      {noCharts ? (
        <DashboardNoCharts
          connections={connections}
          firstConnection={firstConnection}
          onOpenConnection={onOpenConnection}
          onNewConnection={onNewConnection}
        />
      ) : null}

      {allHidden ? (
        <DashboardAllHidden
          onShowAll={() => updateLayout(showAllDashboardCharts(layoutRef.current))}
        />
      ) : null}

      {showSkeleton ? (
        <div className={`dashboard-grid grid gap-3 p-4 ${gridClass}`} style={gridStyle}>
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="bg-muted/30 h-[300px] animate-pulse rounded-lg border" />
          ))}
        </div>
      ) : null}

      {!showSkeleton && !noCharts && !allHidden ? (
        <div className={`dashboard-grid grid gap-3 p-4 ${gridClass}`} style={gridStyle}>
          {visibleEntries.map(({ chart, key }, index) => (
            <DashboardChartCard
              key={key}
              chart={chart}
              chartKey={key}
              index={index}
              total={visibleEntries.length}
              layout={layout}
              columns={columns}
              editing={editing}
              parsedFilter={parsed}
              filterValid={parsed !== null}
              refreshSignal={refreshSignal}
              range={range}
              onMove={move}
              onReorder={reorder}
              onChangeSize={resize}
              onToggleHidden={toggleHidden}
              onOpenChart={onOpenChart}
              onEditSource={setSourceEditing}
            />
          ))}
        </div>
      ) : null}

      {builderOpen ? (
        <React.Suspense fallback={null}>
          <DashboardFilterBuilder
            open
            onOpenChange={setBuilderOpen}
            value={filterText}
            fields={fieldSuggestions}
            onApply={(next) => {
              setFilterText(next)
              setDebounced(next)
            }}
          />
        </React.Suspense>
      ) : null}

      <DashboardNameDialog
        dialog={nameDialog}
        onOpenChange={(open) => {
          if (!open) setNameDialog(null)
        }}
        onValueChange={(value) =>
          setNameDialog((current) => (current ? { ...current, value } : current))
        }
        onSubmit={(event) => void submitName(event)}
      />

      <DashboardDeleteConfirm
        open={deleting}
        onOpenChange={setDeleting}
        name={activeDashboard?.name ?? ""}
        onConfirm={() => void deleteActive()}
      />

      <DashboardSourceDialog
        open={sourceEditing !== null}
        chart={sourceEditing}
        connections={availableConnections}
        saving={sourceSaving}
        onOpenChange={(open) => {
          if (!open && !sourceSaving) setSourceEditing(null)
        }}
        onSave={(connectionId, database, collection) =>
          void changeChartSource(connectionId, database, collection)
        }
      />

      <DashboardCrossSourceDialog
        open={analysisOpen}
        connections={availableConnections}
        onOpenChange={setAnalysisOpen}
      />
    </div>
  )
}
