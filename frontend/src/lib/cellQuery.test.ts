import { describe, expect, it } from "vitest"

import { excludeValue, filterByField, filterByValue, mergeFilter } from "./cellQuery"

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

describe("mergeFilter", () => {
  it("uses the condition directly when the current filter matches everything", () => {
    expect(mergeFilter("{}", { region: "APAC" })).toBe('{\n  "region": "APAC"\n}')
    expect(mergeFilter("", { region: "APAC" })).toBe('{\n  "region": "APAC"\n}')
  })

  it("wraps the existing filter and the condition in $and", () => {
    expect(mergeFilter('{"amount":{"$gt":100}}', { region: "APAC" })).toBe(
      '{\n  "$and": [\n    {\n      "amount": {\n        "$gt": 100\n      }\n    },\n    {\n      "region": "APAC"\n    }\n  ]\n}',
    )
  })

  it("appends to an existing top-level $and array", () => {
    expect(mergeFilter('{"$and":[{"a":1}]}', { b: 2 })).toBe(
      '{\n  "$and": [\n    {\n      "a": 1\n    },\n    {\n      "b": 2\n    }\n  ]\n}',
    )
  })

  it("replaces an invalid applied filter", () => {
    expect(mergeFilter("{oops", { a: 1 })).toBe('{\n  "a": 1\n}')
  })

  it("ignores a non-object applied filter", () => {
    expect(mergeFilter("[1,2]", { a: 1 })).toBe('{\n  "a": 1\n}')
  })
})
