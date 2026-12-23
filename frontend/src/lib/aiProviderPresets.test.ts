import { describe, expect, it } from "vitest"

import { AI_PROVIDER_PRESETS, newOpenCodeSessionId } from "@/lib/aiProviderPresets"

describe("AI provider presets", () => {
  it("contains unique presets with valid endpoints", () => {
    expect(AI_PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(18)
    expect(AI_PROVIDER_PRESETS.filter((preset) => preset.id.startsWith("mimo-"))).toHaveLength(2)
    expect(AI_PROVIDER_PRESETS.filter((preset) => preset.id.startsWith("opencode-"))).toHaveLength(2)
    const ids = new Set(AI_PROVIDER_PRESETS.map((preset) => preset.id))
    expect(ids.size).toBe(AI_PROVIDER_PRESETS.length)
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0)
      expect(["openai", "anthropic", "opencode"]).toContain(preset.provider)
      expect(() => new URL(preset.baseURL)).not.toThrow()
    }
  })

  it("generates OpenCode-compatible session ids", () => {
    const first = newOpenCodeSessionId()
    const second = newOpenCodeSessionId()
    expect(first).toMatch(/^ses_[a-zA-Z0-9_-]+$/)
    expect(second).not.toBe(first)
  })
})
