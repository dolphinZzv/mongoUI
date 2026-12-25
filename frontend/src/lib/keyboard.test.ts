import { describe, expect, it } from "vitest"

import { isEditableTarget } from "@/lib/keyboard"

describe("keyboard guards", () => {
  it("recognizes editable targets", () => {
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget({ tagName: "DIV" } as unknown as EventTarget)).toBe(false)
    expect(isEditableTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true)
    expect(
      isEditableTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget),
    ).toBe(true)
  })
})
