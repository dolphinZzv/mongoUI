import * as React from "react"

import { api } from "@/lib/api"
import {
  listAgentCommands,
  registerAgentCommand,
  type AgentCommandHandler,
} from "@/lib/agentCommands"
import { DOCS_QUERY_DEFAULTS, type DocsQueryState, type Router } from "@/lib/router"
import type { Connection, Selection } from "@/lib/types"

interface UseAppAgentCommandsOptions {
  selection: Selection
  tab?: string
  docs?: DocsQueryState
  selectedConnection?: Connection
  navigate: Router["navigate"]
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>
}

/** Route context exposed to the agent plus the global navigation command. */
export function useAppAgentCommands({
  selection,
  tab,
  docs,
  selectedConnection,
  navigate,
  setSidebarOpen,
}: UseAppAgentCommandsOptions) {
  const agentRouteContext = React.useMemo(() => {
    if (selection.kind === "collection") {
      return {
        page: "collection",
        tab: tab ?? "documents",
        connectionId: selection.connectionId,
        connectionName: selectedConnection?.name,
        database: selection.database,
        collection: selection.collection,
        readOnly: Boolean(selectedConnection?.readOnly),
        filter: docs?.filter ?? "{}",
        sort: docs?.sort,
        projection: docs?.projection,
        limit: docs?.limit,
        skip: docs?.skip,
      }
    }
    if (selection.kind === "connection") {
      return {
        page: "connection",
        connectionId: selection.connectionId,
        connectionName: selectedConnection?.name,
      }
    }
    if (selection.kind === "dashboard") return { page: "dashboard" }
    return { page: "welcome" }
  }, [selection, tab, docs, selectedConnection])

  const agentContextLabel =
    selection.kind === "collection"
      ? `${selection.database}.${selection.collection}`
      : selection.kind === "connection"
        ? (selectedConnection?.name ?? selection.connectionId)
        : selection.kind === "dashboard"
          ? "Dashboard"
          : "MongoUI"

  React.useEffect(() => {
    const register = (name: string, handler: AgentCommandHandler) =>
      registerAgentCommand(name, handler, { scope: "global", owner: "app" })
    const cleanups = [
      register("context.get", () => ({
        ...agentRouteContext,
        commands: listAgentCommands(),
        connectionName: selectedConnection?.name,
        readOnly: Boolean(selectedConnection?.readOnly),
      })),
      register("navigate.open", async (args) => {
        const openDashboard = async (selector: string) => {
          const result = await api.getDashboards()
          const dashboards = Array.isArray(result.dashboards) ? result.dashboards : []
          const query = selector.trim()
          const match = query
            ? dashboards.find((item) => item.id === query) ??
              dashboards.find((item) => item.name.toLowerCase() === query.toLowerCase())
            : dashboards[0]
          if (query && !match) throw new Error(`Dashboard not found: ${query}`)
          const id = match?.id ?? ""
          const target = id ? `/dashboard?dashboard=${encodeURIComponent(id)}` : "/dashboard"
          const alreadyOnDashboard = window.location.pathname === "/dashboard"
          window.history.pushState(null, "", target)
          if (alreadyOnDashboard) {
            window.dispatchEvent(
              new CustomEvent("mongoui-open-dashboard", { detail: id || query }),
            )
          } else {
            window.dispatchEvent(new PopStateEvent("popstate"))
          }
          return {
            opened: true,
            selection: { kind: "dashboard" },
            dashboard: match ? { id: match.id, name: match.name } : undefined,
          }
        }
        const dashboardSelector =
          typeof args.dashboard === "string"
            ? args.dashboard.trim()
            : typeof args.dashboardId === "string"
              ? args.dashboardId.trim()
              : ""
        if (typeof args.path === "string" && args.path.trim()) {
          try {
            const url = new URL(args.path.trim(), window.location.origin)
            if (url.pathname === "/dashboard") {
              return await openDashboard(
                url.searchParams.get("dashboard") ?? dashboardSelector,
              )
            }
          } catch {
            /* fall through to the structured arguments */
          }
        }
        const connectionId =
          typeof args.connectionId === "string" ? args.connectionId.trim() : ""
        const database = typeof args.database === "string" ? args.database.trim() : ""
        const collection = typeof args.collection === "string" ? args.collection.trim() : ""
        const nextTab = typeof args.tab === "string" && args.tab ? args.tab : undefined
        if (dashboardSelector) {
          return await openDashboard(dashboardSelector)
        }
        if (connectionId && database && collection) {
          const rawFilter = args.filter
          const filter =
            rawFilter === undefined
              ? undefined
              : typeof rawFilter === "string"
                ? rawFilter
                : JSON.stringify(rawFilter, null, 2)
          navigate(
            { kind: "collection", connectionId, database, collection },
            nextTab,
            filter !== undefined
              ? { docs: { ...DOCS_QUERY_DEFAULTS, filter } }
              : undefined,
          )
          setSidebarOpen(false)
          return {
            opened: true,
            selection: { kind: "collection", connectionId, database, collection },
            tab: nextTab ?? "documents",
          }
        }
        if (connectionId) {
          navigate({ kind: "connection", connectionId })
          setSidebarOpen(false)
          return { opened: true, selection: { kind: "connection", connectionId } }
        }
        if (args.page === "dashboard") {
          return await openDashboard(dashboardSelector)
        }
        if (args.page === "welcome") {
          navigate({ kind: "welcome" })
          return { opened: true, selection: { kind: "welcome" } }
        }
        throw new Error(
          "navigate.open requires connectionId (and database + collection to open a collection)",
        )
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [agentRouteContext, selectedConnection, navigate, setSidebarOpen])

  return { agentRouteContext, agentContextLabel }
}
