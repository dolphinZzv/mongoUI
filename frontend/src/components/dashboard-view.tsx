import * as React from "react"
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  Database,
  Eye,
  EyeOff,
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
import { ChartView } from "@/components/chart-view"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ApiError, api } from "@/lib/api"
import { copyToClipboard } from "@/lib/clipboard"
import { useChartFilter } from "@/hooks/useChartFilter"
import { useI18n } from "@/lib/i18n"
import { collectionLabel, databaseLabel, useAliases } from "@/lib/aliases"
import {
  dashboardChartKey,
  dashboardChartSpan,
  isDashboardChartHidden,
  moveDashboardChart,
  normalizeDashboardOrder,
  readDashboardLayout,
  setDashboardChartSpan,
  showAllDashboardCharts,
  toggleDashboardChartHidden,
  type DashboardChartSpan,
  type DashboardLayout,
} from "@/lib/dashboardLayout"
import { cn } from "@/lib/utils"
import type { SavedChartView } from "@/lib/chart"
import type { Connection, DashboardConfig, Selection } from "@/lib/types"

interface DashboardViewProps {
  connections: Connection[]
  onOpenChart: (selection: Selection, chart: SavedChartView) => void
  onOpenConnection?: (connectionId: string) => void
  onNewConnection?: () => void
}

interface DashboardChart {
  connection: Connection
  scope: string
  view: SavedChartView
}

interface DashboardEntry {
  chart: DashboardChart
  key: string
}

interface ConnectionError {
  connectionId: string
  name: string
  message: string
}

const DashboardFilterBuilder = React.lazy(() =>
  import("@/components/dashboard-filter-builder").then((m) => ({
    default: m.DashboardFilterBuilder,
  })),
)

const REFRESH_OPTIONS = [0, 30, 60, 300] as const
const RANGE_OPTIONS = [0, 5, 15, 60, 1440, 10080] as const
const SAVE_DELAY_MS = 450

function readRefreshValue(raw: string | null): number {
  const value = Number(raw)
  return (REFRESH_OPTIONS as readonly number[]).includes(value) ? value : 0
}

function readInitialFilter() {
  return new URLSearchParams(window.location.search).get("filter") ?? "{}"
}

function readInitialRefresh() {
  return readRefreshValue(new URLSearchParams(window.location.search).get("refresh"))
}

function readInitialRange(): number | null {
  const raw = new URLSearchParams(window.location.search).get("range")
  if (raw === null || raw === "" || raw === "default") return null
  const value = Number(raw)
  return (RANGE_OPTIONS as readonly number[]).includes(value) ? value : null
}

function normalizeRange(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null
  return (RANGE_OPTIONS as readonly number[]).includes(value) ? value : null
}

function layoutFromDashboard(dashboard: DashboardConfig): DashboardLayout {
  const spans: Record<string, DashboardChartSpan> = {}
  for (const [key, value] of Object.entries(dashboard.spans ?? {})) {
    if (value === 1 || value === 2 || value === 3) spans[key] = value
  }
  return {
    order: Array.isArray(dashboard.order) ? dashboard.order : [],
    spans,
    hidden: Array.isArray(dashboard.hidden) ? dashboard.hidden : [],
  }
}

function parseFilter(text: string): unknown | null {
  try {
    const value = JSON.parse(text.trim() || "{}")
    return value && typeof value === "object" && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function mergeFilters(baseText: string | undefined, shared: unknown): unknown {
  const base = parseFilter(baseText ?? "{}")
  if (base === null) return {}
  if (!shared || Object.keys(shared as Record<string, unknown>).length === 0) return base
  if (!base || Object.keys(base as Record<string, unknown>).length === 0) return shared
  return { $and: [base, shared] }
}

function isEmptyFilter(value: unknown) {
  return !value || Object.keys(value as Record<string, unknown>).length === 0
}

function newDashboardId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `dashboard-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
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
  const aliases = useAliases()
  const { filterText, setFilterText, debounced, setDebounced, parsed } =
    useChartFilter(readInitialFilter())
  const [charts, setCharts] = React.useState<DashboardChart[]>([])
  const [connectionErrors, setConnectionErrors] = React.useState<ConnectionError[]>([])
  const [loading, setLoading] = React.useState(false)
  const [refreshSeconds, setRefreshSeconds] = React.useState(readInitialRefresh)
  const [range, setRange] = React.useState<number | null>(readInitialRange)
  const [refreshSignal, setRefreshSignal] = React.useState(0)
  const [layout, setLayout] = React.useState<DashboardLayout>(readDashboardLayout)
  const [editing, setEditing] = React.useState(false)
  const [builderOpen, setBuilderOpen] = React.useState(false)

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
  const saveInFlightRef = React.useRef(false)
  const bootstrapSaveRef = React.useRef<Promise<unknown> | null>(null)
  const queuedSaveRef = React.useRef<DashboardConfig[] | null>(null)
  const pendingSaveRef = React.useRef<DashboardConfig[] | null>(null)
  const saveTimerRef = React.useRef<number | null>(null)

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
    hidden: layoutRef.current.hidden,
    filter: debounced,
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
    setFilterText(filter)
    setDebounced(filter)
    lastSavedFilterRef.current = filter
    setRefreshSeconds(refresh)
    setRange(nextRange)
  }

  const persistDashboards = async (next: DashboardConfig[]): Promise<boolean> => {
    if (!dashboardsReady) return false
    try {
      const saved = await api.saveDashboards(next, versionRef.current)
      versionRef.current = saved.version ?? 0
      return true
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error(t("dashboard.conflict"))
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        pendingSaveRef.current = null
        queuedSaveRef.current = null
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
      } else {
        toast.error(err instanceof Error ? err.message : t("dashboard.saveFailed"))
      }
      return false
    }
  }

  const flushSave = async (next: DashboardConfig[]): Promise<boolean> => {
    // A newer explicit save supersedes any queued/debounced one.
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    pendingSaveRef.current = null
    if (bootstrapSaveRef.current) {
      await bootstrapSaveRef.current
    }
    if (saveInFlightRef.current) {
      queuedSaveRef.current = next
      return false
    }
    saveInFlightRef.current = true
    let saved = false
    try {
      saved = await persistDashboards(next)
    } finally {
      saveInFlightRef.current = false
      const queued = queuedSaveRef.current
      queuedSaveRef.current = null
      if (saved && queued) void flushSave(queued)
      if (!saved) queuedSaveRef.current = null
    }
    return saved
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
          list.find((dashboard) => dashboard.id === urlId) ?? list[0]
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
            .catch(() => undefined)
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
    setLoading(true)
    try {
      const results = await Promise.all(
        connections.map(async (connection) => {
          if (!connection.connected) {
            return { charts: [] as DashboardChart[], error: null as ConnectionError | null }
          }
          try {
            const res = await api.getConnectionChartViews(connection.id)
            const charts = Object.entries(res.scopes ?? {}).flatMap(([scope, views]) =>
              views
                .filter((view) => view.pinned)
                .map((view) => ({ connection, scope, view })),
            )
            return { charts, error: null as ConnectionError | null }
          } catch (err) {
            return {
              charts: [] as DashboardChart[],
              error: {
                connectionId: connection.id,
                name: connection.name,
                message: err instanceof Error ? err.message : t("dashboard.loadFailed"),
              } as ConnectionError,
            }
          }
        }),
      )
      if (request === requestRef.current) {
        setCharts(results.flatMap((result) => result.charts))
        setConnectionErrors(
          results.flatMap((result) => (result.error ? [result.error] : [])),
        )
      }
    } finally {
      if (request === requestRef.current) setLoading(false)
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
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setRefreshSignal((value) => value + 1)
    }, refreshSeconds * 1000)
    return () => window.clearInterval(timer)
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
    patchActive({ order: next.order, spans: next.spans, hidden: next.hidden })
  }
  const move = (key: string, delta: number) => {
    updateLayout(moveDashboardChart(layoutRef.current, keys, key, delta))
  }
  const changeSpan = (key: string, value: string) => {
    const span = Number(value) as DashboardChartSpan
    updateLayout(setDashboardChartSpan(layoutRef.current, key, span))
  }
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

  const submitName = (event: React.FormEvent) => {
    event.preventDefault()
    if (!nameDialog) return
    const name = nameDialog.value.trim()
    if (!name) return
    commitFilter()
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
      void flushSave(next)
      toast.success(t("dashboard.created", { name }))
    } else {
      const next = dashboardsRef.current.map((dashboard) =>
        dashboard.id === activeIdRef.current ? { ...dashboard, name } : dashboard,
      )
      dashboardsRef.current = next
      setDashboards(next)
      void flushSave(next)
      toast.success(t("dashboard.renamed"))
    }
    setNameDialog(null)
  }

  const deleteActive = async () => {
    commitFilter()
    const current = dashboardsRef.current.find(
      (dashboard) => dashboard.id === activeIdRef.current,
    )
    if (!current) return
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
    const saved = await flushSave(next)
    setDeleting(false)
    if (saved) toast.success(t("dashboard.deleted", { name: current.name }))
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

  const firstConnection = connections.find((connection) => connection.connected) ?? connections[0]
  const noCharts = !loading && charts.length === 0
  const allHidden = !loading && charts.length > 0 && visibleEntries.length === 0

  return (
    <div className="scrollbar-thin h-full min-h-0 overflow-auto">
      <div className="flex flex-wrap items-center gap-2 border-b p-4">
        <LayoutDashboard className="text-primary size-5" />
        <div className="min-w-0 flex-1">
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

      <div className="border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium">{t("dashboard.filter")}</span>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px]"
            onClick={() => setBuilderOpen(true)}
          >
            <ListFilter /> {t("dashboard.builder")}
          </Button>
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
        <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-16 text-center">
          <BarChart3 className="text-muted-foreground size-10" />
          <h2 className="text-base font-semibold">{t("dashboard.emptyTitle")}</h2>
          <p className="text-muted-foreground text-sm">
            {connections.length === 0 ? t("dashboard.noConnections") : t("dashboard.empty")}
          </p>
          <ol className="mt-2 w-full space-y-2 text-left text-sm">
            {[1, 2, 3].map((step) => (
              <li key={step} className="flex items-start gap-2">
                <span className="bg-muted text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium">
                  {step}
                </span>
                <span>{t(`dashboard.emptyStep${step}`)}</span>
              </li>
            ))}
          </ol>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {firstConnection && onOpenConnection ? (
              <Button onClick={() => onOpenConnection(firstConnection.id)}>
                <Database /> {t("dashboard.openConnection", { name: firstConnection.name })}
              </Button>
            ) : null}
            {connections.length === 0 && onNewConnection ? (
              <Button onClick={onNewConnection}>
                <Plus /> {t("dashboard.newConnection")}
              </Button>
            ) : null}
          </div>
          {firstConnection && !firstConnection.connected ? (
            <p className="text-muted-foreground text-xs">{t("dashboard.connectHint")}</p>
          ) : null}
        </div>
      ) : null}

      {allHidden ? (
        <div className="text-muted-foreground flex h-64 flex-col items-center justify-center gap-3 text-sm">
          <EyeOff className="size-8" />
          <p>{t("dashboard.allHidden")}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => updateLayout(showAllDashboardCharts(layoutRef.current))}
          >
            <Eye /> {t("dashboard.showAll")}
          </Button>
        </div>
      ) : null}

      {!noCharts && !allHidden ? (
        <div className="grid gap-3 p-4 lg:grid-cols-2 2xl:grid-cols-3">
          {visibleEntries.map(({ chart, key }, index) => {
            const { connection, scope, view } = chart
            const [, database, collection] = scope.split("::")
            if (!database || !collection) return null
            const span = dashboardChartSpan(layout, key)
            const hidden = isDashboardChartHidden(layout, key)
            return (
              <div
                key={key}
                className={cn(
                  "rounded-lg border p-2 transition-opacity",
                  hidden && "opacity-60",
                  span === 3
                    ? "lg:col-span-2 2xl:col-span-3"
                    : span === 2
                      ? "lg:col-span-2 2xl:col-span-2"
                      : "",
                )}
              >
                <div className="mb-1 flex flex-wrap items-center gap-1.5 px-1">
                  <BarChart3 className="text-muted-foreground size-4 shrink-0" />
                  <span className="min-w-0 max-w-full truncate text-sm font-medium">
                    {view.name}
                  </span>
                  {hidden ? (
                    <Badge variant="outline" className="px-1 py-0 text-[9px]">
                      {t("dashboard.hidden")}
                    </Badge>
                  ) : null}
                  <span className="text-muted-foreground hidden max-w-48 truncate text-xs sm:block">
                    {connection.name} · {databaseLabel(aliases, connection.id, database)}.
                    {collectionLabel(aliases, connection.id, database, collection)}
                  </span>
                  {editing ? (
                    <div className="ml-auto flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={index === 0}
                        onClick={() => move(key, -1)}
                        title={t("dashboard.moveUp")}
                        aria-label={t("dashboard.moveUp")}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={index === visibleEntries.length - 1}
                        onClick={() => move(key, 1)}
                        title={t("dashboard.moveDown")}
                        aria-label={t("dashboard.moveDown")}
                      >
                        <ArrowDown />
                      </Button>
                      <Select value={String(span)} onValueChange={(value) => changeSpan(key, value)}>
                        <SelectTrigger
                          size="sm"
                          className="h-7 w-20 text-[11px]"
                          aria-label={t("dashboard.width")}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1">{t("dashboard.width1")}</SelectItem>
                          <SelectItem value="2">{t("dashboard.width2")}</SelectItem>
                          <SelectItem value="3">{t("dashboard.width3")}</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => toggleHidden(key)}
                        title={hidden ? t("dashboard.showChart") : t("dashboard.hideChart")}
                        aria-label={hidden ? t("dashboard.showChart") : t("dashboard.hideChart")}
                      >
                        {hidden ? <Eye /> : <EyeOff />}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-6 px-2 text-[11px]"
                      onClick={() =>
                        onOpenChart(
                          { kind: "collection", connectionId: connection.id, database, collection },
                          view,
                        )
                      }
                    >
                      {t("chart.openShort")}
                    </Button>
                  )}
                </div>
                <ChartView
                  compact
                  documents={[]}
                  columns={[]}
                  connectionId={connection.id}
                  database={database}
                  collection={collection}
                  filter={mergeFilters(view.filter, parsed)}
                  filterValid={parsed !== null}
                  initialConfig={view.config}
                  refreshSignal={refreshSignal}
                  liveWindowOverride={range}
                  height={220}
                />
              </div>
            )
          })}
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

      <Dialog
        open={nameDialog !== null}
        onOpenChange={(open) => {
          if (!open) setNameDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {nameDialog?.mode === "rename"
                ? t("dashboard.renameTitle")
                : t("dashboard.newTitle")}
            </DialogTitle>
            <DialogDescription>{t("dashboard.nameDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitName} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="dashboard-name">{t("dashboard.nameLabel")}</Label>
              <Input
                id="dashboard-name"
                value={nameDialog?.value ?? ""}
                onChange={(event) =>
                  setNameDialog((current) =>
                    current ? { ...current, value: event.target.value } : current,
                  )
                }
                placeholder={t("dashboard.namePlaceholder")}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setNameDialog(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={!nameDialog?.value.trim()}>
                {nameDialog?.mode === "rename" ? <Check /> : <Plus />}
                {nameDialog?.mode === "rename" ? t("common.save") : t("common.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("dashboard.deleteTitle", { name: activeDashboard?.name ?? "" })}
        description={t("dashboard.deleteDesc")}
        confirmLabel={t("common.delete")}
        confirmText={activeDashboard?.name}
        onConfirm={deleteActive}
      />
    </div>
  )
}
