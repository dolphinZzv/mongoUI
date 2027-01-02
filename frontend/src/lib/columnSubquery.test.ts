import { beforeEach, describe, expect, it, vi } from "vitest"

import { api } from "@/lib/api"
import {
  clearSubqueryCache,
  parseSubqueryFilter,
  querySubquery,
  subqueryFilter,
} from "@/lib/columnSubquery"

vi.mock("@/lib/api", () => ({ api: { find: vi.fn() } }))

const findMock = vi.mocked(api.find)
const config = { database: "", collection: "order_details", field: "orderNo", limit: 2 }

describe("subqueryFilter", () => {
  it("builds the base filter and combines secondary filters with $and", () => {
    expect(subqueryFilter(config, 10000)).toEqual({ orderNo: 10000 })
    expect(subqueryFilter(config, 10000, {})).toEqual({ orderNo: 10000 })
    expect(subqueryFilter(config, 10000, { status: "paid" })).toEqual({
      $and: [{ orderNo: 10000 }, { status: "paid" }],
    })
  })
})

describe("parseSubqueryFilter", () => {
  it("accepts an empty or object filter and rejects arrays and invalid JSON", () => {
    expect(parseSubqueryFilter("  ")).toEqual({ filter: null, invalid: false })
    expect(parseSubqueryFilter('{"status":"paid"}')).toEqual({
      filter: { status: "paid" },
      invalid: false,
    })
    expect(parseSubqueryFilter("[1]")).toEqual({ filter: null, invalid: true })
    expect(parseSubqueryFilter("{")).toEqual({ filter: null, invalid: true })
  })
})

describe("querySubquery", () => {
  beforeEach(() => {
    clearSubqueryCache()
    findMock.mockReset()
  })

  it("paginates, applies secondary filters and caches identical queries", async () => {
    findMock.mockResolvedValue({
      documents: [{ customer: "Alice" }, { customer: "Bob" }],
      total: 5,
      skip: 0,
      limit: 2,
    })

    const first = await querySubquery("conn", "db", config, 10000)
    expect(first).toEqual({
      documents: [{ customer: "Alice" }, { customer: "Bob" }],
      total: 5,
    })
    expect(findMock).toHaveBeenCalledWith(
      "conn",
      "db",
      "order_details",
      { filter: { orderNo: 10000 }, skip: 0, limit: 2, includeTotal: true },
      undefined,
    )

    await querySubquery("conn", "db", config, 10000)
    expect(findMock).toHaveBeenCalledTimes(1)

    findMock.mockResolvedValueOnce({
      documents: [{ customer: "Carol" }, { customer: "Dave" }],
      skip: 2,
      limit: 2,
    })
    const second = await querySubquery("conn", "db", config, 10000, { page: 1 })
    expect(second.total).toBe(5)
    expect(findMock).toHaveBeenLastCalledWith(
      "conn",
      "db",
      "order_details",
      { filter: { orderNo: 10000 }, skip: 2, limit: 2, includeTotal: false },
      undefined,
    )

    await querySubquery("conn", "db", config, 10000, {
      page: 0,
      filter: { status: "paid" },
    })
    expect(findMock).toHaveBeenLastCalledWith(
      "conn",
      "db",
      "order_details",
      {
        filter: { $and: [{ orderNo: 10000 }, { status: "paid" }] },
        skip: 0,
        limit: 2,
        includeTotal: true,
      },
      undefined,
    )
  })

  it("supports a target database override and skips undefined values", async () => {
    findMock.mockResolvedValue({ documents: [], total: 0, skip: 0, limit: 2 })
    await querySubquery("conn", "db", { ...config, database: "other" }, 1)
    expect(findMock).toHaveBeenCalledWith(
      "conn",
      "other",
      "order_details",
      { filter: { orderNo: 1 }, skip: 0, limit: 2, includeTotal: true },
      undefined,
    )
    findMock.mockClear()
    await expect(querySubquery("conn", "db", config, undefined)).resolves.toEqual({
      documents: [],
      total: 0,
    })
    expect(findMock).not.toHaveBeenCalled()
  })
})
