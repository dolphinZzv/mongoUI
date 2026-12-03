import { describe, expect, it, vi } from "vitest"

import { chartConfigStorageKey, loadChartConfig, readSavedChartViews } from "./chartViewPrefs"

describe("chart view preferences", () => {
  it("scopes storage keys by chart storage key", () => {
    expect(chartConfigStorageKey()).toBe("")
    expect(chartConfigStorageKey("conn::db::col")).toBe("mongoui-chart:conn::db::col")
  })

  it("returns null for missing or invalid configuration", () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    }
    vi.stubGlobal("localStorage", storage)

    expect(loadChartConfig("missing")).toBeNull()
    store.set(chartConfigStorageKey("bad"), "{oops")
    expect(loadChartConfig("bad")).toBeNull()
    store.set(chartConfigStorageKey("ok"), JSON.stringify({ type: "bar", x: "region", y: ["amount"] }))
    expect(loadChartConfig("ok")).toMatchObject({ type: "bar", x: "region", y: ["amount"] })

    store.set("views", JSON.stringify([{ name: "One" }, { nope: true }]))
    expect(readSavedChartViews("views")).toEqual([{ name: "One" }])
    vi.unstubAllGlobals()
  })
})
