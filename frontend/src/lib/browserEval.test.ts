import { describe, expect, it } from "vitest"

import { executeBrowserJS } from "@/lib/browserEval"

describe("browser JS execution", () => {
  it("evaluates expressions and returns JSON-serializable results", async () => {
    await expect(executeBrowserJS("return 1 + 2")).resolves.toEqual({ type: "number", value: 3 })
    await expect(executeBrowserJS('return { a: [1, 2] }')).resolves.toEqual({
      type: "object",
      value: { a: [1, 2] },
    })
    await expect(executeBrowserJS("return undefined")).resolves.toEqual({
      type: "undefined",
      value: null,
    })
  })

  it("supports async code and the page context argument", async () => {
    await expect(
      executeBrowserJS("return await Promise.resolve(ctx.page)", { page: "collection" }),
    ).resolves.toEqual({ type: "string", value: "collection" })
    await expect(executeBrowserJS("return typeof ctx")).resolves.toEqual({
      type: "string",
      value: "object",
    })
  })

  it("serializes edge-case values safely", async () => {
    await expect(executeBrowserJS("return null")).resolves.toEqual({ type: "null", value: null })
    await expect(executeBrowserJS("return true")).resolves.toEqual({
      type: "boolean",
      value: true,
    })
    await expect(executeBrowserJS("return [1, 'a']")).resolves.toEqual({
      type: "array",
      value: [1, "a"],
    })
    await expect(executeBrowserJS("return 123n")).resolves.toEqual({
      type: "bigint",
      value: "123",
    })
    await expect(executeBrowserJS("return function demo() {}")).resolves.toMatchObject({
      type: "function",
    })
    await expect(executeBrowserJS("return new Error('bad')")).resolves.toEqual({
      type: "error",
      value: "bad",
    })
    const cyclic = await executeBrowserJS("const a = {}; a.self = a; return a")
    expect(cyclic.type).toBe("object")
    expect(typeof cyclic.value).toBe("string")
  })

  it("rejects empty, oversized and invalid code and reports runtime errors", async () => {
    await expect(executeBrowserJS("   ")).rejects.toThrow("code is required")
    await expect(executeBrowserJS("x".repeat(64 * 1024 + 1))).rejects.toThrow("at most 64 KiB")
    await expect(executeBrowserJS("return (")).rejects.toThrow()
    await expect(executeBrowserJS("throw new Error('boom')")).rejects.toThrow("boom")
  })

  it("times out long-running async code", async () => {
    await expect(
      executeBrowserJS("await new Promise(() => {})", {}, 10),
    ).rejects.toThrow("timed out")
  })
})
