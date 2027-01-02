import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { readResultTablePrefs } from "@/lib/resultTablePrefs"

describe("resultTablePrefs", () => {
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

  it("defaults pinnedRight for legacy and new preferences", () => {
    expect(readResultTablePrefs("missing").pinnedRight).toEqual([])
    store.set("legacy", JSON.stringify({ order: [], pinned: ["_id"], hidden: [] }))
    expect(readResultTablePrefs("legacy").pinnedRight).toEqual([])
    store.set(
      "prefs",
      JSON.stringify({
        order: [],
        pinned: ["_id"],
        pinnedRight: ["amount", "_id", "amount"],
        hidden: [],
      }),
    )
    expect(readResultTablePrefs("prefs").pinnedRight).toEqual(["amount"])
  })
})
