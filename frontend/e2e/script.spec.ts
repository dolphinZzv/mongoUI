import { expect, test } from "@playwright/test"

import { collectionPath, readState } from "./state"

const state = readState()
const path = collectionPath(state)

test("runs mongosh-style scripts with variables, loops and print output", { tag: "@smoke" }, async ({ page }) => {
  await page.goto(path)
  await page.locator('th[data-column="amount"]').waitFor()
  await page.getByRole("button", { name: "Toggle script console" }).click()
  const editor = page.getByTestId("script-editor")
  await editor.fill(`const collected = db.getCollection("orders").find({}).limit(3).toArray()
let total = 0
for (let i = 0; i < 4; i++) {
  total += i
}
print("rows", collected.length, "total", total)
db.getCollection("orders").countDocuments({ region: "EMEA" })`)
  await page.getByRole("complementary").getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.getByText("rows 3 total 6")).toBeVisible({ timeout: 15_000 })
  await page.screenshot({ path: "/tmp/mongoui-script-panel.png" })
})
