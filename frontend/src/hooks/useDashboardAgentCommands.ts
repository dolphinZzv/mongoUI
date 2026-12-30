import * as React from "react"

import { registerAgentCommand, type AgentCommandHandler } from "@/lib/agentCommands"
import { api } from "@/lib/api"
import { normalizeChartConfig, type SavedChartView } from "@/lib/chart"
import type { Connection, DashboardConfig } from "@/lib/types"

interface PinnedChartInfo {
  id: string
  name: string
  title: string
  type: string
  x: string
  y: string[]
  aggregate: string
  group: string
  filter: string
  connectionId: string
  connectionName: string
  database: string
  collection: string
  scope: string
  updatedAt?: string
  updatedBy?: string
  hidden?: boolean
}

async function loadDashboards(): Promise<{ version: number; dashboards: DashboardConfig[] }> {
  const result = await api.getDashboards()
  return {
    version: result.version ?? 0,
    dashboards: Array.isArray(result.dashboards) ? result.dashboards : [],
  }
}

function resolveDashboard(
  dashboards: DashboardConfig[],
  selector?: unknown,
): DashboardConfig {
  const query = typeof selector === "string" ? selector.trim() : ""
  const urlId = new URLSearchParams(window.location.search).get("dashboard") ?? ""
  const match = query
    ? dashboards.find((item) => item.id === query) ??
      dashboards.find((item) => item.name.toLowerCase() === query.toLowerCase())
    : dashboards.find((item) => item.id === urlId) ?? dashboards[0]
  if (!match) {
    throw new Error(query ? `Dashboard not found: ${query}` : "No dashboards are configured yet")
  }
  return match
}

function pinnedChartsFor(
  connections: Connection[],
  viewsByConnection: Record<string, Record<string, SavedChartView[]>>,
  dashboard: DashboardConfig,
): PinnedChartInfo[] {
  const hidden = new Set(dashboard.hidden ?? [])
  const charts: PinnedChartInfo[] = []
  for (const connection of connections) {
    const scopes = viewsByConnection[connection.id] ?? {}
    for (const [scope, views] of Object.entries(scopes)) {
      const parts = scope.split("::")
      const database = parts[1] ?? ""
      const collection = parts[2] ?? ""
      for (const view of views) {
        if (!view.pinned) continue
        const config = normalizeChartConfig(view.config)
        const key = `${connection.id}:${scope}:${view.id}`
        charts.push({
          id: view.id,
          name: view.name,
          title: config.title || view.name,
          type: config.type,
          x: config.x,
          y: config.y,
          aggregate: config.aggregate,
          group: config.group,
          filter: view.filter ?? "{}",
          connectionId: connection.id,
          connectionName: connection.name,
          database,
          collection,
          scope,
          updatedAt: view.updatedAt,
          updatedBy: view.updatedBy,
          hidden: hidden.has(key),
        })
      }
    }
  }
  const order = dashboard.order ?? []
  charts.sort((left, right) => {
    const leftKey = `${left.connectionId}:${left.scope}:${left.id}`
    const rightKey = `${right.connectionId}:${right.scope}:${right.id}`
    const li = order.indexOf(leftKey)
    const ri = order.indexOf(rightKey)
    if (li === -1 && ri === -1) return 0
    if (li === -1) return 1
    if (ri === -1) return -1
    return li - ri
  })
  return charts
}

async function dashboardSnapshot(selector?: unknown) {
  const { version, dashboards } = await loadDashboards()
  const dashboard = resolveDashboard(dashboards, selector)
  const connections = await api.listConnections()
  const entries = await Promise.all(
    connections.map(async (connection) => {
      try {
        const result = await api.getConnectionChartViews(connection.id)
        return [connection.id, result.scopes ?? {}] as const
      } catch {
        return [connection.id, {}] as const
      }
    }),
  )
  const viewsByConnection = Object.fromEntries(entries)
  const charts = pinnedChartsFor(connections, viewsByConnection, dashboard)
  return {
    version,
    dashboard: {
      id: dashboard.id,
      name: dashboard.name,
      filter: dashboard.filter ?? "{}",
      range: dashboard.range ?? null,
      refresh: dashboard.refresh ?? 0,
      order: dashboard.order ?? [],
      spans: dashboard.spans ?? {},
      hidden: dashboard.hidden ?? [],
      updatedAt: dashboard.updatedAt,
      updatedBy: dashboard.updatedBy,
      chartCount: charts.length,
    },
    charts,
  }
}

/** Registers read-only dashboard inspection commands globally (available on any page). */
export function useDashboardAgentCommands() {
  React.useEffect(() => {
    const register = (name: string, handler: AgentCommandHandler) =>
      registerAgentCommand(name, handler, { scope: "global", owner: "app:dashboard" })
    const cleanups = [
      register("dashboard.list", async () => {
        const { version, dashboards } = await loadDashboards()
        return {
          version,
          dashboards: dashboards.map((dashboard) => ({
            id: dashboard.id,
            name: dashboard.name,
            filter: dashboard.filter ?? "{}",
            range: dashboard.range ?? null,
            refresh: dashboard.refresh ?? 0,
            updatedAt: dashboard.updatedAt,
            updatedBy: dashboard.updatedBy,
          })),
        }
      }),
      register("dashboard.get", async (args) => {
        return await dashboardSnapshot(args.dashboard ?? args.id ?? args.name)
      }),
      register("dashboard.charts", async (args) => {
        const snapshot = await dashboardSnapshot(args.dashboard ?? args.id ?? args.name)
        return {
          dashboard: { id: snapshot.dashboard.id, name: snapshot.dashboard.name },
          charts: snapshot.charts,
        }
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [])
}
