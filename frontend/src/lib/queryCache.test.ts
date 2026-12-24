import { describe, expect, it, vi } from "vitest"

import { createQueryCache } from "@/lib/queryCache"

describe("query cache", () => {
  it("deduplicates concurrent loads and reuses fresh values", async () => {
    const cache = createQueryCache<number>(10_000)
    let calls = 0
    const loader = async () => {
      calls += 1
      await Promise.resolve()
      return 42
    }
    const [a, b] = await Promise.all([cache.fetch("k", loader), cache.fetch("k", loader)])
    expect(a).toBe(42)
    expect(b).toBe(42)
    expect(calls).toBe(1)
    expect(await cache.fetch("k", loader)).toBe(42)
    expect(calls).toBe(1)
    expect(cache.peek("k")).toBe(42)
    cache.invalidate("k")
    expect(cache.peek("k")).toBeUndefined()
  })

  it("bypasses cached values when fresh is requested and supports expiry", async () => {
    vi.useFakeTimers()
    const cache = createQueryCache<number>(1_000)
    let calls = 0
    const loader = async () => {
      calls += 1
      return calls
    }
    expect(await cache.fetch("k", loader)).toBe(1)
    expect(await cache.fetch("k", loader, { fresh: true })).toBe(2)
    vi.advanceTimersByTime(1_500)
    expect(await cache.fetch("k", loader)).toBe(3)
    vi.useRealTimers()
  })
})
