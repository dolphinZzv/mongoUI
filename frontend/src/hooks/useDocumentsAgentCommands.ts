import * as React from "react"
import { toast } from "sonner"

import {
  listAgentCommands,
  registerAgentCommand,
  type AgentCommandHandler,
} from "@/lib/agentCommands"
import {
  normalizeChartConfig,
  suggestChartConfig,
  type ChartConfig,
} from "@/lib/chart"
import { mergeFilterText } from "@/lib/filterMerge"
import { newViewId, type SavedView } from "@/lib/savedViews"
import type { FindResult, MongoDocument } from "@/lib/types"

interface DocumentsAgentCommandsOptions {
  connectionId: string
  database: string
  collection: string
  filter: string
  sort: string
  projection: string
  limit: number
  skip: number
  readOnly: boolean
  selected: Set<string>
  allColumns: string[]
  documents: MongoDocument[]
  chartOpen: boolean
  chartFilter: string
  chartConfig: ChartConfig | undefined
  visualizeOpen: boolean
  visualizeConfig: ChartConfig | undefined
  selectedColumns: Set<string>
  load: (opts?: {
    filter?: string
    sort?: string
    projection?: string
    limit?: number
    skip?: number
  }) => Promise<FindResult | null>
  setFilter: React.Dispatch<React.SetStateAction<string>>
  setSort: React.Dispatch<React.SetStateAction<string>>
  setProjection: React.Dispatch<React.SetStateAction<string>>
  setLimit: React.Dispatch<React.SetStateAction<number>>
  setChartFilter: React.Dispatch<React.SetStateAction<string>>
  setChartConfig: React.Dispatch<React.SetStateAction<ChartConfig | undefined>>
  setChartOpen: React.Dispatch<React.SetStateAction<boolean>>
  setVisualizeOpen: React.Dispatch<React.SetStateAction<boolean>>
  setChartRefreshSignal: React.Dispatch<React.SetStateAction<number>>
  setViews: React.Dispatch<React.SetStateAction<SavedView[]>>
  t: (key: string, params?: Record<string, string | number>) => string
}

/** Registers page-level semantic UI commands for the built-in AI agent. */
export function useDocumentsAgentCommands({
  connectionId,
  database,
  collection,
  filter,
  sort,
  projection,
  limit,
  skip,
  readOnly,
  selected,
  allColumns,
  documents,
  chartOpen,
  chartFilter,
  chartConfig,
  visualizeOpen,
  visualizeConfig,
  selectedColumns,
  load,
  setFilter,
  setSort,
  setProjection,
  setLimit,
  setChartFilter,
  setChartConfig,
  setChartOpen,
  setVisualizeOpen,
  setChartRefreshSignal,
  setViews,
  t,
}: DocumentsAgentCommandsOptions) {
  // Expose semantic UI actions to the built-in agent (bottom chat dock).
  React.useEffect(() => {
    const owner = `documents:${connectionId}:${database}:${collection}`
    const register = (name: string, handler: AgentCommandHandler) =>
      registerAgentCommand(name, handler, { scope: "page", owner })
    const applyFilter = async (next: string) => {
      setFilter(next)
      return await load({ skip: 0, filter: next })
    }
    const cleanups = [
      register("context.get", () => ({
        connectionId,
        database,
        collection,
        commands: listAgentCommands(),
        tab: "documents",
        filter,
        sort,
        projection,
        limit,
        skip,
        readOnly,
        columns: allColumns,
        selectedIds: Array.from(selected).map((raw) => {
          try {
            return JSON.parse(raw)
          } catch {
            return raw
          }
        }),
      })),
      register("filter.apply", async (args) => {
        const raw = args.filter
        const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? {}, null, 2)
        const parsed = JSON.parse(text.trim() || "{}")
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("filter must be a JSON object")
        }
        const next = JSON.stringify(parsed, null, 2)
        const result = await applyFilter(next)
        return {
          applied: true,
          filter: parsed,
          count: result?.documents.length ?? 0,
          total: result?.total,
          hasMore: result?.hasMore,
        }
      }),
      register("filter.append", async (args) => {
        const condition = args.filter ?? args.condition
        if (!condition || typeof condition !== "object" || Array.isArray(condition)) {
          throw new Error("condition must be a JSON object")
        }
        const next = mergeFilterText(filter, condition as Record<string, unknown>)
        const result = await applyFilter(next)
        return {
          applied: true,
          filter: JSON.parse(next),
          count: result?.documents.length ?? 0,
          total: result?.total,
          hasMore: result?.hasMore,
        }
      }),
      register("query.run", async (args) => {
        const nextFilter =
          typeof args.filter === "string"
            ? args.filter
            : args.filter && typeof args.filter === "object"
              ? JSON.stringify(args.filter, null, 2)
              : filter
        const nextSort =
          typeof args.sort === "string"
            ? args.sort
            : args.sort && typeof args.sort === "object"
              ? JSON.stringify(args.sort)
              : sort
        const nextProjection =
          typeof args.projection === "string"
            ? args.projection
            : args.projection && typeof args.projection === "object"
              ? JSON.stringify(args.projection)
              : projection
        const nextLimit =
          typeof args.limit === "number" ? Math.max(1, Math.floor(args.limit)) : limit
        const nextSkip =
          typeof args.skip === "number" ? Math.max(0, Math.floor(args.skip)) : 0
        setFilter(nextFilter)
        setSort(nextSort)
        setProjection(nextProjection)
        setLimit(nextLimit)
        const result = await load({
          filter: nextFilter,
          sort: nextSort,
          projection: nextProjection,
          limit: nextLimit,
          skip: nextSkip,
        })
        return {
          ran: true,
          filter: nextFilter,
          sort: nextSort,
          projection: nextProjection,
          limit: nextLimit,
          skip: nextSkip,
          count: result?.documents.length ?? 0,
          total: result?.total,
          hasMore: result?.hasMore,
        }
      }),
      register("chart.open", (args) => {
        const rawFilter = args.filter
        const nextFilter =
          typeof rawFilter === "string"
            ? rawFilter
            : rawFilter && typeof rawFilter === "object"
              ? JSON.stringify(rawFilter, null, 2)
              : chartOpen
                ? chartFilter
                : filter
        const base = chartConfig ?? suggestChartConfig(documents, allColumns)
        let nextConfig = base
        if (args.config !== undefined) {
          if (!args.config || typeof args.config !== "object" || Array.isArray(args.config)) {
            throw new Error("chart config must be an object")
          }
          nextConfig = normalizeChartConfig({
            ...base,
            ...(args.config as Partial<ChartConfig>),
          })
        }
        setChartFilter(nextFilter)
        setChartConfig(nextConfig)
        setChartOpen(true)
        return {
          opened: true,
          config: nextConfig,
          filter: nextFilter,
        }
      }),
      register("chart.update", (args) => {
        if (args.config !== undefined && (!args.config || typeof args.config !== "object" || Array.isArray(args.config))) {
          throw new Error("chart config must be an object")
        }
        const base = chartConfig ?? suggestChartConfig(documents, allColumns)
        const nextConfig =
          args.config !== undefined
            ? normalizeChartConfig({ ...base, ...(args.config as Partial<ChartConfig>) })
            : base
        let nextFilter = chartOpen ? chartFilter : filter
        if (args.filter !== undefined) {
          nextFilter =
            typeof args.filter === "string"
              ? args.filter
              : JSON.stringify(args.filter ?? {}, null, 2)
        }
        setChartFilter(nextFilter)
        setChartConfig(nextConfig)
        setChartOpen(true)
        return { updated: true, open: true, config: nextConfig, filter: nextFilter }
      }),
      register("chart.get", () => ({
        open: chartOpen || visualizeOpen,
        dialogOpen: chartOpen,
        panelOpen: visualizeOpen,
        config: chartConfig ?? visualizeConfig ?? suggestChartConfig(documents, allColumns),
        filter: chartOpen ? chartFilter : filter,
        columns: allColumns,
        selectedColumns: [...selectedColumns],
      })),
      register("chart.close", () => {
        setChartOpen(false)
        setChartConfig(undefined)
        setVisualizeOpen(false)
        return { closed: true }
      }),
      register("chart.refresh", () => {
        setChartRefreshSignal((value) => value + 1)
        return { refreshed: true, open: chartOpen || visualizeOpen }
      }),
      register("chart.drilldown", (args) => {
        const condition = args.filter ?? args.condition
        if (!condition || typeof condition !== "object" || Array.isArray(condition)) {
          throw new Error("condition must be a JSON object")
        }
        const base = chartOpen ? chartFilter : filter
        const next = mergeFilterText(base, condition as Record<string, unknown>)
        setChartFilter(next)
        setChartOpen(true)
        return { applied: true, filter: JSON.parse(next) }
      }),
      register("view.save", (args) => {
        const requested = typeof args.name === "string" ? args.name.trim() : ""
        const name = requested || `AI view ${new Date().toLocaleString()}`
        setViews((prev) => [
          ...prev,
          {
            id: newViewId(),
            name,
            filter: filter.trim() || "{}",
            sort,
            projection,
            limit,
          },
        ])
        toast.success(t("views.saved", { name }))
        return { saved: true, name }
      }),
      register("selection.get", () => ({
        ids: Array.from(selected).map((raw) => {
          try {
            return JSON.parse(raw)
          } catch {
            return raw
          }
        }),
        count: selected.size,
      })),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [
    connectionId,
    database,
    collection,
    filter,
    sort,
    projection,
    limit,
    skip,
    readOnly,
    selected,
    allColumns,
    load,
    setFilter,
    setSort,
    setProjection,
    setLimit,
    setChartFilter,
    setChartConfig,
    setChartOpen,
    setViews,
    chartOpen,
    chartFilter,
    chartConfig,
    visualizeOpen,
    visualizeConfig,
    selectedColumns,
    t,
  ])
}
