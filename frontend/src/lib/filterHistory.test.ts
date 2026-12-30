import { describe, expect, it } from "vitest"

import { navigateFilterHistory, type FilterHistoryCursor } from "@/lib/filterHistory"

const baseConditions = {
  hasSelection: false,
  onFirstLine: true,
  onLastLine: true,
  completionOpen: false,
}
const fresh = (): FilterHistoryCursor => ({ index: null, stash: "" })

describe("navigateFilterHistory", () => {
  it("stashes the draft and cycles through newest-first history", () => {
    const history = ['{"region":"APAC"}', '{"region":"EMEA"}', "{}"]
    let cursor = fresh()
    const up1 = navigateFilterHistory(history, "draft", cursor, "up", baseConditions)
    expect(up1).toEqual({
      handled: true,
      value: '{"region":"APAC"}',
      cursor: { index: 0, stash: "draft" },
    })
    cursor = up1.cursor
    const up2 = navigateFilterHistory(history, up1.value, cursor, "up", baseConditions)
    expect(up2.value).toBe('{"region":"EMEA"}')
    expect(up2.cursor.index).toBe(1)
    cursor = up2.cursor
    const up3 = navigateFilterHistory(history, up2.value, cursor, "up", baseConditions)
    expect(up3.value).toBe("{}")
    expect(up3.cursor.index).toBe(2)
    cursor = up3.cursor
    const up4 = navigateFilterHistory(history, up3.value, cursor, "up", baseConditions)
    expect(up4).toEqual({ handled: true, value: "{}", cursor })
  })

  it("moves back toward newest and restores the stashed draft", () => {
    const history = ["newest", "older"]
    let state = navigateFilterHistory(history, "", fresh(), "up", baseConditions)
    state = navigateFilterHistory(history, state.value, state.cursor, "up", baseConditions)
    expect(state.value).toBe("older")
    const down1 = navigateFilterHistory(history, state.value, state.cursor, "down", baseConditions)
    expect(down1.value).toBe("newest")
    expect(down1.cursor.index).toBe(0)
    const down2 = navigateFilterHistory(history, down1.value, down1.cursor, "down", baseConditions)
    expect(down2).toEqual({ handled: true, value: "", cursor: { index: null, stash: "" } })
    const down3 = navigateFilterHistory(history, down2.value, down2.cursor, "down", baseConditions)
    expect(down3.handled).toBe(false)
  })

  it("ignores history when there is a selection or when moving inside multiline input", () => {
    const history = ["a", "b"]
    expect(
      navigateFilterHistory(history, "hello", fresh(), "up", {
        ...baseConditions,
        hasSelection: true,
      }).handled,
    ).toBe(false)
    expect(
      navigateFilterHistory(history, "line1\nline2", fresh(), "up", {
        ...baseConditions,
        onFirstLine: false,
      }).handled,
    ).toBe(false)

    const browsing = navigateFilterHistory(history, "", fresh(), "up", baseConditions)
    expect(
      navigateFilterHistory(history, browsing.value, browsing.cursor, "down", {
        ...baseConditions,
        onLastLine: false,
      }).handled,
    ).toBe(false)
  })

  it("lets empty input recall history even when completion is open, but not non-empty input", () => {
    const history = ['{"a":1}']
    expect(
      navigateFilterHistory(history, "", fresh(), "up", {
        ...baseConditions,
        completionOpen: true,
      }).handled,
    ).toBe(true)
    expect(
      navigateFilterHistory(history, "{\"a", fresh(), "up", {
        ...baseConditions,
        completionOpen: true,
      }).handled,
    ).toBe(false)
  })

  it("does nothing when history is empty", () => {
    expect(navigateFilterHistory([], "", fresh(), "up", baseConditions).handled).toBe(false)
  })
})
