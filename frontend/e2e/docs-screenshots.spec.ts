import { mkdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { expect, test, type Page } from "@playwright/test"

import { E2E_MONGO_URI } from "./credentials"
import { readState } from "./state"

const state = readState()
const docsDir =
  process.env.MONGOUI_DOCS_DIR ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs")
const apiBase = `/api/connections/${state.connectionId}`
const collectionPath = (collection: string) =>
  `/connections/${encodeURIComponent(state.connectionId)}/databases/demo/collections/${encodeURIComponent(collection)}`

test.use({
  locale: "zh-CN",
  colorScheme: "light",
  viewport: { width: 1440, height: 900 },
})

const oid = (value: number) => ({
  $oid: `66f1a1b2c3d4e5f6${value.toString(16).padStart(8, "0")}`,
})

const users = [
  ["Vint Cerf", "vint.cerf@example.com", 42, "disabled", ["pro"], 43],
  ["Anita Borg", "anita.borg@example.com", 35, "pending", ["pro", "beta"], 30],
  ["James Gosling", "james.gosling@example.com", 28, "active", ["beta"], 17],
  ["Radia Perlman", "radia.perlman@example.com", 51, "disabled", ["pro"], 4],
  ["Ken Thompson", "ken.thompson@example.com", 44, "pending", ["pro", "beta"], 91],
  ["Barbara Liskov", "barbara.liskov@example.com", 37, "active", ["beta"], 78],
  ["Dennis Ritchie", "dennis.ritchie@example.com", 30, "disabled", ["pro"], 65],
  ["Margaret Hamilton", "margaret.hamilton@example.com", 53, "pending", ["pro", "beta"], 52],
  ["Linus Torvalds", "linus.torvalds@example.com", 46, "active", ["beta"], 39],
  ["Grace Hopper", "grace.hopper@example.com", 39, "disabled", ["pro"], 26],
  ["Alan Turing", "alan.turing@example.com", 32, "pending", ["pro", "beta"], 13],
  ["Ada Lovelace", "ada.lovelace@example.com", 25, "active", ["beta"], 0],
] as const

const regions = ["EMEA", "APAC", "NA"]
const statuses = ["paid", "pending", "refunded", "shipped"]
const customers = ["Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark"]
const topOrderIndex = 39
const topOrderNo = 10000 + topOrderIndex

async function seedDemoData(page: Page) {
  await page.request.delete(`${apiBase}/databases/demo`)
  await page.request.put(apiBase, {
    data: {
      name: "Local Demo",
      uri: E2E_MONGO_URI,
      color: "#22c55e",
      readOnly: false,
    },
  })
  const insert = async (collection: string, documents: unknown[]) => {
    const response = await page.request.post(
      `${apiBase}/databases/demo/collections/${collection}/insert`,
      { data: { documents } },
    )
    expect(response.ok(), `seed ${collection}`).toBeTruthy()
  }
  await insert(
    "users",
    users.map(([name, email, age, status, tags, score], index) => ({
      _id: oid(100 + index),
      name,
      email,
      age,
      status,
      tags: [...tags],
      score,
      createdAt: {
        $date: new Date(Date.UTC(2026, index % 12, 1 + index, 9, 30)).toISOString(),
      },
    })),
  )
  await insert(
    "orders",
    Array.from({ length: topOrderIndex + 1 }, (_, index) => ({
      _id: oid(1000 + index),
      orderNo: 10000 + index,
      customer: customers[index % customers.length],
      region: regions[index % regions.length],
      status: statuses[index % statuses.length],
      amount: Math.round((80 + ((index * 37) % 220)) * 100) / 100,
      latencyMs: 80 + ((index * 53) % 360),
      createdDate: {
        $date: new Date(Date.UTC(2026, 11, 1 + (index % 30), 12)).toISOString(),
      },
      tags: index % 2 === 0 ? ["standard", "web"] : ["vip"],
    })),
  )
  await insert("order_details", [
    { _id: oid(2001), orderNo: topOrderNo, customer: "Alice", status: "paid", amount: 120 },
    { _id: oid(2002), orderNo: topOrderNo, customer: "Bob", status: "pending", amount: 80 },
    { _id: oid(2003), orderNo: topOrderNo, customer: "Carol", status: "paid", amount: 200 },
    { _id: oid(2004), orderNo: topOrderNo, customer: "Dave", status: "paid", amount: 300 },
    { _id: oid(2005), orderNo: topOrderNo, customer: "Eve", status: "failed", amount: 50 },
  ])
}

async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded")
  await page.waitForTimeout(300)
}

test("captures README screenshots from the real UI", { tag: "@docs" }, async ({ page }) => {
  test.setTimeout(150_000)
  const skipAi = process.env.MONGOUI_DOCS_SKIP_AI === "1"
  const longcatKey = process.env.LONGCAT_API_KEY
  if (!skipAi && !longcatKey) {
    throw new Error(
      "LONGCAT_API_KEY is required for README screenshots; configure it in the gitignored .env file.",
    )
  }
  mkdirSync(docsDir, { recursive: true })
  await page.addInitScript(
    ({ connectionId }) => {
      localStorage.setItem("mongoui-lang", "zh")
      localStorage.setItem("mongoui-theme", "light")
      localStorage.setItem(
        "mongoui-sidebar-expanded",
        JSON.stringify({
          conns: { [connectionId]: true },
          dbs: { [`${connectionId}::demo`]: true },
        }),
      )
    },
    { connectionId: state.connectionId },
  )

  await seedDemoData(page)
  // Keep the docs sidebar clean: remove the throwaway database created by the
  // generic E2E global setup; the demo database above is self-contained.
  await page.request.delete(`${apiBase}/databases/${state.database}`)

  // 1. Collection browser (README collection overview).
  await page.goto(collectionPath("users"))
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  await settle(page)
  await page.screenshot({ path: path.join(docsDir, "home-light.png") })

  // 2. Cell context menu.
  await page.goto(collectionPath("orders"))
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  await page
    .locator('tbody tr[data-row-index="2"] td[data-column="amount"]')
    .click({ button: "right" })
  await page.locator("[data-cell-menu]").waitFor()
  await settle(page)
  await page.screenshot({ path: path.join(docsDir, "cell-context-filter.png") })
  await page.keyboard.press("Escape")

  // 3. Hover subquery renderer with paginated table and secondary filter.
  const ordersPrefsKey = `mongoui-columns:${state.connectionId}:demo:orders`
  // Leave the tab first so its pagehide flush cannot overwrite the seeded prefs.
  await page.goto("/")
  await page.evaluate(
    ({ key }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          order: [],
          hidden: [],
          widths: {},
          pinned: ["_id"],
          pinnedRight: [],
          dictionaries: {},
          renderers: { orderNo: "subquery" },
          subqueries: {
            orderNo: { database: "", collection: "order_details", field: "orderNo", limit: 2 },
          },
          colors: {},
        }),
      )
    },
    { key: ordersPrefsKey },
  )
  await page.goto(collectionPath("orders"))
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  const trigger = page.locator(
    'tbody tr[data-row-index="0"] td[data-column="orderNo"] [data-subquery-trigger]',
  )
  await trigger.hover()
  const popover = page.getByTestId("subquery-popover")
  await expect(popover).toBeVisible()
  await expect(popover.getByTestId("subquery-table")).toContainText("Alice")
  await popover.locator("#subquery-filter").fill('{"status":"paid"}')
  await popover.getByTestId("subquery-apply-filter").click()
  await expect(popover.getByTestId("subquery-table")).toContainText("Carol")
  await settle(page)
  await page.screenshot({ path: path.join(docsDir, "subquery-render.png") })
  await page.keyboard.press("Escape")
  await page.goto("/")
  await page.evaluate((key) => localStorage.removeItem(key), ordersPrefsKey)

  // 4. Split table + chart view.
  await page.goto(collectionPath("orders"))
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  await page
    .locator('tbody tr[data-row-index="3"] td[data-column="amount"]')
    .click()
  await page.getByRole("button", { name: "可视化当前结果" }).click()
  await page.locator('aside svg[role="img"]').first().waitFor({ timeout: 60_000 })
  await settle(page)
  await page.screenshot({ path: path.join(docsDir, "split-view.png") })

  // 5. Shared dashboard with pinned charts.
  const chartBase = {
    sort: "none",
    limit: 50,
    group: "",
    stacked: false,
    timeBucket: "none",
    others: true,
    showValues: true,
    numberFormat: "auto",
    unit: "",
    decimals: null,
    percentStacked: false,
    referenceLine: null,
    timeZone: "utc",
    yAxisScale: "none",
    xAxisFormat: "auto",
    refreshInterval: 0,
    liveWindowMinutes: 0,
    alertOperator: "off",
    alertThreshold: null,
  }
  const saveViews = async (scope: string, views: unknown[]) => {
    const current = await page.request.get(
      `/api/chart-views?scope=${encodeURIComponent(scope)}`,
    )
    const version =
      current.ok()
        ? (((await current.json()) as { data?: { version?: number } }).data?.version ?? 0)
        : 0
    const response = await page.request.put("/api/chart-views", {
      data: { scope, version, views },
    })
    expect(response.ok()).toBeTruthy()
  }
  await saveViews(`${state.connectionId}::demo::orders`, [
    {
      id: "docs-region",
      name: "各区域订单金额",
      pinned: true,
      shared: true,
      filter: "{}",
      config: {
        ...chartBase,
        type: "bar",
        x: "region",
        y: ["amount"],
        aggregate: "sum",
        sort: "desc",
        showValues: true,
        unit: "¥",
        decimals: 0,
        title: "各区域订单金额",
      },
    },
    {
      id: "docs-trend",
      name: "每日订单金额",
      pinned: true,
      shared: true,
      filter: "{}",
      config: {
        ...chartBase,
        type: "line",
        x: "createdDate",
        y: ["amount"],
        aggregate: "sum",
        timeBucket: "day",
        sort: "asc",
        limit: 100,
        xAxisFormat: "date",
        title: "每日订单金额",
      },
    },
    {
      id: "docs-status",
      name: "订单状态分布",
      pinned: true,
      shared: true,
      filter: "{}",
      config: {
        ...chartBase,
        type: "pie",
        x: "status",
        y: [],
        aggregate: "count",
        title: "订单状态分布",
      },
    },
  ])
  await saveViews(`${state.connectionId}::demo::users`, [
    {
      id: "docs-user-status",
      name: "用户状态分布",
      pinned: true,
      shared: true,
      filter: "{}",
      config: {
        ...chartBase,
        type: "hbar",
        x: "status",
        y: [],
        aggregate: "count",
        title: "用户状态分布",
      },
    },
  ])
  await page.goto("/dashboard")
  await expect(page.locator('svg[role="img"]').first()).toBeVisible({ timeout: 60_000 })
  await page.getByLabel("列数").click()
  await page.getByRole("option", { name: "3 列", exact: true }).click()
  await expect(page.locator(".dashboard-grid-custom")).toBeVisible()
  await settle(page)
  await page.screenshot({ path: path.join(docsDir, "dashboard-light.png") })
  if (skipAi) return

  // 6. AI assistant with the real LongCat provider (no fake AI server).
  const aiResponse = await page.request.put("/api/ai", {
    data: {
      provider: "openai",
      baseURL: process.env.LONGCAT_BASE_URL || "https://api.longcat.chat/openai/v1",
      model: process.env.LONGCAT_MODEL || "LongCat-2.6-Flash-Preview",
      apiKey: longcatKey,
      apiMode: "chat",
      handoffMode: "manual",
    },
  })
  expect(aiResponse.ok()).toBeTruthy()
  await page.goto(collectionPath("orders"))
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  const dock = page.locator("[data-agent-dock]")
  await dock.getByRole("button", { name: "展开" }).click()
  await dock
    .locator("textarea")
    .fill("请直接用中文输出一个 Markdown 表格（不要调用工具），对比 EMEA、APAC、NA 三个区域的订单监控关注点，并给 1 条简短建议。必须包含表格。")
  const chatResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/ai/agent/chat"),
    { timeout: 60_000 },
  )
  await dock.getByRole("button", { name: "发送" }).click()
  const response = await chatResponse
  expect(response.ok()).toBeTruthy()
  await Promise.race([
    response.finished(),
    new Promise((_, reject) => setTimeout(() => reject(new Error("LongCat response timeout")), 60_000)),
  ])
  await expect(dock.locator("table").first()).toBeVisible({ timeout: 30_000 })
  await expect(dock.locator(".text-destructive")).toHaveCount(0)
  await settle(page)
  await page.screenshot({ path: path.join(docsDir, "agent-dock-markdown.png") })
})
