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
