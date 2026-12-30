import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  STORAGE_VERSION,
  ensureStorageVersion,
  storageGet,
  storageGetBool,
  storageGetJSON,
  storageGetNumber,
  storageRemove,
  storageSet,
  storageSetBool,
  storageSetJSON,
  storageSetNumber,
} from "@/lib/storage"

describe("storage helpers", () => {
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

  it("stamps the storage schema version and preserves raw legacy keys", () => {
    store.set("legacy-key", "legacy-value")
    expect(storageGet("legacy-key")).toBe("legacy-value")
    storageSet("plain", "420")
    expect(store.get("mongoui-storage-version")).toBe(String(STORAGE_VERSION))
    expect(store.get("plain")).toBe("420")
  })

  it("reads and writes typed values with safe fallbacks", () => {
    storageSetBool("flag", true)
    expect(storageGetBool("flag")).toBe(true)
    storageSetNumber("width", 400)
    expect(storageGetNumber("width", 0)).toBe(400)
    expect(storageGetNumber("missing", 288)).toBe(288)
    storageSetJSON("json", { order: ["a"] })
    expect(storageGetJSON("json", { order: [] })).toEqual({ order: ["a"] })
    store.set("broken", "{oops")
    expect(storageGetJSON("broken", { ok: true })).toEqual({ ok: true })
    storageRemove("flag")
    expect(storageGet("flag")).toBeNull()
  })

  it("upgrades an older schema stamp", () => {
    store.set("mongoui-storage-version", "0")
    ensureStorageVersion()
    expect(store.get("mongoui-storage-version")).toBe(String(STORAGE_VERSION))
  })
})
