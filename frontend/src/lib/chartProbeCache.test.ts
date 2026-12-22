import { afterEach, describe, expect, it, vi } from "vitest"

import { api } from "@/lib/api"
import { clearChartProbeCache, fetchChartProbe } from "@/lib/chartProbeCache"

afterEach(() => {
  clearChartProbeCache()
  vi.restoreAllMocks()
})

describe("chart probe cache", () => {
  it("deduplicates concurrent probes for the same scope and filter", async () => {
    let resolveFind: (value: unknown) => void = () => {}
    const findSpy = vi.spyOn(api, "find").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFind = resolve as (value: unknown) => void
        }) as ReturnType<typeof api.find>,
    )
    const first = fetchChartProbe("c1", "db", "orders", {})
    const second = fetchChartProbe("c1", "db", "orders", {})
    expect(findSpy).toHaveBeenCalledTimes(1)
    resolveFind({ documents: [{ a: 1 }], skip: 0, limit: 50 })
    await expect(first).resolves.toEqual([{ a: 1 }])
    await expect(second).resolves.toEqual([{ a: 1 }])
    // Cached result is reused without another request.
    await expect(fetchChartProbe("c1", "db", "orders", {})).resolves.toEqual([{ a: 1 }])
    expect(findSpy).toHaveBeenCalledTimes(1)
  })

  it("uses a separate request when the filter changes and clears on error", async () => {
    const findSpy = vi
      .spyOn(api, "find")
      .mockResolvedValueOnce({ documents: [] } as never)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ documents: [{ ok: true }] } as never)
    await fetchChartProbe("c1", "db", "orders", { region: "EMEA" })
    await expect(fetchChartProbe("c1", "db", "orders", { region: "NA" })).rejects.toThrow("boom")
    await expect(fetchChartProbe("c1", "db", "orders", { region: "NA" })).resolves.toEqual([
      { ok: true },
    ])
    expect(findSpy).toHaveBeenCalledTimes(3)
  })
})
