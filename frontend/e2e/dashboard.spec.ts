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
