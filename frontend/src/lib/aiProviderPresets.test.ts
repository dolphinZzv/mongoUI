import { describe, expect, it } from "vitest"

import { AI_PROVIDER_PRESETS } from "@/lib/aiProviderPresets"

describe("AI provider presets", () => {
  it("contains 20 unique presets with valid endpoints", () => {
    expect(AI_PROVIDER_PRESETS).toHaveLength(20)
    const ids = new Set(AI_PROVIDER_PRESETS.map((preset) => preset.id))
    expect(ids.size).toBe(AI_PROVIDER_PRESETS.length)
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0)
      expect(["openai", "anthropic"]).toContain(preset.provider)
      expect(() => new URL(preset.baseURL)).not.toThrow()
    }
  })
})
