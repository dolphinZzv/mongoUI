import { describe, expect, it } from "vitest"

import { MAX_CROSS_SOURCE_ROWS, combineCrossSource } from "@/lib/crossSource"

describe("combineCrossSource", () => {
  const left = [
    { orderNo: 1, region: "EMEA" },
    { orderNo: 2, region: "APAC" },
    { orderNo: 3, region: "NA" },
  ]
  const right = [
    { orderNo: 1, customer: "Alice" },
    { orderNo: 1, customer: "Bob" },
  ]

  it("joins documents by field with multiple right matches and left fill", () => {
    const result = combineCrossSource(left, right, "join", "orderNo", "orderNo")
    expect(result.columns).toEqual([
      "A.orderNo",
      "A.region",
      "B.orderNo",
      "B.customer",
    ])
    expect(result.rows).toHaveLength(4)
    expect(result.rows.map((row) => row["B.customer"])).toEqual([
      "Alice",
      "Bob",
      null,
      null,
    ])
    expect(result.rows[2]).toEqual({
      "A.orderNo": 2,
      "A.region": "APAC",
      "B.orderNo": null,
      "B.customer": null,
    })
  })

  it("unions documents with a source column", () => {
    const result = combineCrossSource([{ a: 1 }], [{ b: 2 }], "union")
    expect(result.columns).toEqual(["_source", "a", "b"])
    expect(result.rows).toEqual([
      { _source: "A", a: 1 },
      { _source: "B", b: 2 },
    ])
    expect(result.truncated).toBe(false)
  })

  it("caps large result sets and marks them truncated", () => {
    const many = Array.from({ length: MAX_CROSS_SOURCE_ROWS + 1 }, (_, index) => ({
      value: index,
    }))
    const result = combineCrossSource(many, many, "join", "value", "value")
    expect(result.rows).toHaveLength(MAX_CROSS_SOURCE_ROWS)
    expect(result.truncated).toBe(true)
  })
})
