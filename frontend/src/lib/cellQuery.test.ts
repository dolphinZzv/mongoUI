import { describe, expect, it } from "vitest"

import { excludeValue, filterByField, filterByValue } from "./cellQuery"

describe("cell query conditions", () => {
  it("keeps the cell value as-is so BSON types survive", () => {
    expect(filterByValue("region", "APAC")).toEqual({ region: "APAC" })
    expect(filterByValue("amount", 233)).toEqual({ amount: 233 })
    expect(filterByValue("createdAt", { $date: "2026-08-20T12:00:00Z" })).toEqual({
      createdAt: { $date: "2026-08-20T12:00:00Z" },
    })
    expect(filterByValue("_id", { $oid: "507f1f77bcf86cd799439011" })).toEqual({
      _id: { $oid: "507f1f77bcf86cd799439011" },
    })
  })

  it("uses $exists when the field is missing", () => {
    expect(filterByValue("note", undefined)).toEqual({ note: { $exists: false } })
    expect(excludeValue("note", undefined)).toEqual({ note: { $exists: true } })
  })

  it("builds exclude and field-exists conditions", () => {
    expect(excludeValue("region", "APAC")).toEqual({ region: { $ne: "APAC" } })
    expect(filterByField("region")).toEqual({ region: { $exists: true } })
  })
})
