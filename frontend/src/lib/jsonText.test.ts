import { describe, expect, it } from "vitest"

import { jsonError, jsonObjectError, prettyJSONString } from "./jsonText"

describe("jsonError", () => {
  it("accepts valid JSON and empty input", () => {
    expect(jsonError("")).toBeNull()
    expect(jsonError('{"a":1}')).toBeNull()
  })

  it("adds a line/column when the engine reports a position", () => {
    const error = jsonError('{\n  "a": 1,\n  "b": }')
    expect(error).toMatch(/line 3, column 8/)
  })

  it("rejects non-object filters with a product hint", () => {
    expect(jsonObjectError("[]")).toContain("expected a JSON object")
    expect(jsonObjectError("42")).toContain("expected a JSON object")
    expect(jsonObjectError('{"a":1}')).toBeNull()
  })
})

describe("prettyJSONString", () => {
  it("formats strings that contain a JSON object or array", () => {
    expect(prettyJSONString('{"a":1,"b":[2,3]}')).toBe('{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}')
    expect(prettyJSONString('  [1,2]  ')).toBe("[\n  1,\n  2\n]")
  })

  it("leaves plain text, primitives and invalid JSON untouched", () => {
    expect(prettyJSONString("hello")).toBeNull()
    expect(prettyJSONString("123")).toBeNull()
    expect(prettyJSONString('"hello"')).toBeNull()
    expect(prettyJSONString("null")).toBeNull()
    expect(prettyJSONString("{oops")).toBeNull()
  })
})
