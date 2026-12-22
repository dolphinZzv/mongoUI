/**
 * Execute user-approved browser JavaScript for the built-in AI assistant.
 *
 * This intentionally runs in the page's real global context (document, window,
 * fetch, storage) because that is the capability the opt-in setting enables.
 * It is never registered unless the account enables browser JS execution.
 */

const MAX_BROWSER_JS_CHARS = 64 * 1024
const DEFAULT_BROWSER_JS_TIMEOUT_MS = 30_000

export interface BrowserJSResult {
  type: string
  value: unknown
}

function serializeValue(value: unknown): BrowserJSResult {
  if (value === undefined) return { type: "undefined", value: null }
  if (value === null) return { type: "null", value: null }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return { type: typeof value, value }
  }
  if (typeof value === "bigint") return { type: "bigint", value: value.toString() }
  if (typeof value === "function") return { type: "function", value: String(value) }
  if (value instanceof Error) return { type: "error", value: value.message }
  if (typeof Node !== "undefined" && value instanceof Node) {
    const element = value as Partial<Element>
    const text =
      typeof element.outerHTML === "string"
        ? element.outerHTML
        : (value.textContent ?? String(value))
    return { type: "node", value: text.slice(0, 4000) }
  }
  try {
    const encoded = JSON.stringify(value)
    if (encoded !== undefined) {
      return {
        type: Array.isArray(value) ? "array" : typeof value,
        value: JSON.parse(encoded) as unknown,
      }
    }
  } catch {
    /* fall through to string coercion */
  }
  try {
    return { type: typeof value, value: String(value) }
  } catch {
    return { type: typeof value, value: "[unserializable]" }
  }
}

export async function executeBrowserJS(
  code: string,
  context: Record<string, unknown> = {},
  timeoutMs = DEFAULT_BROWSER_JS_TIMEOUT_MS,
): Promise<BrowserJSResult> {
  if (typeof code !== "string" || code.trim() === "") {
    throw new Error("code is required")
  }
  if (code.length > MAX_BROWSER_JS_CHARS) {
    throw new Error(`code must be at most ${MAX_BROWSER_JS_CHARS >> 10} KiB`)
  }
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
    ...args: string[]
  ) => (...args: unknown[]) => Promise<unknown>
  const fn = new AsyncFunction("ctx", `"use strict";\n${code}`)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      fn(context),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("browser JS execution timed out")), timeoutMs)
      }),
    ])
    return serializeValue(result)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
