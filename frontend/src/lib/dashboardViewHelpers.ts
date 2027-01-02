import type { SavedChartView } from "@/lib/chart"
import type {
  DashboardChartRowSpan,
  DashboardChartSpan,
  DashboardLayout,
} from "@/lib/dashboardLayout"
import type { Connection, DashboardConfig } from "@/lib/types"

export interface DashboardChart {
  connection: Connection
  scope: string
  view: SavedChartView
}

export interface DashboardEntry {
  chart: DashboardChart
  key: string
}

export interface ConnectionError {
  connectionId: string
  name: string
  message: string
}

export const REFRESH_OPTIONS = [0, 30, 60, 300] as const
export const RANGE_OPTIONS = [0, 5, 15, 60, 1440, 10080] as const
export const SAVE_DELAY_MS = 450

export function readRefreshValue(raw: string | null): number {
  const value = Number(raw)
  return (REFRESH_OPTIONS as readonly number[]).includes(value) ? value : 0
}

export function readInitialFilter() {
  return new URLSearchParams(window.location.search).get("filter") ?? "{}"
}

export function readInitialRefresh() {
  return readRefreshValue(new URLSearchParams(window.location.search).get("refresh"))
}

export function readInitialRange(): number | null {
  const raw = new URLSearchParams(window.location.search).get("range")
  if (raw === null || raw === "" || raw === "default") return null
  const value = Number(raw)
  return (RANGE_OPTIONS as readonly number[]).includes(value) ? value : null
}

export function normalizeRange(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null
  return (RANGE_OPTIONS as readonly number[]).includes(value) ? value : null
}

export function layoutFromDashboard(dashboard: DashboardConfig): DashboardLayout {
  const spans: Record<string, DashboardChartSpan> = {}
  for (const [key, value] of Object.entries(dashboard.spans ?? {})) {
    if (value >= 1 && value <= 6) spans[key] = value as DashboardChartSpan
  }
  const rowSpans: Record<string, DashboardChartRowSpan> = {}
  for (const [key, value] of Object.entries(dashboard.rowSpans ?? {})) {
    if (value >= 1 && value <= 6) rowSpans[key] = value as DashboardChartRowSpan
  }
  return {
    order: Array.isArray(dashboard.order) ? dashboard.order : [],
    spans,
    rowSpans,
    hidden: Array.isArray(dashboard.hidden) ? dashboard.hidden : [],
  }
}

export function parseFilter(text: string): unknown | null {
  try {
    const value = JSON.parse(text.trim() || "{}")
    return value && typeof value === "object" && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

export function mergeFilters(baseText: string | undefined, shared: unknown): unknown {
  const base = parseFilter(baseText ?? "{}")
  if (base === null) return {}
  if (!shared || Object.keys(shared as Record<string, unknown>).length === 0) return base
  if (!base || Object.keys(base as Record<string, unknown>).length === 0) return shared
  return { $and: [base, shared] }
}

export function isEmptyFilter(value: unknown) {
  return !value || Object.keys(value as Record<string, unknown>).length === 0
}

export function newDashboardId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `dashboard-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
