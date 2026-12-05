import { describe, expect, it } from "vitest"

import { buildFilter, parseFilter } from "./model"

describe("query builder model", () => {
  it("round-trips nested AND / OR groups", () => {
    const source = {
      $and: [
        { status: "active" },
        { $or: [{ region: "eu" }, { region: "us" }] },
      ],
    }
    expect(buildFilter(parseFilter(JSON.stringify(source)))).toEqual(source)
  })

  it("parses operator values and arrays", () => {
    const source = { amount: { $gte: 10 }, tags: { $in: ["a", "b"] } }
    expect(buildFilter(parseFilter(JSON.stringify(source)))).toEqual({
      $and: [{ amount: { $gte: 10 } }, { tags: { $in: ["a", "b"] } }],
    })
  })

  it("returns an empty filter for invalid input", () => {
    expect(buildFilter(parseFilter("{not json"))).toEqual({})
  })
})
