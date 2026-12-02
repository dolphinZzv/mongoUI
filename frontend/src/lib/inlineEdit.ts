/** Single-line strings can be edited as plain text in a one-line input. */
function isPlainTextString(value: unknown): value is string {
  return typeof value === "string" && !/[\r\n]/.test(value)
}

/**
 * Value shown in an in-place cell editor. Single-line strings are shown as
 * plain text so the user does not have to escape quotes/backslashes; everything
 * else uses compact JSON so BSON types round-trip. Multi-line strings also use
 * JSON because a single-line input would strip their line breaks.
 */
export function inlineDraft(value: unknown): string {
  if (value === undefined) return ""
  if (isPlainTextString(value)) return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export type ParsedInline = { ok: true; value: unknown } | { ok: false }

/**
 * Parse an in-place cell draft. A single-line string cell always round-trips as
 * a string, so text like `123` or `"quoted"` keeps its exact characters and
 * type. Other cells use JSON so numbers, booleans, null and Extended JSON
 * (ObjectId/date/…) keep their type; a missing field accepts bare text as a
 * string. Clearing a JSON cell removes the field.
 */
export function parseInlineDraft(text: string, current: unknown): ParsedInline {
  if (isPlainTextString(current)) return { ok: true, value: text }
  const trimmed = text.trim()
  if (trimmed === "") return { ok: true, value: undefined }
  try {
    return { ok: true, value: JSON.parse(trimmed) }
  } catch {
    if (current === undefined) return { ok: true, value: text }
    return { ok: false }
  }
}
