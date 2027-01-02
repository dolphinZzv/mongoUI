import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { pinnedRowsKey, readPinnedRows, writePinnedRows } from "@/lib/pinnedRows"

describe("pinned rows storage", () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = new Map()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("round-trips unique document ids per collection", () => {
    const key = pinnedRowsKey("c1", "db", "orders")
    writePinnedRows(key, ['{"$oid":"a"}', '{"$oid":"b"}'])
    expect(readPinnedRows(key)).toEqual(['{"$oid":"a"}', '{"$oid":"b"}'])
    expect(readPinnedRows(pinnedRowsKey("c1", "db", "other"))).toEqual([])
  })

  it("ignores malformed or non-string values", () => {
    store.set("bad", "{")
    expect(readPinnedRows("bad")).toEqual([])
    store.set("mixed", JSON.stringify(["a", 1, null, "a"]))
    expect(readPinnedRows("mixed")).toEqual(["a"])
  })
})
