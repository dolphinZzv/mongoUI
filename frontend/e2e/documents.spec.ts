import { readFile } from "node:fs/promises"

import { expect, test, type Page } from "@playwright/test"

import { collectionPath, readState } from "./state"

const state = readState()
const path = collectionPath(state)

async function headers(page: Page): Promise<string[]> {
  return page.locator("th[data-column]").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-column") ?? ""),
  )
}

async function columnPrefs(page: Page): Promise<{ order?: string[]; colors?: Record<string, unknown[]> } | null> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith("mongoui-columns:"))
    return key ? JSON.parse(localStorage.getItem(key) ?? "null") : null
  })
}

test.beforeEach(async ({ page }) => {
  await page.goto(path)
  await page.locator('th[data-column="amount"]').waitFor()
  await page.locator("tbody tr[data-row-index]").first().waitFor()
})

test("reorders columns by dragging a header and persists the order", async ({ page }) => {
  const before = await headers(page)
  expect(before.indexOf("orderNo")).toBeLessThan(before.indexOf("amount"))

  await page
    .locator('th[data-column="amount"]')
    .dragTo(page.locator('th[data-column="orderNo"]'), {
      targetPosition: { x: 4, y: 12 },
    })
  await expect
    .poll(async () => {
      const current = await headers(page)
      return current.indexOf("amount") < current.indexOf("orderNo")
    })
    .toBe(true)

  // Reload immediately: the debounced write has not fired yet, so this checks
  // the pagehide/unmount flush rather than the 300ms timeout.
  await page.reload()
  await page.locator('th[data-column="amount"]').waitFor()
  const reloaded = await headers(page)
  expect(reloaded.indexOf("amount")).toBeLessThan(reloaded.indexOf("orderNo"))
})

test("keeps draft filter text local until Run", { tag: "@smoke" }, async ({ page }) => {
  let findRequests = 0
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/find")) findRequests += 1
  })

  const editor = page.getByTestId("mongo-filter-editor")
  await editor.fill('{"region":"EMEA"}')
  await page.waitForTimeout(400)
  expect(findRequests).toBe(0)

  const response = page.waitForResponse(
    (res) => res.request().method() === "POST" && res.url().endsWith("/find"),
  )
  await page.getByTestId("documents-run").click()
  const body = (await (await response).json()) as { data: { total?: number } }
  expect(body.data.total).toBe(20)

  await expect
    .poll(() =>
      page
        .locator('tbody td[data-column="region"]')
        .evaluateAll((cells) => cells.map((cell) => cell.textContent?.trim())),
    )
    .toEqual(Array.from({ length: 20 }, () => "EMEA"))
})

test("recalls recent queries with ArrowUp and ArrowDown", { tag: "@smoke" }, async ({ page }) => {
  const editor = page.getByTestId("mongo-filter-editor")
  await editor.fill('{"region":"EMEA"}')
  await page.getByTestId("documents-run").click()
  await expect(editor).toHaveValue('{"region":"EMEA"}')

  await editor.fill('{"region":"APAC"}')
  await page.getByTestId("documents-run").click()
  await expect(editor).toHaveValue('{"region":"APAC"}')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) =>
          name.startsWith("mongoui-recent:"),
        )
        return key ? (JSON.parse(localStorage.getItem(key) || "[]") as string[]).join("|") : ""
      }),
    )
    .toContain('{"region":"APAC"}')

  await editor.fill("")
  await editor.press("ArrowUp")
  await expect(editor).toHaveValue('{"region":"APAC"}')
  await editor.press("ArrowUp")
  await expect(editor).toHaveValue('{"region":"EMEA"}')
  await editor.press("ArrowDown")
  await expect(editor).toHaveValue('{"region":"APAC"}')
  await editor.press("ArrowDown")
  await expect(editor).toHaveValue("")
})

test("filters by a cell and hides its column from the context menu", async ({ page }) => {
  test.setTimeout(120_000)
  const firstRegion = page.locator('tbody tr[data-row-index="0"] td[data-column="region"]')
  const value = (await firstRegion.textContent())?.trim()
  expect(value).toBeTruthy()

  await firstRegion.click({ button: "right" })
  const response = page.waitForResponse(
    (res) => res.request().method() === "POST" && res.url().endsWith("/find"),
  )
  await page.getByRole("button", { name: "Filter by this value" }).click()
  const body = (await (await response).json()) as { data: { total?: number } }
  expect(body.data.total).toBeGreaterThan(0)

  await expect
    .poll(() =>
      page
        .locator('tbody td[data-column="region"]')
        .evaluateAll((cells) => [...new Set(cells.map((cell) => cell.textContent?.trim()))]),
    )
    .toEqual([value])

  await page.locator('tbody tr[data-row-index="0"] td[data-column="region"]').click({ button: "right" })
  await page.getByRole("button", { name: "Hide column" }).click()
  await expect(page.locator('th[data-column="region"]')).toHaveCount(0)
})

test("keeps string types and previews JSON strings from inline edits", async ({ page }) => {
  test.setTimeout(120_000)
  const apiBase = `/api/connections/${state.connectionId}/databases/${state.database}/collections/inline_items`
  await page.request.post(`${apiBase}/insert`, {
    data: { documents: [{ value: "seed", num: 1, meta: '{"a":1}' }] },
  })
  await page.goto(collectionPath(state, "inline_items"))
  await page.locator('th[data-column="value"]').waitFor({ timeout: 60_000 })
  await page.locator('tbody tr[data-row-index="0"]').waitFor({ timeout: 60_000 })

  const update = () =>
    page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().endsWith("/update"),
    )
  const find = async (filter: Record<string, unknown>) => {
    const res = await page.request.post(`${apiBase}/find`, { data: { filter } })
    return (await res.json()) as {
      data: { documents: Array<Record<string, unknown>>; total?: number }
    }
  }

  await page.locator('tbody tr[data-row-index="0"] td[data-column="value"]').dblclick()
  const stringInput = page.locator('tbody tr[data-row-index="0"] td[data-column="value"] input')
  await stringInput.fill("123")
  const updated = update()
  await stringInput.press("Enter")
  await updated
  const numericString = await find({ value: "123" })
  expect(numericString.data.total).toBe(1)
  expect(typeof numericString.data.documents[0]?.value).toBe("string")

  await page.locator('tbody tr[data-row-index="0"] td[data-column="value"]').dblclick()
  await page.locator('tbody tr[data-row-index="0"] td[data-column="value"] input').fill("")
  const cleared = update()
  await page.keyboard.press("Enter")
  await cleared
  const empty = await find({ num: 1 })
  expect(empty.data.documents[0]?.value).toBe("")
  expect("value" in (empty.data.documents[0] ?? {})).toBe(true)

  await page.locator('tbody tr[data-row-index="0"] td[data-column="num"]').dblclick()
  await page.locator('tbody tr[data-row-index="0"] td[data-column="num"] input').fill("42")
  const numeric = update()
  await page.keyboard.press("Enter")
  await numeric
  expect((await find({ num: 42 })).data.total).toBe(1)

  await page.locator('tbody tr[data-row-index="0"] td[data-column="meta"]').click()
  await page.keyboard.press("o")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText('"a": 1')
  expect(await dialog.locator("pre code span").count()).toBeGreaterThan(0)
})

test("keeps a manual disconnect disconnected on a deep-linked collection", async ({ page }) => {
  test.setTimeout(90_000)
  await page.getByRole("button", { name: "Actions" }).first().click()
  await page.getByRole("menuitem", { name: /Disconnect/i }).click()

  try {
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/connections")
          const body = (await res.json()) as {
            data: Array<{ id: string; connected: boolean }>
          }
          return body.data.find((item) => item.id === state.connectionId)?.connected
        },
        { timeout: 10_000 },
      )
      .toBe(false)
  } finally {
    // Other tests share this connection; restore it even if the assertion fails.
    await page.request.post(`/api/connections/${state.connectionId}/connect`)
  }
})

test("keeps the sidebar resize gutter interactive", async ({ page }) => {
  test.setTimeout(90_000)
  const separator = page.getByRole("separator", {
    name: "Drag to resize (double-click to reset)",
  })
  const box = await separator.boundingBox()
  if (!box) throw new Error("sidebar resize gutter is not visible")

  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("role"),
    { x: box.x + box.width / 2, y: 300 },
  )
  expect(hit).toBe("separator")

  await page.mouse.move(box.x + box.width / 2, 300)
  await page.mouse.down()
  await page.mouse.move(420, 300, { steps: 6 })
  await page.mouse.up()

  await expect
    .poll(async () => {
      const current = await separator.boundingBox()
      return current ? Math.round(current.x + current.width / 2) : 0
    })
    .toBe(420)
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("mongoui-sidebar-width")))
    .toBe("420")
})

test("moves the active cell with j/k and selects with Space", async ({ page }) => {
  await page.keyboard.press("j")
  await expect(page.locator('tr[data-active="true"]')).toHaveAttribute("data-row-index", "0")
  await page.keyboard.press("j")
  await expect(page.locator('tr[data-active="true"]')).toHaveAttribute("data-row-index", "1")

  await page.keyboard.press(" ")
  await expect(page.locator('tbody tr[data-state="selected"]')).toHaveCount(1)
  await expect(page.getByText("1 selected")).toBeVisible()
})

test("formats and clears the draft from the overflow menu", async ({ page }) => {
  const editor = page.getByTestId("mongo-filter-editor")
  await editor.fill('{"region":"NA"}')

  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Format" }).click()
  await expect(editor).toHaveValue('{\n  "region": "NA"\n}')

  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Clear filter" }).click()
  await expect(editor).toHaveValue("{}")
})

test("paginates with _id cursors and does not recount every page", async ({ page }) => {
  await expect(page.locator("tbody tr[data-row-index]")).toHaveCount(50)

  const nextRequest = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/find"),
  )
  await page.getByRole("button", { name: /Next page/i }).click()
  const nextBody = (await nextRequest).postDataJSON() as {
    includeTotal?: boolean
    after?: unknown
  }
  expect(nextBody.includeTotal).toBe(false)
  expect(nextBody.after).toBeTruthy()
  await expect(page.locator("tbody tr[data-row-index]")).toHaveCount(10)

  const prevRequest = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/find"),
  )
  await page.getByRole("button", { name: /Previous page/i }).click()
  const prevBody = (await prevRequest).postDataJSON() as {
    includeTotal?: boolean
    before?: unknown
  }
  expect(prevBody.includeTotal).toBe(false)
  expect(prevBody.before).toBeTruthy()
  await expect(page.locator("tbody tr[data-row-index]")).toHaveCount(50)
})

test("inserts a document through the dialog", { tag: "@smoke" }, async ({ page }) => {
  await page.goto(collectionPath(state, state.crudCollection))
  const rows = page.locator("tbody tr[data-row-index]")
  await expect(rows).toHaveCount(1)

  await page.getByRole("button", { name: /Insert/i }).click()
  const dialog = page.getByRole("dialog")
  await dialog.locator("textarea").fill(
    JSON.stringify({ name: "e2e-insert", orderNo: 99999, amount: 12, latencyMs: 150, region: "NA" }),
  )
  await dialog.getByRole("button", { name: /Save|Insert/i }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText("e2e-insert")
})

test("applies and persists conditional column colors", async ({ page }) => {
  const header = page.locator('th[data-column="amount"]')
  await header.hover()
  await header.getByRole("button", { name: "Column actions" }).click()
  await page.getByRole("menuitem", { name: /Conditional colors/i }).click()

  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Conditional colors", { exact: true })).toBeVisible()
  await dialog.getByRole("button", { name: /Add rule/i }).click()
  await dialog.getByRole("combobox").nth(0).click()
  await page.getByRole("option", { name: "greater than or equal" }).click()
  await dialog.getByPlaceholder("Value to compare").fill("150")
  await dialog.getByRole("combobox").nth(1).click()
  await page.getByRole("option", { name: "Background" }).click()
  await dialog.getByRole("button", { name: "Save" }).click()

  const coloredCells = () =>
    page
      .locator('td[data-column="amount"]')
      .evaluateAll((cells) =>
        cells.filter((cell) => (cell.getAttribute("style") ?? "").includes("background-color"))
          .length,
      )
  await expect.poll(coloredCells).toBeGreaterThan(0)

  await expect
    .poll(async () => (await columnPrefs(page))?.colors?.amount?.length ?? 0)
    .toBeGreaterThan(0)

  await page.reload()
  await page.locator('th[data-column="amount"]').waitFor()
  await page.locator("tbody tr[data-row-index]").first().waitFor()
  await expect.poll(coloredCells).toBeGreaterThan(0)
})

test("restores results when the URL query changes externally", async ({ page }) => {
  await page.getByTestId("mongo-filter-editor").fill('{"region":"EMEA"}')
  await page.getByTestId("documents-run").click()
  await expect
    .poll(() =>
      page
        .locator('tbody td[data-column="region"]')
        .evaluateAll((cells) => cells.every((cell) => cell.textContent?.trim() === "EMEA")),
    )
    .toBe(true)

  await page.evaluate(() => {
    const url = new URL(window.location.href)
    url.searchParams.set("filter", '{"region":"APAC"}')
    window.history.pushState({}, "", url)
    window.dispatchEvent(new PopStateEvent("popstate"))
  })

  await expect
    .poll(() =>
      page
        .locator('tbody td[data-column="region"]')
        .evaluateAll((cells) =>
          cells.length > 0 && cells.every((cell) => cell.textContent?.trim() === "APAC"),
        ),
    )
    .toBe(true)
  await expect(page.getByTestId("mongo-filter-editor")).toHaveValue('{"region":"APAC"}')
})

test("pins a column to the right edge", async ({ page }) => {
  const header = page.locator('th[data-column="amount"]')
  await header.hover()
  await header.getByRole("button", { name: "Column actions" }).click()
  await page.getByRole("menuitem", { name: "Pin to right" }).click()

  await expect
    .poll(() =>
      page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) =>
          name.startsWith("mongoui-columns:"),
        )
        if (!key) return []
        const prefs = JSON.parse(localStorage.getItem(key) || "{}") as {
          pinnedRight?: string[]
        }
        return prefs.pinnedRight ?? []
      }),
    )
    .toContain("amount")

  await expect(header).toHaveClass(/cell-frozen/)
  expect(await header.getAttribute("style")).toContain("right:")
  await expect(page.locator("th[data-sticky-actions]")).toHaveClass(/sticky/)
})

test("downloads a streaming JSON export", async ({ page }) => {
  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Export" }).click()

  const dialog = page.getByRole("dialog")
  const downloadPromise = page.waitForEvent("download")
  await dialog.getByRole("button", { name: "Export" }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.json$/)

  const file = await download.path()
  expect(file).toBeTruthy()
  const docs = JSON.parse(await readFile(file as string, "utf8")) as unknown[]
  expect(Array.isArray(docs)).toBe(true)
  expect(docs.length).toBe(60)
})

test("shows a large QR code on hover instead of a tiny inline code", async ({ page }) => {
  const apiBase = `/api/connections/${state.connectionId}/databases/${state.database}/collections/qr_items`
  await page.request.post(`${apiBase}/insert`, {
    data: {
      documents: [
        { code: "https://example.com/qr-hover", ref: { $oid: "66f1a1b2c3d4e5f60718293a" } },
      ],
    },
  })
  const key = `mongoui-columns:${state.connectionId}:${state.database}:qr_items`
  await page.evaluate(
    ({ key }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          order: [],
          hidden: [],
          widths: {},
          pinned: ["_id"],
          dictionaries: {},
          renderers: { code: "qrcode", ref: "qrcode" },
          colors: {},
        }),
      )
    },
    { key },
  )
  await page.goto(collectionPath(state, "qr_items"))
  await page.locator('th[data-column="code"]').waitFor({ timeout: 60_000 })
  const trigger = page.locator('table [data-qr-trigger]').first()
  await expect(trigger).toBeVisible()
  await trigger.hover()
  const popoverSvg = page.locator('[data-slot="popover-content"] svg[role="img"]')
  await expect(popoverSvg).toBeVisible()
  const box = await popoverSvg.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(180)

  // Extended JSON values such as ObjectId must also render a hover QR code.
  const refTrigger = page.locator('td[data-column="ref"] [data-qr-trigger]').first()
  await expect(refTrigger).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(popoverSvg).toBeHidden()
  await refTrigger.hover()
  await expect(popoverSvg).toBeVisible()
  if (process.env.MONGOUI_QR_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_QR_SCREENSHOT })
  }
})

test("renders BSON dates, durations and dictionary labels", async ({ page }) => {
  const state = readState()
  const apiBase = `/api/connections/${state.connectionId}/databases/${state.database}/collections/renderer_items`
  await page.request.post(`${apiBase}/insert`, {
    data: {
      documents: [
        {
          when: { $date: "2026-12-10T12:00:00.000Z" },
          took: { $numberDouble: "1500.5" },
          code: { $oid: "66f1a1b2c3d4e5f60718293a" },
        },
      ],
    },
  })
  const key = `mongoui-columns:${state.connectionId}:${state.database}:renderer_items`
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
          dictionaries: {
            code: [{ value: "66f1a1b2c3d4e5f60718293a", label: "Known code" }],
          },
          renderers: { when: "date", took: "duration", code: "dictionary" },
          subqueries: {},
          colors: {},
        }),
      )
    },
    { key },
  )
  await page.goto(collectionPath(state, "renderer_items"))
  await page.locator('th[data-column="when"]').waitFor({ timeout: 60_000 })
  const row = page.locator('tbody tr[data-row-index="0"]')
  await expect(row.locator('td[data-column="when"]')).toContainText("2026")
  await expect(row.locator('td[data-column="took"]')).toHaveText("1.50 s")
  await expect(row.locator('td[data-column="code"]')).toHaveText("Known code")
  if (process.env.MONGOUI_RENDERERS_SCREENSHOT) {
    await page.screenshot({ path: process.env.MONGOUI_RENDERERS_SCREENSHOT })
  }
})
