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

export interface SubdocumentField {
  /** Dotted path relative to the document, including the parent column. */
  path: string
  value: unknown
}

function isExtendedJSON(value: Record<string, unknown>): boolean {
  return Object.keys(value).some((key) => key.startsWith("$"))
}

/**
 * Flatten a plain subdocument into dotted-path leaf conditions preserving each
 * leaf's raw BSON/Extended JSON value. Arrays and Extended JSON wrappers stay
 * as leaves, and very large/deep documents are bounded for a usable list.
 */
export function subdocumentFields(
  column: string,
  value: unknown,
  maxFields = 50,
  maxDepth = 4,
): SubdocumentField[] {
  if (!isPlainObject(value)) return []
  const keys = Object.keys(value)
  if (keys.length === 0 || isExtendedJSON(value)) return []

  const result: SubdocumentField[] = []
  const walk = (current: Record<string, unknown>, prefix: string, depth: number) => {
    for (const [key, child] of Object.entries(current)) {
      if (result.length >= maxFields) return
      const path = `${prefix}.${key}`
      if (
        depth < maxDepth &&
        isPlainObject(child) &&
        Object.keys(child).length > 0 &&
        !isExtendedJSON(child)
      ) {
        walk(child, path, depth + 1)
      } else {
        result.push({ path, value: child })
      }
    }
  }
  walk(value, column, 0)
  return result
}
