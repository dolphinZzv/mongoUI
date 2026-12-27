import { expect, test } from "@playwright/test"

test("shows release screenshots in the changelog", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "Settings" }).click()
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("button", { name: "Changelog" })
    .click()
  const image = page.getByRole("img", {
    name: /AI assistant chat showing a message with a URL/,
  })
  await expect(image).toBeVisible({ timeout: 10_000 })
  const naturalWidth = await image.evaluate((node) => (node as HTMLImageElement).naturalWidth)
  expect(naturalWidth).toBeGreaterThan(0)
  await page.screenshot({ path: "/tmp/mongoui-changelog.png" })
})
