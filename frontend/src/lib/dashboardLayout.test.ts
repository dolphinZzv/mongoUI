import { describe, expect, it } from "vitest"

import {
  DASHBOARD_LAYOUT_KEY,
  dashboardChartKey,
  dashboardChartRows,
  dashboardChartSpan,
  emptyDashboardLayout,
  isDashboardChartHidden,
  moveDashboardChart,
  normalizeDashboardColumns,
  normalizeDashboardOrder,
  readDashboardLayout,
  reorderDashboardCharts,
  replaceDashboardChartKey,
  setDashboardChartSpan,
  setDashboardChartRows,
  setDashboardChartSize,
  showAllDashboardCharts,
  toggleDashboardChartHidden,
  writeDashboardLayout,
  type DashboardLayout,
} from "@/lib/dashboardLayout"

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

describe("dashboard layout", () => {
  it("reads a saved layout and drops invalid values", () => {
    const storage = memoryStorage({
      [DASHBOARD_LAYOUT_KEY]: JSON.stringify({
        order: ["a", "a", "b", 3],
        spans: { a: 2, b: 9, c: 3, d: 6 },
        rowSpans: { a: 3, b: 7, c: 1 },
        hidden: ["b", "b", 5],
      }),
    })
    expect(readDashboardLayout(storage)).toEqual({
      order: ["a", "b"],
      spans: { a: 2, c: 3, d: 6 },
      rowSpans: { a: 3, c: 1 },
      hidden: ["b"],
    })
  })

  it("returns an empty layout for missing or malformed JSON", () => {
    expect(readDashboardLayout(memoryStorage())).toEqual(emptyDashboardLayout())
    expect(
      readDashboardLayout(memoryStorage({ [DASHBOARD_LAYOUT_KEY]: "{not json" })),
    ).toEqual(emptyDashboardLayout())
  })

  it("writes and reads through storage", () => {
    const storage = memoryStorage()
    const layout: DashboardLayout = {
      order: ["x"],
      spans: { x: 3 },
      rowSpans: { x: 4 },
      hidden: [],
    }
    writeDashboardLayout(layout, storage)
    expect(readDashboardLayout(storage)).toEqual(layout)
  })

  it("keeps known order and appends new charts", () => {
    const layout: DashboardLayout = {
      order: ["b", "stale", "a"],
      spans: {},
      rowSpans: {},
      hidden: [],
    }
    expect(normalizeDashboardOrder(["a", "b", "c"], layout)).toEqual(["b", "a", "c"])
  })

  it("moves a chart without losing the others", () => {
    const layout: DashboardLayout = {
      order: ["a", "b", "c"],
      spans: {},
      rowSpans: {},
      hidden: [],
    }
    expect(moveDashboardChart(layout, ["a", "b", "c"], "c", -1).order).toEqual([
      "a",
      "c",
      "b",
    ])
    expect(moveDashboardChart(layout, ["a", "b", "c"], "a", -1)).toEqual(layout)
    expect(moveDashboardChart(layout, ["a", "b", "c"], "c", 1)).toEqual(layout)
  })

  it("stores spans and hidden cards", () => {
    const layout = emptyDashboardLayout()
    expect(dashboardChartSpan(layout, "a")).toBe(1)
    expect(dashboardChartRows(layout, "a")).toBe(2)
    expect(dashboardChartRows(setDashboardChartRows(layout, "a", 4), "a")).toBe(4)
    const sized = setDashboardChartSize(layout, "a", 2, 3)
    expect(dashboardChartSpan(sized, "a")).toBe(2)
    expect(dashboardChartRows(sized, "a")).toBe(3)
    const next = setDashboardChartSpan(layout, "a", 3)
    expect(dashboardChartSpan(next, "a")).toBe(3)
    expect(isDashboardChartHidden(next, "a")).toBe(false)
    const hidden = toggleDashboardChartHidden(next, "a")
    expect(isDashboardChartHidden(hidden, "a")).toBe(true)
    expect(isDashboardChartHidden(showAllDashboardCharts(hidden), "a")).toBe(false)
  })

  it("builds stable card keys", () => {
    expect(dashboardChartKey("c1", "s1", "v1")).toBe("c1:s1:v1")
  })

  it("migrates layout entries when a panel changes data source", () => {
    const layout: DashboardLayout = {
      order: ["old", "other"],
      spans: { old: 2, other: 1 },
      rowSpans: { old: 3 },
      hidden: ["old"],
    }
    expect(replaceDashboardChartKey(layout, "old", "new")).toEqual({
      order: ["new", "other"],
      spans: { new: 2, other: 1 },
      rowSpans: { new: 3 },
      hidden: ["new"],
    })
  })
})

describe("reorderDashboardCharts", () => {
  it("moves a card before the drop target", () => {
    const layout = {
      order: ["a", "b", "c", "d"],
      spans: {},
      rowSpans: {},
      hidden: [],
    }
    expect(reorderDashboardCharts(layout, ["a", "b", "c", "d"], "d", "b").order).toEqual([
      "a",
      "d",
      "b",
      "c",
    ])
    expect(reorderDashboardCharts(layout, ["a", "b", "c", "d"], "a", "c").order).toEqual([
      "b",
      "a",
      "c",
      "d",
    ])
    expect(reorderDashboardCharts(layout, ["a", "b", "c", "d"], "a", "a")).toBe(layout)
  })

  it("supports dropping after the target and normalizes custom columns", () => {
    const layout = {
      order: ["a", "b", "c", "d"],
      spans: {},
      rowSpans: {},
      hidden: [],
    }
    expect(
      reorderDashboardCharts(layout, ["a", "b", "c", "d"], "a", "c", "after").order,
    ).toEqual(["b", "c", "a", "d"])
    expect(normalizeDashboardColumns(4)).toBe(4)
    expect(normalizeDashboardColumns(6)).toBe(6)
    expect(normalizeDashboardColumns(7)).toBe(0)
    expect(normalizeDashboardColumns("3")).toBe(3)
    expect(normalizeDashboardColumns(undefined)).toBe(0)
  })
})
