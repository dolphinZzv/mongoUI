import { describe, expect, it } from "vitest"

import { qrCodeData, qrSvgMarkup } from "@/lib/qr"

describe("qrCodeData", () => {
  it("builds a module path for short and unicode values", () => {
    const short = qrCodeData("hello")
    expect(short).not.toBeNull()
    expect(short?.size).toBeGreaterThanOrEqual(21)
    expect(short?.path).toMatch(/^M\d+ \d+h1v1h-1z/)
    expect(qrCodeData("你好，MongoUI")).not.toBeNull()
    expect(qrSvgMarkup("hello")).toContain("<svg")
  })

  it("returns null for empty or unsupported values", () => {
    expect(qrCodeData("")).toBeNull()
    expect(qrCodeData(null)).toBeNull()
    expect(qrCodeData({ a: 1 })).toBeNull()
    expect(qrCodeData("x".repeat(5000))).toBeNull()
  })
})
