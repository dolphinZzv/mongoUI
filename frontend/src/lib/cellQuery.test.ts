import { describe, expect, it } from "vitest"

import { excludeValue, filterByField, filterByValue, subdocumentFields } from "./cellQuery"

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

  it("flattens subdocuments into dotted filter paths", () => {
    expect(
      subdocumentFields("profile", {
        city: "Shanghai",
        address: { zip: "200000", geo: { lat: 31.2 } },
        tags: ["a", "b"],
        createdAt: { $date: "2026-01-01T00:00:00Z" },
      }),
    ).toEqual([
      { path: "profile.city", value: "Shanghai" },
      { path: "profile.address.zip", value: "200000" },
      { path: "profile.address.geo.lat", value: 31.2 },
      { path: "profile.tags", value: ["a", "b"] },
      { path: "profile.createdAt", value: { $date: "2026-01-01T00:00:00Z" } },
    ])
    expect(subdocumentFields("createdAt", { $date: "2026-01-01T00:00:00Z" })).toEqual([])
    expect(subdocumentFields("tags", ["a"])).toEqual([])
  })
})
