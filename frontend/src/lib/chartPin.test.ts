import { describe, expect, it } from "vitest"

import { DEFAULT_CHART_CONFIG, type ChartConfig } from "@/lib/chart"
import { chartViewMatches, quickPinViewId, quickPinViewName } from "@/lib/chartPin"

function config(patch: Partial<ChartConfig> = {}): ChartConfig {
  return { ...DEFAULT_CHART_CONFIG, x: "status", y: ["count"], ...patch }
}

describe("chart pin helpers", () => {
  it("creates a stable id for the same config and filter", () => {
    expect(quickPinViewId("scope", config(), "{}")).toBe(
      quickPinViewId("scope", config(), "{}"),
    )
    expect(quickPinViewId("scope", config(), '{"a":1}')).not.toBe(
      quickPinViewId("scope", config(), "{}"),
    )
    expect(quickPinViewId("scope", config(), '{ "a": 1, "b": 2 }')).toBe(
      quickPinViewId("scope", config(), '{"b":2,"a":1}'),
    )
    expect(quickPinViewId("scope", config({ type: "bar" }))).not.toBe(
      quickPinViewId("scope", config({ type: "line" })),
    )
  })

  it("prefers the configured title and otherwise describes the chart", () => {
    expect(quickPinViewName(config({ title: "Orders" }), "orders", "Chart")).toBe("Orders")
    expect(quickPinViewName(config(), "orders", "Chart")).toBe("orders · status · count")
    expect(quickPinViewName(config({ x: "", y: [] }), undefined, "Chart")).toBe("Chart")
    expect(quickPinViewName(config({ title: "x".repeat(120) }), undefined, "Chart")).toHaveLength(80)
  })

  it("matches only pinned team views with the same config and filter", () => {
    const view = {
      id: "v1",
      name: "View",
      config: config(),
      filter: "{}",
      pinned: true,
      shared: true,
    }
    expect(chartViewMatches(view, config(), "{}")).toBe(true)
    expect(chartViewMatches({ ...view, pinned: false }, config(), "{}")).toBe(false)
    expect(chartViewMatches(view, config({ type: "bar" }), "{}")).toBe(false)
    expect(chartViewMatches(view, config(), '{"a":1}')).toBe(false)
    expect(
      chartViewMatches(
        { ...view, filter: '{ "a": 1, "b": 2 }' },
        config(),
        '{"b":2,"a":1}',
      ),
    ).toBe(true)
  })
})
