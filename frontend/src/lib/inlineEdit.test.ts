import { describe, expect, it } from "vitest"

import { inlineDraft, parseInlineDraft } from "./inlineEdit"

describe("inlineDraft", () => {
  it("keeps single-line strings as plain text without JSON quoting or escapes", () => {
    expect(inlineDraft("hello")).toBe("hello")
    expect(inlineDraft('say "hi"')).toBe('say "hi"')
    expect(inlineDraft("C:\\temp")).toBe("C:\\temp")
    expect(inlineDraft("")).toBe("")
    expect(inlineDraft("  spaced  ")).toBe("  spaced  ")
  })

  it("renders non-strings as JSON so their type survives", () => {
    expect(inlineDraft(42)).toBe("42")
    expect(inlineDraft(false)).toBe("false")
    expect(inlineDraft(null)).toBe("null")
    expect(inlineDraft({ $oid: "507f1f77bcf86cd799439011" })).toBe(
      '{"$oid":"507f1f77bcf86cd799439011"}',
    )
    expect(inlineDraft(undefined)).toBe("")
  })

  it("keeps the JSON form for multi-line strings, which an input cannot hold", () => {
    expect(inlineDraft("line1\nline2")).toBe('"line1\\nline2"')
  })
})

describe("parseInlineDraft", () => {
  it("round-trips a single-line string cell verbatim, even when it looks like JSON", () => {
    expect(parseInlineDraft("hello", "old")).toEqual({ ok: true, value: "hello" })
    expect(parseInlineDraft("  spaced  ", "old")).toEqual({ ok: true, value: "  spaced  " })
    expect(parseInlineDraft("123", "old")).toEqual({ ok: true, value: "123" })
    expect(parseInlineDraft('"quoted"', "old")).toEqual({ ok: true, value: '"quoted"' })
    expect(parseInlineDraft('say "hi"', "old")).toEqual({ ok: true, value: 'say "hi"' })
    expect(parseInlineDraft("C:\\temp", "old")).toEqual({ ok: true, value: "C:\\temp" })
  })

  it("keeps an empty string instead of unsetting the field", () => {
    expect(parseInlineDraft("", "old")).toEqual({ ok: true, value: "" })
    expect(parseInlineDraft("", "")).toEqual({ ok: true, value: "" })
  })

  it("parses JSON for typed cells so the BSON type is preserved", () => {
    expect(parseInlineDraft("42", 1)).toEqual({ ok: true, value: 42 })
    expect(parseInlineDraft("true", false)).toEqual({ ok: true, value: true })
    expect(parseInlineDraft("null", null)).toEqual({ ok: true, value: null })
    expect(parseInlineDraft('{"$oid":"507f1f77bcf86cd799439011"}', null)).toEqual({
      ok: true,
      value: { $oid: "507f1f77bcf86cd799439011" },
    })
  })

  it("round-trips multi-line strings through their JSON form", () => {
    expect(parseInlineDraft('"line1\\nline2"', "old\nvalue")).toEqual({
      ok: true,
      value: "line1\nline2",
    })
  })

  it("rejects invalid JSON for typed cells", () => {
    expect(parseInlineDraft("hello", 1)).toEqual({ ok: false })
    expect(parseInlineDraft("{oops", null)).toEqual({ ok: false })
    expect(parseInlineDraft("hello", "old\nvalue")).toEqual({ ok: false })
  })

  it("accepts bare text for a missing field but keeps JSON when it parses", () => {
    expect(parseInlineDraft("hello", undefined)).toEqual({ ok: true, value: "hello" })
    expect(parseInlineDraft("123", undefined)).toEqual({ ok: true, value: 123 })
    expect(parseInlineDraft('{"a":1}', undefined)).toEqual({ ok: true, value: { a: 1 } })
  })

  it("unsets a non-string cell when the draft is cleared", () => {
    expect(parseInlineDraft("", 42)).toEqual({ ok: true, value: undefined })
    expect(parseInlineDraft("   ", null)).toEqual({ ok: true, value: undefined })
    expect(parseInlineDraft("", "old\nvalue")).toEqual({ ok: true, value: undefined })
  })
})
