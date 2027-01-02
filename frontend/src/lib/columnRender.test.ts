import { describe, expect, it } from "vitest"

import {
  durationMilliseconds,
  formatDurationValue,
  toDisplayDate,
} from "@/lib/columnRender"

describe("formatDurationValue", () => {
  it("formats millisecond numbers", () => {
    expect(formatDurationValue(0)).toBe("0 ms")
    expect(formatDurationValue(12.4)).toBe("12 ms")
    expect(formatDurationValue(1500)).toBe("1.50 s")
    expect(formatDurationValue(90_000)).toBe("1.5 min")
    expect(formatDurationValue(3_600_000)).toBe("1.0 h")
  })

  it("accepts numeric strings and BSON numerics", () => {
    expect(formatDurationValue("250")).toBe("250 ms")
    expect(formatDurationValue({ $numberLong: "1500" })).toBe("1.50 s")
    expect(formatDurationValue({ $numberDecimal: "60000" })).toBe("1.0 min")
    expect(formatDurationValue({ $numberDouble: "1500.5" })).toBe("1.50 s")
  })

  it("keeps negative durations readable and rejects non-numbers", () => {
    expect(formatDurationValue(-1500)).toBe("-1.50 s")
    expect(durationMilliseconds("abc")).toBeNull()
    expect(formatDurationValue(null)).toBeNull()
    expect(formatDurationValue(true)).toBeNull()
  })
})

import { safeImageSrc, safeLinkHref } from "@/lib/columnRender"

describe("template renderer URL validation", () => {
  it("allows http(s), mailto, tel and relative links", () => {
    expect(safeLinkHref("https://example.com/a?b=1")).toBe("https://example.com/a?b=1")
    expect(safeLinkHref("mailto:hi@example.com")).toBe("mailto:hi@example.com")
    expect(safeLinkHref("/docs/start")).toBe("/docs/start")
    expect(safeLinkHref("example.com")).toBe("example.com")
  })

  it("rejects script and data URLs for links", () => {
    expect(safeLinkHref("javascript:alert(1)")).toBeNull()
    expect(safeLinkHref(" java\nscript:alert(1)")).toBeNull()
    expect(safeLinkHref("data:text/html,<script>alert(1)</script>")).toBeNull()
    expect(safeLinkHref("")).toBeNull()
    expect(safeLinkHref({ $oid: "abc" })).toBeNull()
  })

  it("allows safe image URLs and blocks svg/script data", () => {
    expect(safeImageSrc("https://example.com/a.png")).toBe("https://example.com/a.png")
    expect(safeImageSrc("/img/a.png")).toBe("/img/a.png")
    expect(safeImageSrc("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA")
    expect(safeImageSrc("data:image/svg+xml;base64,AAAA")).toBeNull()
    expect(safeImageSrc("javascript:alert(1)")).toBeNull()
    expect(safeImageSrc(null)).toBeNull()
  })
})

describe("toDisplayDate", () => {
  it("parses BSON dates, ISO strings and extended numeric dates", () => {
    expect(toDisplayDate({ $date: "2026-12-10T12:00:00.000Z" })?.toISOString()).toBe(
      "2026-12-10T12:00:00.000Z",
    )
    expect(toDisplayDate("2026-12-10T12:00:00.000Z")?.toISOString()).toBe(
      "2026-12-10T12:00:00.000Z",
    )
    expect(toDisplayDate({ $date: { $numberLong: "1700000000000" } })?.getTime()).toBe(
      1700000000000,
    )
    expect(toDisplayDate({ $numberDouble: "1700000000000" })?.getTime()).toBe(1700000000000)
    expect(toDisplayDate("not a date")).toBeNull()
  })
})
