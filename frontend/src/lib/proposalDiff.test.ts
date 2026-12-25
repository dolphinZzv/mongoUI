import { describe, expect, it } from "vitest"

import { applyUpdatePreview, lineDiff, updateSampleDiff } from "@/lib/proposalDiff"

describe("proposal diff", () => {
  it("applies common update operators to a sample document", () => {
    const result = applyUpdatePreview(
      { _id: "1", name: "old", count: 2, tags: ["a"] },
      { $set: { "profile.city": "Shanghai" }, $unset: { name: "" }, $inc: { count: 3 }, $push: { tags: "b" } },
    )
    expect(result).toEqual({ _id: "1", count: 5, tags: ["a", "b"], profile: { city: "Shanghai" } })
  })

  it("builds before/after diff data and line diff", () => {
    const diff = updateSampleDiff({
      operation: "update",
      update: { $set: { status: "paid" } },
      sample: [{ _id: "1", status: "pending" }],
    })
    expect(diff?.before.status).toBe("pending")
    expect(diff?.after.status).toBe("paid")
    const lines = lineDiff("a\nb", "a\nc")
    expect(lines.map((line) => line.type)).toEqual(["same", "del", "add"])
  })
})
