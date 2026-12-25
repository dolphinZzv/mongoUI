import { expect, test } from "@playwright/test"

import { E2E_PASSWORD, E2E_USERNAME } from "./credentials"

test.use({ storageState: { cookies: [], origins: [] } })

test("logs in with the seeded admin password", async ({ page }) => {
  await page.goto("/")
  await page.locator("#login-username").fill(E2E_USERNAME)
  await page.locator("#login-password").fill(E2E_PASSWORD)
  await page.getByRole("button", { name: /Sign in/i }).click()
  await expect(page.getByText("E2E Local").first()).toBeVisible()
})

test("lock screen keeps inputs usable after a locked reload", async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto("/")
  await page.locator("#login-username").fill(E2E_USERNAME)
  await page.locator("#login-password").fill(E2E_PASSWORD)
  await page.getByRole("button", { name: /Sign in/i }).click()
  await expect(page.getByText("E2E Local").first()).toBeVisible({ timeout: 30_000 })

  await page.getByRole("button", { name: "Lock screen" }).click()
  await expect(page.locator("#lock-password")).toBeVisible()
  await page.reload()
  const password = page.locator("#lock-password")
  await expect(password).toBeVisible({ timeout: 30_000 })
  await password.pressSequentially("reload-secret")
  await expect(password).toHaveValue("reload-secret")
})

test("lock screen accepts TOTP input when locked before app mount", async ({ page }) => {
  await page.route("**/api/auth/status", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          enabled: true,
          authenticated: true,
          locked: true,
          needsSetup: false,
          username: "admin",
          source: "totp",
          hasPassword: true,
          hasTOTP: true,
        },
      }),
    })
  })
  await page.goto("/")
  const code = page.locator("#lock-code")
  if (!(await code.isVisible())) {
    await page.getByRole("button", { name: "Authenticator" }).click()
  }
  await expect(code).toBeVisible()
  await code.pressSequentially("123456")
  await expect(code).toHaveValue("123456")
})
