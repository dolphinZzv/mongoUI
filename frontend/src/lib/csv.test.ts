import { describe, expect, it } from "vitest"

import { csvField, csvSafe } from "./csv"

describe("csvField", () => {
  it("leaves simple values untouched", () => {
    expect(csvField("plain")).toBe("plain")
    expect(csvField("a-b")).toBe("a-b")
  })

  it("quotes commas, quotes and line breaks", () => {
    expect(csvField("a,b")).toBe('"a,b"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField("line\nbreak")).toBe('"line\nbreak"')
    expect(csvField("cr\rbreak")).toBe('"cr\rbreak"')
  })
})

describe("csvSafe", () => {
  it("prefixes formula-looking values", () => {
    expect(csvSafe("=cmd")).toBe("'=cmd")
    expect(csvSafe("+1")).toBe("'+1")
    expect(csvSafe("@x")).toBe("'@x")
    expect(csvSafe("-10")).toBe("-10")
    expect(csvSafe("-cmd")).toBe("'-cmd")
    expect(csvSafe("plain")).toBe("plain")
  })
})
