import { createServer, type Server } from "node:http"

import { expect, test, type Page } from "@playwright/test"

const FAKE_PORT = 18223

let server: Server

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
      res.writeHead(404)
      res.end()
      return
    }
    let body = ""
    req.on("data", (chunk) => {
      body += chunk
    })
    req.on("end", () => {
      let system = ""
      try {
        const parsed = JSON.parse(body) as { messages?: { role?: string; content?: string }[] }
        system = parsed.messages?.[0]?.content ?? ""
      } catch {
        /* ignore */
      }
      const content = system.includes("handoff brief")
        ? "# Handoff\nE2E summary"
        : "Hello from E2E AI"
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content } }],
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(FAKE_PORT, "127.0.0.1", resolve))
})

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  )
})

async function configureAI(page: Page, patch: Record<string, unknown> = {}) {
  const response = await page.request.put("/api/ai", {
    data: {
      provider: "openai",
      baseURL: `http://127.0.0.1:${FAKE_PORT}`,
      model: "e2e-fake",
      apiKey: "e2e-key",
      apiMode: "chat",
      handoffMode: "manual",
      ...patch,
    },
  })
  expect(response.ok()).toBeTruthy()
}

test("chats with the AI dock and manually hands off context", async ({ page }) => {
  await configureAI(page)
  await page.goto("/")
  const dock = page.locator("[data-agent-dock]")
  await dock.getByRole("button", { name: "Expand" }).click()
  await dock.locator("textarea").fill("hello e2e")
  await dock.getByRole("button", { name: "Send" }).click()
  await expect(dock.getByText("Hello from E2E AI")).toBeVisible()
  await dock.getByRole("button", { name: "Handoff context" }).click()
  await expect(dock.getByRole("button", { name: "Manual context handoff" })).toBeVisible()
  await expect(dock.getByText("E2E summary")).toBeVisible()
})

test("warns before enabling browser JS execution", async ({ page }) => {
  await configureAI(page, { allowAgentJS: false })
  await page.goto("/")
  await page.getByRole("button", { name: "Settings" }).click()
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI / BYOK" }).click()
  const toggle = page.getByRole("switch", { name: "Allow AI to execute browser JS" })
  await toggle.click()
  await expect(page.getByText("Enable browser JS execution?")).toBeVisible()
  await page.getByRole("button", { name: "I understand the risk, enable it" }).click()
  await expect(
    page.getByText("Enabled: AI can execute JavaScript directly in the current browser page. Use with caution."),
  ).toBeVisible()
  await toggle.click()
  await expect(
    page.getByText("Enabled: AI can execute JavaScript directly in the current browser page. Use with caution."),
  ).toHaveCount(0)
})

test("shows a clear warning for the ADK provider", async ({ page }) => {
  await configureAI(page, {
    provider: "adk",
    adkEndpoint: "http://127.0.0.1:8000",
    adkAppName: "mongoui",
    adkUserID: "mongoui",
  })
  await page.goto("/")
  const dock = page.locator("[data-agent-dock]")
  await dock.getByRole("button", { name: "Expand" }).click()
  await expect(
    dock.getByText(
      "The current Google ADK configuration does not support tool calling for the built-in assistant. Switch to an OpenAI-compatible or Gemini model; ADK remains available for natural-language filters and MQL fixes.",
    ),
  ).toBeVisible()
})
