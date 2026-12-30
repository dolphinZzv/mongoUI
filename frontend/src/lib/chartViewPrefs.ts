import { normalizeChartConfig, type ChartConfig, type SavedChartView } from "@/lib/chart"
import { storageGet } from "@/lib/storage"

/** localStorage key for a chart's persisted configuration. */
export function chartConfigStorageKey(storageKey?: string): string {
  return storageKey ? `mongoui-chart:${storageKey}` : ""
}

/** Restore and normalize a chart configuration, or null when absent/invalid. */
export function loadChartConfig(storageKey?: string): ChartConfig | null {
  const key = chartConfigStorageKey(storageKey)
  if (!key) return null
  try {
    const raw = storageGet(key)
    if (!raw) return null
    return normalizeChartConfig(JSON.parse(raw))
  } catch {
    return null
  }
}

/** Read locally saved chart views, dropping malformed entries. */
export function readSavedChartViews(key: string): SavedChartView[] {
  if (!key) return []
  try {
    const parsed = JSON.parse(storageGet(key) ?? "[]") as SavedChartView[]
    return Array.isArray(parsed) ? parsed.filter((view) => view && typeof view.name === "string") : []
  } catch {
    return []
  }
}
