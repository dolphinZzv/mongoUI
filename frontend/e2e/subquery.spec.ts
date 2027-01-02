import { expect, test } from "@playwright/test"

import { collectionPath, readState } from "./state"

const state = readState()

test("configures a hover subquery table with pagination and secondary filter", { tag: "@smoke" }, async ({ page }) => {
  const base = `/api/connections/${state.connectionId}/databases/${state.database}/collections`
  await page.request.post(`${base}/order_details/insert`, {
    data: {
      documents: [
        { orderNo: 10059, customer: "Alice", status: "paid", amount: 120 },
        { orderNo: 10059, customer: "Bob", status: "pending", amount: 80 },
        { orderNo: 10059, customer: "Carol", status: "paid", amount: 200 },
        { orderNo: 10059, customer: "Dave", status: "paid", amount: 300 },
        { orderNo: 10059, customer: "Eve", status: "failed", amount: 50 },
      ],
    },
  })

  await page.goto(collectionPath(state))
  await page.locator('th[data-column="orderNo"]').waitFor()
  await page.locator("tbody tr[data-row-index]").first().waitFor()

  const header = page.locator('th[data-column="orderNo"]')
  await header.hover()
  await header.getByRole("button", { name: "Column actions" }).click()
  await page.getByRole("menuitem", { name: "Render as" }).hover()
  await page.getByRole("menuitem", { name: "Subquery…" }).click()

  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Subquery rendering", { exact: true })).toBeVisible()
  await dialog.getByTestId("subquery-collection").fill("order_details")
  await dialog.getByTestId("subquery-field").fill("orderNo")
  await dialog.getByTestId("subquery-limit").fill("2")
  await dialog.getByTestId("subquery-save").click()
  await expect(dialog).toBeHidden()

  const prefsKey = `mongoui-columns:${state.connectionId}:${state.database}:${state.collection}`
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const prefs = JSON.parse(localStorage.getItem(key) || "{}") as {
          renderers?: Record<string, string>
          subqueries?: Record<string, unknown>
        }
        return {
          renderer: prefs.renderers?.orderNo,
          config: prefs.subqueries?.orderNo,
        }
      }, prefsKey),
    )
    .toEqual({
      renderer: "subquery",
      config: { database: "", collection: "order_details", field: "orderNo", limit: 2 },
    })

  const requests: Array<Record<string, unknown>> = []
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/collections/order_details/find")
    ) {
      requests.push(request.postDataJSON() as Record<string, unknown>)
    }
  })

  if (process.env.MONGOUI_SUBQUERY_SCREENSHOT) {
    await page.getByRole("button", { name: "Toggle connection E2E Local" }).click()
  }

  const trigger = page.locator(
    'tbody tr[data-row-index="0"] td[data-column="orderNo"] [data-subquery-trigger]',
  )
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveClass(/underline/)
  const popover = page.getByTestId("subquery-popover")
  const firstResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/collections/order_details/find"),
  )
  await trigger.hover()
  await expect(popover).toBeVisible()
  await firstResponse

  const table = popover.getByTestId("subquery-table")
  await expect(table).toContainText("Alice")
  await expect(table).toContainText("Bob")
  await expect(table).not.toContainText("Carol")
  await expect(popover).toContainText("5 result(s)")
  await expect(popover.getByTestId("subquery-page")).toHaveText("Page 1 / 3")
  await expect
    .poll(() => table.locator("th").allTextContents())
    .toEqual(expect.arrayContaining(["orderNo", "customer", "status"]))
  expect(requests.at(-1)).toMatchObject({
    filter: { orderNo: 10059 },
    skip: 0,
    limit: 2,
    includeTotal: true,
  })

  const nextResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/collections/order_details/find"),
  )
  await popover.getByTestId("subquery-next").click()
  await nextResponse
  await expect(popover.getByTestId("subquery-page")).toHaveText("Page 2 / 3")
  await expect(table).toContainText("Carol")
  await expect(table).toContainText("Dave")
  expect(requests.at(-1)).toMatchObject({ skip: 2, limit: 2 })

  await popover.locator("#subquery-filter").fill('{"status":"paid"}')
  const filterResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/collections/order_details/find"),
  )
  await popover.getByTestId("subquery-apply-filter").click()
  await filterResponse
  await expect(popover.getByTestId("subquery-page")).toHaveText("Page 1 / 2")
  await expect(popover).toContainText("3 result(s)")
  await expect(table).toContainText("Alice")
  await expect(table).toContainText("Carol")
  expect(requests.at(-1)).toMatchObject({
    filter: { $and: [{ orderNo: 10059 }, { status: "paid" }] },
    skip: 0,
    limit: 2,
  })

  if (process.env.MONGOUI_SUBQUERY_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_SUBQUERY_SCREENSHOT })
  }

  const filteredNext = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/collections/order_details/find"),
  )
  await popover.getByTestId("subquery-next").click()
  await filteredNext
  await expect(popover.getByTestId("subquery-page")).toHaveText("Page 2 / 2")
  await expect(table).toContainText("Dave")
  await expect(table).not.toContainText("Alice")

  // Re-opening the same cell/page/filter should reuse the cached query.
  const requestCount = requests.length
  await page.mouse.move(8, 8)
  await expect(popover).toBeHidden()
  await trigger.hover()
  await expect(popover).toBeVisible()
  await expect(popover.getByTestId("subquery-page")).toHaveText("Page 2 / 2")
  await expect(table).toContainText("Dave")
  expect(requests).toHaveLength(requestCount)
})
