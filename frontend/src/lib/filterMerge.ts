import { isPlainObject } from "@/lib/mongo"

/**
 * Add a condition to an existing filter object, flattening a top-level `$and`
 * so repeated actions stay readable.
 */
export function mergeFilterObjects(
  current: Record<string, unknown>,
  condition: Record<string, unknown>,
): Record<string, unknown> {
  if (Object.keys(current).length === 0) return condition
  if (Object.keys(current).length === 1 && Array.isArray(current.$and)) {
    return { $and: [...current.$and, condition] }
  }
  return { $and: [current, condition] }
}

/**
 * Merge a condition into filter text. Invalid input is replaced by the new
 * condition, matching the chart/table drill-down behavior.
 */
export function mergeFilterText(current: string, condition: Record<string, unknown>): string {
  let base: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(current.trim() || "{}")
    if (isPlainObject(parsed)) base = parsed
  } catch {
    /* replace an unparsable filter with the new condition */
  }
  return JSON.stringify(mergeFilterObjects(base, condition), null, 2)
}
