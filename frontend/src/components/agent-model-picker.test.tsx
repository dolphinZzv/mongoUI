import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { AgentModelPicker } from "@/components/agent-model-picker"
import { I18nProvider } from "@/lib/i18n"
import type { AIProfile } from "@/lib/types"

const profiles: AIProfile[] = [
  {
    id: "p1",
    name: "Production",
    provider: "openai",
    baseURL: "https://api.openai.com/v1",
    model: "gpt-4o",
    apiMode: "chat",
    adkEndpoint: "",
    adkAppName: "",
    adkUserID: "",
    openCodeSessionID: "",
    hasAPIKey: true,
    hasADKToken: false,
    apiKeyMasked: "sk-****1234",
    adkTokenMasked: "",
    updatedAt: "2026-01-01T00:00:00Z",
  },
]

function renderPicker(model: string, activeProfileId = "p1") {
  return renderToStaticMarkup(
    <I18nProvider>
      <AgentModelPicker
        provider="openai"
        model={model}
        profiles={profiles}
        activeProfileId={activeProfileId}
        models={[]}
        loadingModels={false}
        modelsError=""
        switching={false}
        busy={false}
        onOpen={() => undefined}
        onRefreshModels={() => undefined}
        onSelectProfile={() => undefined}
        onSelectModel={() => undefined}
      />
    </I18nProvider>,
  )
}

describe("AgentModelPicker", () => {
  it("renders the active model and profile in the closed trigger", () => {
    const html = renderPicker("gpt-4o")
    expect(html).toContain('data-testid="agent-model-picker"')
    expect(html).toContain("gpt-4o")
    expect(html).toContain("Production: openai / gpt-4o")
    expect(html).toContain("Switch model or BYOK configuration")
  })

  it("falls back to the provider when no model is selected", () => {
    const html = renderPicker("", "")
    expect(html).toContain(">openai<")
    expect(html).toContain("openai /")
  })
})
