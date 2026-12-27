import * as React from "react"
import { toast } from "sonner"

import { ApiError, api } from "@/lib/api"
import { chartViewMatches, quickPinViewId, quickPinViewName } from "@/lib/chartPin"
import { readSavedChartViews } from "@/lib/chartViewPrefs"
import { useI18n } from "@/lib/i18n"
import { normalizeChartConfig, type ChartConfig, type SavedChartView } from "@/lib/chart"

export interface ChartPinResult {
  ok: boolean
  pinned: boolean
  action: "pinned" | "unpinned" | "unchanged"
  dashboard: string
  scope?: string
  chartId?: string
  name?: string
  config: ChartConfig
  filter: string
  error?: string
}

interface UseChartViewsOptions {
  scope?: string
  storageKey?: string
  collection?: string
  config: ChartConfig
  setConfig: React.Dispatch<React.SetStateAction<ChartConfig>>
  setHidden: React.Dispatch<React.SetStateAction<Set<string>>>
  currentFilter?: string
  onApplyFilterText?: (filter: string) => void
}

export function useChartViews({
  scope,
  storageKey,
  collection,
  config,
  setConfig,
  setHidden,
  currentFilter,
  onApplyFilterText,
}: UseChartViewsOptions) {
  const { t } = useI18n()
  const viewsKey = storageKey ? `mongoui-chart-views:${storageKey}` : ""
  const [views, setViews] = React.useState<SavedChartView[]>(() => readSavedChartViews(viewsKey))
  const [teamViews, setTeamViews] = React.useState<SavedChartView[]>([])
  const [teamVersion, setTeamVersion] = React.useState(0)
  const [teamViewsReady, setTeamViewsReady] = React.useState(false)
  const [viewsOpen, setViewsOpen] = React.useState(false)
  const [viewName, setViewName] = React.useState("")
  const [shareView, setShareView] = React.useState(false)
  const [pinView, setPinView] = React.useState(false)
  const [pinning, setPinning] = React.useState(false)

  React.useEffect(() => {
    if (!viewsKey) return
    try {
      localStorage.setItem(viewsKey, JSON.stringify(views))
    } catch {
      /* storage may be unavailable */
    }
  }, [views, viewsKey])

  React.useEffect(() => {
    if (!scope) {
      setTeamViews([])
      setTeamViewsReady(false)
      return
    }
    let cancelled = false
    setTeamViewsReady(false)
    void api
      .getChartViews(scope)
      .then((result) => {
        if (cancelled) return
        setTeamViews(Array.isArray(result.views) ? result.views : [])
        setTeamVersion(result.version ?? 0)
        setTeamViewsReady(true)
      })
      .catch(() => {
        if (!cancelled) setTeamViewsReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [scope])

  const persistTeamViews = async (next: SavedChartView[]): Promise<boolean> => {
    if (!scope) {
      toast.error(t("chart.pinNoScope"))
      return false
    }
    if (!teamViewsReady) {
      toast.error(t("chart.viewsLoading"))
      return false
    }
    try {
      const saved = await api.saveChartViews(scope, next, teamVersion)
      setTeamViews(saved.views)
      setTeamVersion(saved.version)
      return true
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error(t("chart.viewConflict"))
        const latest = await api.getChartViews(scope).catch(() => null)
        if (latest) {
          setTeamViews(latest.views ?? [])
          setTeamVersion(latest.version ?? 0)
        }
      } else {
        toast.error(err instanceof Error ? err.message : t("chart.viewSaveFailed"))
      }
      return false
    }
  }

  const filterTextForView = currentFilter ?? "{}"
  const pinnedView = React.useMemo(
    () => teamViews.find((view) => chartViewMatches(view, config, filterTextForView)),
    [teamViews, config, filterTextForView],
  )
  const quickPinName = React.useMemo(
    () => quickPinViewName(config, collection, t("chart.title")),
    [config, collection, t],
  )
  const quickPinId = React.useMemo(
    () => quickPinViewId(scope ?? "", config, filterTextForView),
    [scope, config, filterTextForView],
  )

  const saveView = async () => {
    const name = viewName.trim()
    if (!name) return
    const view: SavedChartView = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      config,
      filter: currentFilter,
      pinned: shareView && pinView,
      shared: shareView,
    }
    if (shareView && scope) {
      if (!(await persistTeamViews([...teamViews, view]))) return
      toast.success(t("chart.viewSaved"))
    } else {
      setViews((prev) => [...prev, view])
      toast.success(t("chart.viewSaved"))
    }
    setViewName("")
    setPinView(false)
    setViewsOpen(false)
  }

  const applyView = (view: SavedChartView) => {
    setConfig(normalizeChartConfig(view.config))
    setHidden(new Set())
    if (view.filter && onApplyFilterText) onApplyFilterText(view.filter)
    setViewsOpen(false)
  }

  const deleteView = async (view: SavedChartView) => {
    if (view.shared && scope) {
      await persistTeamViews(teamViews.filter((item) => item.id !== view.id))
      return
    }
    setViews((prev) => prev.filter((item) => item.id !== view.id))
  }

  // One-click pin: reuses a deterministic view for the same config/filter, and
  // unpins every matching view when the chart is already on the dashboard.
  const togglePin = async (): Promise<ChartPinResult> => {
    const targetId = pinnedView?.id ?? quickPinId
    const targetName = pinnedView?.name ?? quickPinName
    const base = {
      dashboard: "default",
      scope,
      chartId: targetId,
      name: targetName,
      pinned: Boolean(pinnedView),
      action: "unchanged" as const,
      config,
      filter: filterTextForView,
    }
    if (!scope) {
      const error = t("chart.pinNoScope")
      toast.error(error)
      return { ...base, ok: false, action: "unchanged", pinned: false, error }
    }
    if (pinning) {
      return { ...base, ok: false, action: "unchanged", error: t("chart.pinBusy") }
    }
    setPinning(true)
    try {
      if (pinnedView) {
        const next = teamViews.map((view) =>
          chartViewMatches(view, config, filterTextForView)
            ? { ...view, pinned: false, shared: true }
            : view,
        )
        if (await persistTeamViews(next)) {
          toast.success(t("chart.unpinnedFromDashboard"))
          return { ...base, ok: true, pinned: false, action: "unpinned" }
        }
        return { ...base, ok: false, pinned: true, action: "unchanged", error: t("chart.viewSaveFailed") }
      }
      const existing = teamViews.find((view) => view.id === quickPinId)
      const view: SavedChartView = {
        id: quickPinId,
        name: existing?.name || quickPinName,
        config,
        filter: filterTextForView,
        pinned: true,
        shared: true,
      }
      const next = existing
        ? teamViews.map((item) => (item.id === quickPinId ? view : item))
        : [...teamViews, view]
      if (await persistTeamViews(next)) {
        toast.success(t("chart.pinnedToDashboard"))
        return { ...base, ok: true, pinned: true, action: "pinned" }
      }
      return { ...base, ok: false, pinned: false, action: "unchanged", error: t("chart.viewSaveFailed") }
    } finally {
      setPinning(false)
    }
  }

  // Pin/unpin an existing saved view from the views list. A local view is
  // promoted into a shared team view the first time it is pinned.
  const toggleViewPin = async (view: SavedChartView) => {
    if (pinning) return
    setPinning(true)
    try {
      if (view.shared && scope) {
        const target = !view.pinned
        const next = teamViews.map((item) =>
          item.id === view.id ? { ...item, pinned: target, shared: true } : item,
        )
        if (await persistTeamViews(next)) {
          toast.success(
            target
              ? t("chart.pinnedToDashboard")
              : t("chart.unpinnedFromDashboard"),
          )
        }
        return
      }
      if (!scope) {
        toast.error(t("chart.pinNoScope"))
        return
      }
      const promoted: SavedChartView = {
        ...view,
        id: `shared-${view.id}-${Date.now().toString(36)}`,
        shared: true,
        pinned: true,
      }
      if (await persistTeamViews([...teamViews, promoted])) {
        setViews((prev) => prev.filter((item) => item.id !== view.id))
        toast.success(t("chart.pinnedToDashboard"))
      }
    } finally {
      setPinning(false)
    }
  }

  const allViews = React.useMemo(
    () => [
      ...teamViews.map((view) => ({ ...view, shared: true })),
      ...views.map((view) => ({ ...view, shared: false })),
    ],
    [teamViews, views],
  )

  return {
    views,
    teamViews,
    teamViewsReady,
    viewsOpen,
    setViewsOpen,
    viewName,
    setViewName,
    shareView,
    setShareView,
    pinView,
    setPinView,
    pinning,
    pinnedView,
    quickPinName,
    quickPinId,
    saveView,
    applyView,
    deleteView,
    togglePin,
    toggleViewPin,
    allViews,
  }
}
