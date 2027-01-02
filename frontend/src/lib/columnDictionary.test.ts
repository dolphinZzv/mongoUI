import { describe, expect, it } from "vitest"

import { dictionaryValueKey, findDictionaryEntry } from "@/lib/columnDictionary"

describe("column dictionary lookup", () => {
  it("matches raw JSON keys and formatted BSON values", () => {
    const entries = [
      { value: '{"$oid":"66f1a1b2c3d4e5f60718293a"}', label: "JSON key" },
      { value: "66f1a1b2c3d4e5f60718293a", label: "Hex id" },
    ]
    const value = { $oid: "66f1a1b2c3d4e5f60718293a" }
    expect(dictionaryValueKey(value)).toBe('{"$oid":"66f1a1b2c3d4e5f60718293a"}')
    expect(findDictionaryEntry(entries, value)?.label).toBe("JSON key")
    expect(findDictionaryEntry([entries[1]], value)?.label).toBe("Hex id")
    expect(findDictionaryEntry(entries, "plain")).toBeUndefined()
  })
})
