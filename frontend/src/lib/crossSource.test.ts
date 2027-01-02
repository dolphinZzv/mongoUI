import { describe, expect, it } from "vitest"

import { combineCrossSource } from "@/lib/crossSource"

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
  })
})
