import { isPlainObject } from "@/lib/mongo"

/** Equality condition for a cell, preserving the value's BSON/Extended JSON type. */
export function filterByValue(column: string, value: unknown): Record<string, unknown> {
  return { [column]: value === undefined ? { $exists: false } : value }
}

/** Condition that removes the cell's value from the result set. */
export function excludeValue(column: string, value: unknown): Record<string, unknown> {
  return { [column]: value === undefined ? { $exists: true } : { $ne: value } }
}

/** Condition that keeps only documents where the column exists. */
export function filterByField(column: string): Record<string, unknown> {
  return { [column]: { $exists: true } }
}

/**
 * Merge a condition into the applied MQL filter. A top-level `$and` array is
 * flattened so repeated context-menu actions stay readable, and an invalid
 * applied filter is replaced by the new condition.
 */
export function mergeFilter(current: string, condition: Record<string, unknown>): string {
  let base: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(current.trim() || "{}")
    if (isPlainObject(parsed)) base = parsed
  } catch {
    /* replace an unparsable filter with the new condition */
  }

  let next: Record<string, unknown>
  if (Object.keys(base).length === 0) {
    next = condition
  } else if (Object.keys(base).length === 1 && Array.isArray(base.$and)) {
    next = { $and: [...base.$and, condition] }
  } else {
    next = { $and: [base, condition] }
  }
  return JSON.stringify(next, null, 2)
}
