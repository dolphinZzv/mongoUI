import { expect, test } from "@playwright/test"

import { readState } from "./state"

test("renders the cross-connection dashboard", async ({ page }) => {
  await page.goto("/dashboard")
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
  await expect(page.getByText("Pinned charts shared by the team")).toBeVisible()
  await expect(page.getByText("Filter all charts")).toBeVisible()
  await expect(page.getByLabel("Auto refresh")).toBeVisible()
})

test("renders a pinned chart view and lazy-loads its chart", async ({ page }) => {
  const state = readState()
  const scope = `${state.connectionId}::${state.database}::${state.collection}`
  const response = await page.request.put("/api/chart-views", {
    data: {
      scope,
      version: 0,
      views: [
        {
          id: "e2e-pinned",
          name: "E2E Pinned",
          pinned: true,
          filter: "{}",
          config: { type: "bar", x: "region", y: [], aggregate: "count", title: "E2E Pinned" },
        },
      ],
    },
  })
  expect(response.ok()).toBeTruthy()
  await page.goto("/dashboard")
  await expect(page.getByText("E2E Pinned").first()).toBeVisible()
  await expect(page.locator('svg[role="img"]').first()).toBeVisible({ timeout: 30_000 })
})

test("customizes dashboard columns and supports free drag reordering", async ({ page }) => {
  const state = readState()
  const scope = `${state.connectionId}::${state.database}::${state.collection}`
  const existingRes = await page.request.get(
    `/api/chart-views?scope=${encodeURIComponent(scope)}`,
  )
  const existing = (await existingRes.json()) as { data: { version: number } }
  const views = ["A", "B", "C", "D"].map((name, index) => ({
    id: `layout-${index}`,
    name: `卡片 ${name}`,
    pinned: true,
    filter: "{}",
    config: {
      type: "bar",
      x: "region",
      y: [],
      aggregate: "count",
      title: `卡片 ${name}`,
    },
  }))
  const saved = await page.request.put("/api/chart-views", {
    data: { scope, version: existing.data.version ?? 0, views },
  })
  expect(saved.ok()).toBeTruthy()

  await page.goto("/dashboard")
  await expect(page.getByText("卡片 A").first()).toBeVisible({ timeout: 60_000 })

  await page.getByLabel("Columns").click()
  await page.getByRole("option", { name: "4 columns" }).click()
  const grid = page.locator(".dashboard-grid-custom")
  await expect(grid).toBeVisible()
  await expect
    .poll(() =>
      grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length),
    )
    .toBe(4)

  await page.getByRole("button", { name: "Edit layout" }).click()
  const keys = views.map(
    (view) => `${state.connectionId}:${scope}:${view.id}`,
  )
  const order = () =>
    page
      .locator("[data-dashboard-card]")
      .evaluateAll((cards) => cards.map((card) => card.getAttribute("data-dashboard-card")))
  await expect.poll(order).toEqual(keys)

  // Drag the last panel to the left half of the first panel (before it).
  await page.locator(`[data-dashboard-card="${keys[3]}"]`).dragTo(
    page.locator(`[data-dashboard-card="${keys[0]}"]`),
    { targetPosition: { x: 12, y: 30 } },
  )
  await expect.poll(order).toEqual([keys[3], keys[0], keys[1], keys[2]])

  // Drag the first panel to the right half of the third panel (after it).
  const targetBox = await page.locator(`[data-dashboard-card="${keys[2]}"]`).boundingBox()
  expect(targetBox).not.toBeNull()
  await page.locator(`[data-dashboard-card="${keys[3]}"]`).dragTo(
    page.locator(`[data-dashboard-card="${keys[2]}"]`),
    { targetPosition: { x: Math.round(targetBox!.width * 0.75), y: 24 } },
  )
  await expect.poll(order).toEqual([keys[0], keys[1], keys[2], keys[3]])

  // Drag the bottom-right handle to make the first panel 2 columns x 3 rows.
  const cardA = page.locator(`[data-dashboard-card="${keys[0]}"]`)
  const handle = cardA.locator('button[aria-label="Drag to resize width and height"]')
  const handleBox = await handle.boundingBox()
  expect(handleBox).not.toBeNull()
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(handleBox!.x + 280, handleBox!.y + 170, { steps: 8 })
  await page.mouse.up()
  await expect(cardA).toHaveAttribute("style", /--dashboard-span:\s*2/)
  await expect(cardA).toHaveAttribute("style", /--dashboard-row-span:\s*3/)
  await expect
    .poll(() => cardA.evaluate((element) => element.getBoundingClientRect().height))
    .toBeGreaterThan(300)

  if (process.env.MONGOUI_DASHBOARD_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_DASHBOARD_SCREENSHOT })
  }

  await expect
    .poll(async () => {
      const response = await page.request.get("/api/dashboards")
      const body = (await response.json()) as {
        data: {
          dashboards: Array<{
            columns?: number
            spans?: Record<string, number>
            rowSpans?: Record<string, number>
          }>
        }
      }
      const dashboard = body.data.dashboards[0]
      return {
        columns: dashboard?.columns ?? 0,
        span: dashboard?.spans?.[keys[0]] ?? 1,
        rows: dashboard?.rowSpans?.[keys[0]] ?? 2,
      }
    })
    .toEqual({ columns: 4, span: 2, rows: 3 })

  await page.reload()
  await expect(page.getByText("卡片 A").first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByLabel("Columns")).toContainText("4 columns")
  await expect(page.locator(`[data-dashboard-card="${keys[0]}"]`)).toHaveAttribute(
    "style",
    /--dashboard-row-span:\s*3/,
  )
  await expect.poll(order).toEqual([keys[0], keys[1], keys[2], keys[3]])
})
