import { request } from "@/lib/api/client"
import type { SavedChartView } from "@/lib/chart"
import type {
  AlertRule,
  AlertRuntimeState,
  ReportRule,
  ReportRuntimeState,
  RunbookRule,
  RunbookRuntimeState,
  SavedQuery,
  SMTPSettings,
} from "@/lib/types"

export const automationApi = {
  getAlerts: () =>
    request<{ rules: AlertRule[]; statuses: Record<string, AlertRuntimeState> }>("/alerts"),
  saveAlerts: (rules: AlertRule[]) =>
    request<{ rules: AlertRule[]; statuses: Record<string, AlertRuntimeState> }>("/alerts", {
      method: "PUT",
      body: JSON.stringify({ rules }),
    }),
  testAlert: (rule: AlertRule) =>
    request<{ sent: boolean }>("/alerts/test", {
      method: "POST",
      body: JSON.stringify(rule),
    }),
  getRunbooks: () =>
    request<{ runbooks: RunbookRule[]; statuses: Record<string, RunbookRuntimeState> }>(
      "/runbooks",
    ),
  saveRunbooks: (runbooks: RunbookRule[]) =>
    request<{ runbooks: RunbookRule[]; statuses: Record<string, RunbookRuntimeState> }>(
      "/runbooks",
      { method: "PUT", body: JSON.stringify({ runbooks }) },
    ),
  runRunbook: (id: string) =>
    request<{ started: boolean }>(`/runbooks/${encodeURIComponent(id)}/run`, { method: "POST" }),
  getReports: () =>
    request<{ reports: ReportRule[]; statuses?: Record<string, ReportRuntimeState> }>("/reports", {
      cache: "no-store",
    }),
  saveReports: (reports: ReportRule[]) =>
    request<{ reports: ReportRule[]; statuses?: Record<string, ReportRuntimeState> }>("/reports", {
      method: "PUT",
      body: JSON.stringify({ reports }),
    }),
  runReport: (id: string) =>
    request<{ started: boolean }>(`/reports/${encodeURIComponent(id)}/run`, { method: "POST" }),
  getSMTP: () => request<SMTPSettings>("/smtp"),
  saveSMTP: (settings: SMTPSettings) =>
    request<SMTPSettings>("/smtp", { method: "PUT", body: JSON.stringify(settings) }),
  getSavedQueries: (scope: string) =>
    request<{ version: number; queries: SavedQuery[] }>(
      `/queries?scope=${encodeURIComponent(scope)}`,
    ),
  saveSavedQueries: (scope: string, queries: SavedQuery[], version: number) =>
    request<{ version: number; queries: SavedQuery[] }>("/queries", {
      method: "PUT",
      body: JSON.stringify({ scope, version, queries }),
    }),
  getChartViews: (scope: string) =>
    request<{ version: number; views: SavedChartView[] }>(
      `/chart-views?scope=${encodeURIComponent(scope)}`,
    ),
  getConnectionChartViews: (connectionId: string) =>
    request<{ scopes: Record<string, SavedChartView[]> }>(
      `/chart-views?connectionId=${encodeURIComponent(connectionId)}`,
    ),
  saveChartViews: (scope: string, views: SavedChartView[], version: number) =>
    request<{ version: number; views: SavedChartView[] }>("/chart-views", {
      method: "PUT",
      body: JSON.stringify({ scope, version, views }),
    }),

}
