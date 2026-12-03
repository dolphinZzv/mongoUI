import { describe, expect, it } from "vitest"

import { appliedQueryKey, docsQuerySignature, normalizedJSON } from "./docsQuery"

describe("docs query helpers", () => {
  it("trims the applied query parts", () => {
    expect(appliedQueryKey(" {a:1} ", " {\"a\":1} ", "{}")).toBe('{a:1}\u0000{"a":1}\u0000{}')
  })

  it("canonicalizes JSON and leaves invalid text as-is", () => {
    expect(normalizedJSON(' { "b": 2, "a": 1 } ')).toBe('{"b":2,"a":1}')
    expect(normalizedJSON("{oops")).toBe("{oops")
    expect(normalizedJSON("  ")).toBe("")
  })

  it("distinguishes pinned/chart state in the URL signature", () => {
    const base = docsQuerySignature({ ...{ filter: "{}", sort: "", projection: "{}", limit: 50, skip: 0 } })
    const pinned = docsQuerySignature({
      filter: "{}",
      sort: "",
      projection: "{}",
      limit: 50,
      skip: 0,
      pinned: ["a"],
    })
    expect(base).not.toBe(pinned)
  })
})
