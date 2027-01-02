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

test("edits a dashboard panel's data source", async ({ page }) => {
  const state = readState()
  const sourceScope = `${state.connectionId}::${state.database}::${state.collection}`
  const targetScope = `${state.connectionId}::${state.database}::${state.crudCollection}`
  const versionOf = async (scope: string) => {
    const response = await page.request.get(
      `/api/chart-views?scope=${encodeURIComponent(scope)}`,
    )
    const body = (await response.json()) as { data: { version: number } }
    return body.data.version ?? 0
  }
  const save = await page.request.put("/api/chart-views", {
    data: {
      scope: sourceScope,
      version: await versionOf(sourceScope),
      views: [
        {
          id: "source-move",
          name: "Source move",
          pinned: true,
          filter: "{}",
          config: { type: "bar", x: "region", y: [], aggregate: "count", title: "Source move" },
        },
      ],
    },
  })
  expect(save.ok()).toBeTruthy()
  const clearTarget = await page.request.put("/api/chart-views", {
    data: { scope: targetScope, version: await versionOf(targetScope), views: [] },
  })
  expect(clearTarget.ok()).toBeTruthy()

  await page.goto("/dashboard")
  await expect(page.getByText("Source move").first()).toBeVisible({ timeout: 60_000 })
  await page.getByRole("button", { name: "Edit layout" }).click()
  const sourceKey = `${state.connectionId}:${sourceScope}:source-move`
  const card = page.locator(`[data-dashboard-card="${sourceKey}"]`)
  await card.getByRole("button", { name: "Change data source" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Change panel data source", { exact: true })).toBeVisible()
  const collectionTrigger = dialog.locator('[data-testid="dashboard-source-collection"]')
  await expect(collectionTrigger).toBeEnabled()
  await collectionTrigger.click()
  await page.getByRole("option", { name: state.crudCollection, exact: true }).click()
  await expect(dialog.locator('[data-testid="dashboard-source-save"]')).toBeEnabled()
  if (process.env.MONGOUI_SOURCE_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_SOURCE_SCREENSHOT })
  }
  await dialog.locator('[data-testid="dashboard-source-save"]').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText("Source move").first()).toBeVisible({ timeout: 60_000 })

  const targetKey = `${state.connectionId}:${targetScope}:source-move`
  const movedCard = page.locator(`[data-dashboard-card="${targetKey}"]`)
  await expect(movedCard).toBeVisible()
  await expect(movedCard).toContainText(state.crudCollection)

  await expect
    .poll(async () => {
      const response = await page.request.get(
        `/api/chart-views?scope=${encodeURIComponent(targetScope)}`,
      )
      const body = (await response.json()) as {
        data: { views: Array<{ id: string }> }
      }
      return body.data.views.some((view) => view.id === "source-move")
    })
    .toBe(true)
  const sourceAfter = await page.request.get(
    `/api/chart-views?scope=${encodeURIComponent(sourceScope)}`,
  )
  const sourceBody = (await sourceAfter.json()) as { data: { views: Array<{ id: string }> } }
  expect(sourceBody.data.views.some((view) => view.id === "source-move")).toBe(false)

  await expect
    .poll(async () => {
      const response = await page.request.get("/api/dashboards")
      const body = (await response.json()) as {
        data: { dashboards: Array<{ order?: string[] }> }
      }
      return body.data.dashboards[0]?.order?.includes(targetKey) ?? false
    })
    .toBe(true)

  await page.reload()
  await expect(page.locator(`[data-dashboard-card="${targetKey}"]`)).toBeVisible({
    timeout: 60_000,
  })
})

test("analyzes two data sources with join and union", async ({ page }) => {
  const state = readState()
  const insert = await page.request.post(
    `/api/connections/${state.connectionId}/databases/${state.database}/collections/join_target/insert`,
    {
      data: {
        documents: [
          { orderNo: 10000, customer: "Alice" },
          { orderNo: 10001, customer: "Bob" },
        ],
      },
    },
  )
  expect(insert.ok()).toBeTruthy()

  await page.goto("/dashboard")
  await page.getByRole("button", { name: "Cross-source" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Cross-source analysis", { exact: true })).toBeVisible()

  const pickSource = async (prefix: string, collection: string) => {
    const database = dialog.locator(`[data-testid="${prefix}-database"]`)
    await expect(database).toBeEnabled()
    await database.click()
    await page.getByRole("option", { name: state.database, exact: true }).click()
    const collectionSelect = dialog.locator(`[data-testid="${prefix}-collection"]`)
    await expect(collectionSelect).toBeEnabled()
    await collectionSelect.click()
    await page.getByRole("option", { name: collection, exact: true }).click()
  }
  await pickSource("cross-source-a", state.collection)
  await pickSource("cross-source-b", "join_target")
  await dialog.locator('[data-testid="cross-source-left-field"]').fill("orderNo")
  await dialog.locator('[data-testid="cross-source-right-field"]').fill("orderNo")
  await expect(dialog.locator('[data-testid="cross-source-run"]')).toBeEnabled()
  await dialog.locator('[data-testid="cross-source-run"]').click()
  await expect(dialog.locator('[data-testid="cross-source-result"]')).toBeVisible({
    timeout: 30_000,
  })
  await expect(dialog.locator('[data-testid="cross-source-result"]')).toContainText("Alice")
  await expect(dialog.locator('[data-testid="cross-source-result"]')).toContainText("Bob")
  await expect(dialog.locator('[data-testid="cross-source-result"]')).toContainText("A.region")
  await expect(dialog.locator('[data-testid="cross-source-summary"]')).toContainText("A 60")
  if (process.env.MONGOUI_ANALYSIS_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_ANALYSIS_SCREENSHOT })
  }

  await dialog.locator('[data-testid="cross-source-mode"]').click()
  await page.getByRole("option", { name: "Union rows", exact: true }).click()
  await dialog.locator('[data-testid="cross-source-run"]').click()
  await expect(dialog.locator('[data-testid="cross-source-result"]')).toContainText("_source")
  await expect(dialog.locator('[data-testid="cross-source-summary"]')).toContainText("62 result rows")
})

test("caps cross-source join results and shows truncation notice", async ({ page }) => {
  const state = readState()
  const base = `/api/connections/${state.connectionId}/databases/${state.database}/collections`
  const docs = Array.from({ length: 500 }, (_, index) => ({ group: "same", n: index }))
  for (const collection of ["bulk_a", "bulk_b"]) {
    const response = await page.request.post(`${base}/${collection}/insert`, {
      data: { documents: docs },
    })
    expect(response.ok()).toBeTruthy()
  }
  await page.goto("/dashboard")
  await page.getByRole("button", { name: "Cross-source" }).click()
  const dialog = page.getByRole("dialog")
  for (const [prefix, collection] of [
    ["cross-source-a", "bulk_a"],
    ["cross-source-b", "bulk_b"],
  ] as const) {
    const database = dialog.locator(`[data-testid="${prefix}-database"]`)
    await expect(database).toBeEnabled()
    await database.click()
    await page.getByRole("option", { name: state.database, exact: true }).click()
    const collectionSelect = dialog.locator(`[data-testid="${prefix}-collection"]`)
    await expect(collectionSelect).toBeEnabled()
    await collectionSelect.click()
    await page.getByRole("option", { name: collection, exact: true }).click()
  }
  await dialog.locator('[data-testid="cross-source-left-field"]').fill("group")
  await dialog.locator('[data-testid="cross-source-right-field"]').fill("group")
  await dialog.locator('[data-testid="cross-source-run"]').click()
  await expect(dialog.locator('[data-testid="cross-source-truncated"]')).toBeVisible({
    timeout: 30_000,
  })
  await expect(dialog.locator('[data-testid="cross-source-summary"]')).toContainText(
    "1000 result rows",
  )
  if (process.env.MONGOUI_TRUNCATED_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_TRUNCATED_SCREENSHOT })
  }
})
