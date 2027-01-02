import { expect, test } from "@playwright/test"

import { collectionPath, readState } from "./state"

const state = readState()
const pinnedKey = `mongoui-pinned-rows:${state.connectionId}:${state.database}:${state.collection}`

async function stickyMetrics(page: import("@playwright/test").Page, index: number) {
  return page.evaluate(
    ({ index }) => {
      const table = document.querySelector<HTMLTableElement>("table[data-docs-table]")
      const scroller = table?.closest<HTMLElement>(".overflow-auto")
      const header = document.querySelector<HTMLElement>("table[data-docs-table] thead")
      const row = document.querySelector<HTMLElement>(`tbody tr[data-row-index="${index}"]`)
      if (!table || !scroller || !header || !row) return null
      const headerRect = header.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      return {
        scrollTop: scroller.scrollTop,
        headerBottom: headerRect.bottom,
        rowTop: rowRect.top,
        rowHeight: rowRect.height,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      }
    },
    { index },
  )
}

async function scrollDocs(page: import("@playwright/test").Page, top: number) {
  await page.evaluate((top) => {
    const table = document.querySelector<HTMLTableElement>("table[data-docs-table]")
    const scroller = table?.closest<HTMLElement>(".overflow-auto")
    if (scroller) scroller.scrollTop = top
  }, top)
}

test("pins rows to the sticky top and persists them", { tag: "@smoke" }, async ({ page }) => {
  await page.goto(collectionPath(state))
  await page.locator('th[data-column="orderNo"]').waitFor()
  await page.locator("tbody tr[data-row-index]").first().waitFor()

  if (process.env.MONGOUI_ROW_PIN_SCREENSHOT) {
    await page.getByRole("button", { name: "Toggle connection E2E Local" }).click()
  }

  const row1 = page.locator('tbody tr[data-row-index="1"]')
  const row2 = page.locator('tbody tr[data-row-index="2"]')
  await row1.getByRole("button", { name: "Row actions" }).click()
  await page.getByRole("menuitem", { name: "Pin row" }).click()
  await expect(row1).toHaveAttribute("data-pinned", "true")
  await expect(row1).toHaveClass(/sticky/)
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), pinnedKey))
    .toHaveLength(1)

  await row2.getByRole("button", { name: "Row actions" }).click()
  await page.getByRole("menuitem", { name: "Pin row" }).click()
  await expect(row2).toHaveAttribute("data-pinned", "true")
  await expect(page.locator('tbody tr[data-pinned="true"]')).toHaveCount(2)

  await scrollDocs(page, 360)
  const first = await stickyMetrics(page, 1)
  const second = await stickyMetrics(page, 2)
  expect(first).not.toBeNull()
  expect(second).not.toBeNull()
  expect(first!.scrollTop).toBeGreaterThan(0)
  expect(first!.scrollHeight).toBeGreaterThan(first!.clientHeight)
  expect(Math.abs(first!.rowTop - first!.headerBottom)).toBeLessThanOrEqual(2)
  expect(
    Math.abs(second!.rowTop - (first!.rowTop + first!.rowHeight)),
  ).toBeLessThanOrEqual(2)

  if (process.env.MONGOUI_ROW_PIN_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_ROW_PIN_SCREENSHOT })
  }

  await row1.getByRole("button", { name: "Row actions" }).click()
  await page.getByRole("menuitem", { name: "Unpin row" }).click()
  await expect(row1).not.toHaveAttribute("data-pinned", "true")
  await expect(page.locator('tbody tr[data-pinned="true"]')).toHaveCount(1)
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), pinnedKey))
    .toHaveLength(1)

  await page.reload()
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  const reloaded = page.locator('tbody tr[data-row-index="2"]')
  await expect(reloaded).toHaveAttribute("data-pinned", "true")
  await scrollDocs(page, 360)
  const persisted = await stickyMetrics(page, 2)
  expect(persisted).not.toBeNull()
  expect(Math.abs(persisted!.rowTop - persisted!.headerBottom)).toBeLessThanOrEqual(2)

  await reloaded.getByRole("button", { name: "Row actions" }).click()
  await page.getByRole("menuitem", { name: "Unpin row" }).click()
  await expect(page.locator('tbody tr[data-pinned="true"]')).toHaveCount(0)
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), pinnedKey))
    .toHaveLength(0)
})
