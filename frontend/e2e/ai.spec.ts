import { createServer, type Server } from "node:http"

import { expect, test, type Page } from "@playwright/test"

const FAKE_PORT = 18223

let server: Server

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/models") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ data: [{ id: "e2e-fake" }, { id: "e2e-fake-2" }] }))
      return
    }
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
      let messages: { role?: string; content?: string }[] = []
      let stream = false
      try {
        const parsed = JSON.parse(body) as {
          messages?: { role?: string; content?: string }[]
          stream?: boolean
        }
        messages = parsed.messages ?? []
        system = messages[0]?.content ?? ""
        stream = Boolean(parsed.stream)
      } catch {
        /* ignore */
      }
      if (system.includes("handoff brief")) {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "# Handoff\nE2E summary" } }],
          }),
        )
        return
      }
      const lastUser = [...messages].reverse().find((message) => message.role === "user")
      if (lastUser?.content?.includes("render qrcode")) {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "Here is the link: https://example.com/qr-chat",
                },
              },
            ],
          }),
        )
        return
      }
      if (stream && lastUser?.content?.includes("stream it")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`)
        setTimeout(() => {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "streamed" } }] })}\n\n`)
          res.end("data: [DONE]\n\n")
        }, 800)
        return
      }
      if (lastUser?.content?.includes("run two tools") && !messages.some((m) => m.role === "tool")) {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "mongoui_list_connections", arguments: "{}" },
                    },
                    {
                      id: "call_2",
                      type: "function",
                      function: { name: "mongoui_list_connections", arguments: "{}" },
                    },
                  ],
                },
              },
            ],
          }),
        )
        return
      }
      const content = lastUser?.content?.includes("run two tools")
        ? "Tools finished"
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

test("chats with the AI dock and manually hands off context", { tag: "@smoke" }, async ({ page }) => {
  await configureAI(page)
  let settingsRequests = 0
  page.on("request", (request) => {
    if (request.method() === "GET" && request.url().endsWith("/api/ai")) settingsRequests += 1
  })
  await page.goto("/")
  const dock = page.locator("[data-agent-dock]")
  await expect(dock).toHaveClass(/rounded-full/)
  expect(settingsRequests).toBe(0)
  await dock.getByRole("button", { name: "Expand" }).click()
  await expect(dock).toHaveClass(/rounded-xl/)
  await expect.poll(() => settingsRequests).toBeGreaterThan(0)
  await dock.locator("textarea").fill("hello e2e")
  await dock.getByRole("button", { name: "Send" }).click()
  await expect(dock.getByText("Hello from E2E AI")).toBeVisible()
  await dock.getByRole("button", { name: "Handoff context" }).click()
  await expect(dock.getByRole("button", { name: "Manual context handoff" })).toBeVisible()
  await expect(dock.getByText("E2E summary")).toBeVisible()
})

test("streams assistant text deltas before the turn finishes", async ({ page }) => {
  await configureAI(page)
  await page.goto("/")
  const dock = page.locator("[data-agent-dock]")
  await dock.getByRole("button", { name: "Expand" }).click()
  await dock.locator("textarea").fill("stream it")
  await dock.getByRole("button", { name: "Send" }).click()
  await expect(dock.getByText("Hello", { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(dock.getByText("Hello streamed")).toBeVisible({ timeout: 15_000 })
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
      "The current Google ADK configuration does not support tool calling for the built-in assistant. Switch to an OpenAI-compatible, Gemini, or Anthropic model; ADK remains available for natural-language filters and MQL fixes.",
    ),
  ).toBeVisible()
})

test("collapses consecutive tool calls into a count", async ({ page }) => {
  await configureAI(page)
  await page.goto("/")
  const dock = page.locator("[data-agent-dock]")
  await dock.getByRole("button", { name: "Expand" }).click()
  await dock.locator("textarea").fill("run two tools")
  await dock.getByRole("button", { name: "Send" }).click()
  await expect(dock.getByText("Tools finished")).toBeVisible({ timeout: 20_000 })
  const group = dock.getByRole("button", { name: "Tool calls (2)" })
  await expect(group).toBeVisible()
  await group.click()
  await expect(dock.getByText("Tool: mongoui_list_connections")).toHaveCount(2)
})

test("renders a QR code for a URL in an assistant reply", async ({ page }) => {
  await configureAI(page)
  await page.goto("/")
  const dock = page.locator("[data-agent-dock]")
  await dock.getByRole("button", { name: "Expand" }).click()
  await dock.locator("textarea").fill("render qrcode for this url")
  await dock.getByRole("button", { name: "Send" }).click()
  const qr = dock.locator('[data-qr="true"] svg')
  await expect(qr).toBeVisible({ timeout: 15_000 })
  const box = await qr.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(40)
  expect(box?.height ?? 0).toBeGreaterThan(40)
  await page.screenshot({ path: "/tmp/mongoui-qr-chat.png" })
})

test("switches BYOK profiles and models from the dock picker", { tag: "@smoke" }, async ({ page }) => {
  await configureAI(page)
  const createProfile = async (name: string, model: string) => {
    const response = await page.request.post("/api/ai/profiles", {
      data: {
        name,
        provider: "openai",
        baseURL: `http://127.0.0.1:${FAKE_PORT}`,
        model,
        apiKey: "e2e-key",
        apiMode: "chat",
      },
    })
    expect(response.ok()).toBeTruthy()
    const body = (await response.json()) as { data: { profile: { id: string } } }
    return body.data.profile.id
  }
  const firstId = await createProfile("E2E Profile A", "e2e-fake")
  const secondId = await createProfile("E2E Profile B", "e2e-fake-2")
  try {
    await page.goto("/")
    const dock = page.locator("[data-agent-dock]")
    await dock.getByRole("button", { name: "Expand" }).click()
    const picker = dock.getByTestId("agent-model-picker")
    await expect(picker).toBeVisible()

    await picker.click()
    await dock.getByTestId(`agent-profile-option-${firstId}`).click()
    await expect(picker).toHaveAttribute("title", /E2E Profile A: openai \/ e2e-fake/)

    await picker.click()
    await dock.getByTestId(`agent-profile-option-${secondId}`).click()
    await expect(picker).toHaveAttribute("title", /E2E Profile B: openai \/ e2e-fake-2/)

    await picker.click()
    await expect(dock.getByTestId("agent-model-option-e2e-fake")).toBeVisible()
    await dock.getByTestId("agent-model-option-e2e-fake").click()
    await expect(picker).toHaveAttribute("title", /openai \/ e2e-fake$/)
  } finally {
    await page.request.delete(`/api/ai/profiles/${firstId}`)
    await page.request.delete(`/api/ai/profiles/${secondId}`)
  }
})
