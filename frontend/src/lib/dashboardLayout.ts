import { storageGet, storageSet } from "@/lib/storage"

/** Per-browser dashboard card layout: order, column span and hidden cards. */
export type DashboardChartSpan = 1 | 2 | 3 | 4 | 5 | 6
export type DashboardChartRowSpan = 1 | 2 | 3 | 4 | 5 | 6

export const DASHBOARD_MAX_COLUMNS = 6
export const DASHBOARD_DEFAULT_ROW_SPAN: DashboardChartRowSpan = 2
export const DASHBOARD_ROW_HEIGHT = 130
export const DASHBOARD_ROW_GAP = 12

export function normalizeDashboardColumns(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= DASHBOARD_MAX_COLUMNS
    ? parsed
    : 0
}

export interface DashboardLayout {
  order: string[]
  spans: Record<string, DashboardChartSpan>
  rowSpans: Record<string, DashboardChartRowSpan>
  hidden: string[]
}

export const DASHBOARD_LAYOUT_KEY = "mongoui-dashboard-layout:v1"

export function emptyDashboardLayout(): DashboardLayout {
  return { order: [], spans: {}, rowSpans: {}, hidden: [] }
}

function isSpan(value: unknown): value is DashboardChartSpan {
  return (
    Number.isInteger(value) &&
    typeof value === "number" &&
    value >= 1 &&
    value <= DASHBOARD_MAX_COLUMNS
  )
}

export function dashboardChartKey(connectionId: string, scope: string, viewId: string): string {
  return `${connectionId}:${scope}:${viewId}`
}

export function readDashboardLayout(
  storage?: Pick<Storage, "getItem"> | null,
): DashboardLayout {
  try {
    const raw = storage ? storage.getItem(DASHBOARD_LAYOUT_KEY) : storageGet(DASHBOARD_LAYOUT_KEY)
    if (!raw) return emptyDashboardLayout()
    const parsed = JSON.parse(raw) as Partial<DashboardLayout>
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((value): value is string => typeof value === "string")
      : []
    const hidden = Array.isArray(parsed.hidden)
      ? parsed.hidden.filter((value): value is string => typeof value === "string")
      : []
    const spans: Record<string, DashboardChartSpan> = {}
    const rowSpans: Record<string, DashboardChartRowSpan> = {}
    if (parsed.spans && typeof parsed.spans === "object") {
      for (const [key, value] of Object.entries(parsed.spans)) {
        if (isSpan(value)) spans[key] = value
      }
    }
    if (parsed.rowSpans && typeof parsed.rowSpans === "object") {
      for (const [key, value] of Object.entries(parsed.rowSpans)) {
        if (isSpan(value)) rowSpans[key] = value
      }
    }
    return {
      order: [...new Set(order)],
      spans,
      rowSpans,
      hidden: [...new Set(hidden)],
    }
  } catch {
    return emptyDashboardLayout()
  }
}

export function writeDashboardLayout(
  layout: DashboardLayout,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const raw = JSON.stringify(layout)
  if (storage) {
    try {
      storage.setItem(DASHBOARD_LAYOUT_KEY, raw)
    } catch {
      /* storage may be unavailable or full */
    }
    return
  }
  storageSet(DASHBOARD_LAYOUT_KEY, raw)
}

/** Keep the saved order for known cards, drop stale keys, append new cards. */
export function normalizeDashboardOrder(keys: string[], layout: DashboardLayout): string[] {
  const known = new Set(keys)
  const order = layout.order.filter((key) => known.has(key))
  for (const key of keys) {
    if (!order.includes(key)) order.push(key)
  }
  return order
}

export function moveDashboardChart(
  layout: DashboardLayout,
  keys: string[],
  key: string,
  delta: number,
): DashboardLayout {
  const order = normalizeDashboardOrder(keys, layout)
  const index = order.indexOf(key)
  const target = index + delta
  if (index < 0 || target < 0 || target >= order.length) return layout
  ;[order[index], order[target]] = [order[target], order[index]]
  return { ...layout, order }
}

export function dashboardChartSpan(layout: DashboardLayout, key: string): DashboardChartSpan {
  return layout.spans[key] ?? 1
}

export function dashboardChartRows(layout: DashboardLayout, key: string): DashboardChartRowSpan {
  return layout.rowSpans[key] ?? DASHBOARD_DEFAULT_ROW_SPAN
}

export function reorderDashboardCharts(
  layout: DashboardLayout,
  keys: string[],
  sourceKey: string,
  targetKey: string,
  position: "before" | "after" = "before",
): DashboardLayout {
  if (sourceKey === targetKey) return layout
  const order = normalizeDashboardOrder(keys, layout)
  const sourceIndex = order.indexOf(sourceKey)
  const targetIndex = order.indexOf(targetKey)
  if (sourceIndex < 0 || targetIndex < 0) return layout
  const [moved] = order.splice(sourceIndex, 1)
  let insertAt = order.indexOf(targetKey)
  if (position === "after") insertAt += 1
  order.splice(insertAt, 0, moved)
  return { ...layout, order }
}

export function setDashboardChartSpan(
  layout: DashboardLayout,
  key: string,
  span: DashboardChartSpan,
): DashboardLayout {
  return { ...layout, spans: { ...layout.spans, [key]: span } }
}

export function setDashboardChartRows(
  layout: DashboardLayout,
  key: string,
  rows: DashboardChartRowSpan,
): DashboardLayout {
  return { ...layout, rowSpans: { ...layout.rowSpans, [key]: rows } }
}

export function setDashboardChartSize(
  layout: DashboardLayout,
  key: string,
  span: DashboardChartSpan,
  rows: DashboardChartRowSpan,
): DashboardLayout {
  return {
    ...layout,
    spans: { ...layout.spans, [key]: span },
    rowSpans: { ...layout.rowSpans, [key]: rows },
  }
}

/** Move a chart's layout entries when its source/view key changes. */
export function replaceDashboardChartKey(
  layout: DashboardLayout,
  oldKey: string,
  newKey: string,
): DashboardLayout {
  if (oldKey === newKey) return layout
  const moveKey = <T,>(map: Record<string, T>): Record<string, T> => {
    if (!(oldKey in map)) return map
    const next = { ...map }
    next[newKey] = next[oldKey]
    delete next[oldKey]
    return next
  }
  return {
    ...layout,
    order: Array.from(new Set(layout.order.map((key) => (key === oldKey ? newKey : key)))),
    spans: moveKey(layout.spans),
    rowSpans: moveKey(layout.rowSpans),
    hidden: Array.from(new Set(layout.hidden.map((key) => (key === oldKey ? newKey : key)))),
  }
}

export function isDashboardChartHidden(layout: DashboardLayout, key: string): boolean {
  return layout.hidden.includes(key)
}

export function toggleDashboardChartHidden(
  layout: DashboardLayout,
  key: string,
): DashboardLayout {
  const hidden = layout.hidden.includes(key)
    ? layout.hidden.filter((item) => item !== key)
    : [...layout.hidden, key]
  return { ...layout, hidden }
}

export function showAllDashboardCharts(layout: DashboardLayout): DashboardLayout {
  return { ...layout, hidden: [] }
}
