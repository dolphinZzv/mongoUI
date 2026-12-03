import { describe, expect, it } from "vitest"

import { mergeFilterObjects, mergeFilterText } from "./filterMerge"

describe("mergeFilterObjects", () => {
  it("uses the condition directly when the current filter matches everything", () => {
    expect(mergeFilterObjects({}, { region: "APAC" })).toEqual({ region: "APAC" })
  })

  it("wraps the existing filter and the condition in $and", () => {
    expect(mergeFilterObjects({ amount: { $gt: 100 } }, { region: "APAC" })).toEqual({
      $and: [{ amount: { $gt: 100 } }, { region: "APAC" }],
    })
  })

  it("appends to an existing top-level $and array", () => {
    expect(mergeFilterObjects({ $and: [{ a: 1 }] }, { b: 2 })).toEqual({
      $and: [{ a: 1 }, { b: 2 }],
    })
  })
})

describe("mergeFilterText", () => {
  it("formats the merged filter as pretty JSON", () => {
    expect(mergeFilterText("{}", { region: "APAC" })).toBe('{\n  "region": "APAC"\n}')
    expect(mergeFilterText("", { region: "APAC" })).toBe('{\n  "region": "APAC"\n}')
  })

  it("replaces invalid or non-object input", () => {
    expect(mergeFilterText("{oops", { a: 1 })).toBe('{\n  "a": 1\n}')
    expect(mergeFilterText("[1,2]", { a: 1 })).toBe('{\n  "a": 1\n}')
  })
})
